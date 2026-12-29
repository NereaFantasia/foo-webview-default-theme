import type { PlaylistGroupRun } from 'foo-webview-sdk';
import { fb } from 'foo-webview-sdk/bridge';
import type { Atom, PrimitiveAtom } from 'jotai/vanilla';
import { settle } from '../../host/hostCall.ts';
import { waitForHost, type HostReadyFace } from '../../host/waitForHost.ts';
import type { Store } from '../../kit/store.ts';
import type { FacetIndexRow } from '../../track/filter-pane/linkedFacets.ts';
import { EMPTY_TRACK_FACETS, UNKNOWN_DECADE } from '../../track/trackFacets.ts';
import { trackQueryOf } from '../../track/trackFilter.ts';
import { createHolds, createSlots } from '../playlistHolds.ts';
import type { PlaylistRowsService } from '../playlistRows.ts';
import { trackFilterOf, type PlaylistFilterService } from './playlistFilter.ts';
import type { PlaylistFacet } from './playlistFilterPrefs.ts';

/** 行或标签变了到重取取值之间的合并窗口，毫秒 */
export const FACETS_COALESCE_MS = 300;
/**
 * 列表行数超过此阈值时不计算分面选项：
 * 分面依赖相邻游程归并，若列表未按目标栏排布则几乎每行成段，响应体积会随行数线性膨胀；
 * 当前阈值为估算上限，尚未在大列表上进行实测
 */
export const MAX_FACET_ROWS = 50_000;
/** 多值标签各值之间的分隔，与整库流派读值是同一个控制字符 */
const SEPARATOR = '\u001f';

/** 一行的几栏之间的分隔，标签值里不会有 */
const COLUMN = '\u001e';

/**
 * 三栏拼成一个键一次取回，才对得上同一行在各栏里是哪些值。流派与艺人取全部标签值（显示串用「, 」拼接，
 * 单个值里也可能有逗号，拆不得），年代取日期的前四个字，之后按年份归档
 */
const PATTERN = [
  '$if($meta_num(genre),$meta_sep(genre,$char(31)),)',
  '$if($meta_num(artist),$meta_sep(artist,$char(31)),)',
  '$left(%date%,4)',
].join('$char(30)');

export interface PlaylistFacetsState {
  /**
   * - `idle`：没有页面请求
   * - `loading`：取数中，旧的一份保留显示
   * - `ready`：已取到
   * - `unavailable`：取不到或列表太大
   */
  readonly status: 'idle' | 'loading' | 'ready' | 'unavailable';
  /** 每一行在三栏里的值，键是行号 */
  readonly index: readonly FacetIndexRow<PlaylistFacet>[];
  /** 满足框里的字、预设与自定义条件的行；null 是整张列表。换了条件、宿主还没答完时沿用上一份 */
  readonly base: ReadonlySet<string> | null;
}

const IDLE: PlaylistFacetsState = { status: 'idle', index: [], base: null };

export interface PlaylistFacetsFace extends HostReadyFace {
  playlist: Pick<typeof fb.playlist, 'getGroupRuns' | 'getMatchingRows'>;
}

export interface PlaylistFacetsDeps {
  readonly rows: Pick<PlaylistRowsService, 'stateOf'>;
  readonly filter: Pick<PlaylistFilterService, 'stateOf' | 'scopeAtom'>;
}

export interface PlaylistFacetsService {
  /** 一张列表的分面取值；没有页面要它时是 `IDLE` */
  stateOf(guid: string): Atom<PlaylistFacetsState>;
  /** 筛选栏打开着、要看分面时调，开始取这张的取值；返回的函数在栏收起时调 */
  acquire(guid: string): () => void;
  dispose(): void;
}

interface Entry {
  readonly guid: string;
  readonly own: PrimitiveAtom<PlaylistFacetsState>;
  generation: number;
  timer: ReturnType<typeof setTimeout> | undefined;
  /** 按行服务哪一版内容与标签取过；取过之前是空串 */
  loadedFor: string;
  /** 分面以外的条件拼成的查询，null 是没有条件；`base` 按它取 */
  baseQuery: string | null;
  baseGeneration: number;
  closed: boolean;
  off: () => void;
}

/** 日期前四个字归成年代：没写日期是「未知」，不以四位数字开头的不归任何一档，同歌曲页的口径 */
function decadeOfYear(key: string): string | null {
  if (key.trim() === '') return UNKNOWN_DECADE;
  return /^\d{4}$/.test(key) ? `${key.slice(0, 3)}0s` : null;
}

function valuesOf(key: string): readonly string[] {
  return key === '' ? [] : [...new Set(key.split(SEPARATOR))].filter((value) => value !== '');
}

/** 每段游程展开成各行，同一段的几行共用一份取值 */
function indexOf(runs: readonly PlaylistGroupRun[]): FacetIndexRow<PlaylistFacet>[] {
  return runs.flatMap(({ start, count, key }) => {
    const [genre = '', artist = '', year = ''] = key.split(COLUMN);
    const decade = decadeOfYear(year);
    const values = {
      genre: valuesOf(genre),
      artist: valuesOf(artist),
      decade: decade === null ? [] : [decade],
    };
    return Array.from({ length: count }, (_, at) => ({ key: String(start + at), values }));
  });
}

/**
 * 播放列表页筛选栏的分面：向宿主要整张列表的游程，展开成每一行在各栏里的值，联动的首数由界面照它数。只取边界
 * 不取行，宿主在工作线程上算；另问一次满足分面以外各项条件的是哪些行。只在栏打开着时取，行增删或标签变了
 * 重取。取不到、列表太大时不给取值，栏里不出这几节
 */
export function startPlaylistFacets(
  store: Store,
  deps: PlaylistFacetsDeps,
  host: PlaylistFacetsFace = fb,
): PlaylistFacetsService {
  const slots = createSlots(IDLE);
  const waiter = waitForHost(host);
  let connected = false;
  let disposed = false;

  const read = (entry: Entry) => store.get(entry.own);
  const update = (entry: Entry, patch: Partial<PlaylistFacetsState>) => {
    if (!entry.closed) store.set(entry.own, { ...read(entry), ...patch });
  };

  function stopTimer(entry: Entry): void {
    if (entry.timer !== undefined) clearTimeout(entry.timer);
    entry.timer = undefined;
  }

  async function load(entry: Entry): Promise<void> {
    if (!connected || entry.closed || disposed) return;
    const rows = store.get(deps.rows.stateOf(entry.guid));
    if (rows.status !== 'ready') return;
    entry.loadedFor = `${rows.contentVersion}:${rows.tagVersion}`;
    if (rows.total > MAX_FACET_ROWS) {
      update(entry, { status: 'unavailable', index: [], base: null });
      return;
    }
    const generation = ++entry.generation;
    const stale = () => disposed || entry.closed || generation !== entry.generation;
    update(entry, { status: 'loading' });
    void loadBase(entry);
    const answer = await settle(() => host.playlist.getGroupRuns([PATTERN], entry.guid));
    if (stale()) return;
    if (!answer || answer.success === false)
      update(entry, { status: 'unavailable', index: [], base: null });
    else update(entry, { status: 'ready', index: indexOf(answer.runs) });
  }

  /** 问满足分面以外各项条件的是哪些行。宿主认不出高级查询或取不到时沿用上一份，与表格一致 */
  async function loadBase(entry: Entry): Promise<void> {
    const generation = ++entry.baseGeneration;
    const { baseQuery } = entry;
    if (baseQuery === null) {
      update(entry, { base: null });
      return;
    }
    if (!connected || entry.closed || disposed) return;
    const answer = await settle(() => host.playlist.getMatchingRows(baseQuery, entry.guid));
    if (disposed || entry.closed || generation !== entry.baseGeneration) return;
    if (answer?.success) update(entry, { base: new Set(answer.items.map(String)) });
  }

  function baseQueryOf(guid: string): string | null {
    const filter = trackFilterOf(store.get(deps.filter.stateOf(guid)));
    const { query, filtered } = trackQueryOf(
      { ...filter, facets: EMPTY_TRACK_FACETS },
      store.get(deps.filter.scopeAtom),
    );
    return filtered ? query : null;
  }

  /** 条件变了跟着重问；正在打字时等筛选开始求值，不逐字问宿主 */
  function onFilter(entry: Entry): void {
    const query = baseQueryOf(entry.guid);
    if (query === entry.baseQuery) return;
    if (query !== null && !store.get(deps.filter.stateOf(entry.guid)).scanning) return;
    entry.baseQuery = query;
    void loadBase(entry);
  }

  /** 排一次取数；`delay` 是合并窗口，栏刚打开的第一次不等 */
  function schedule(entry: Entry, delay = FACETS_COALESCE_MS): void {
    stopTimer(entry);
    entry.timer = setTimeout(() => {
      entry.timer = undefined;
      void load(entry);
    }, delay);
  }

  function onRows(entry: Entry): void {
    const rows = store.get(deps.rows.stateOf(entry.guid));
    if (rows.status !== 'ready') return;
    if (entry.loadedFor === `${rows.contentVersion}:${rows.tagVersion}`) return;
    entry.generation += 1;
    schedule(entry);
  }

  const holds = createHolds<Entry>(
    (guid) => {
      const entry: Entry = {
        guid,
        own: slots.own(guid),
        generation: 0,
        timer: undefined,
        loadedFor: '',
        baseQuery: baseQueryOf(guid),
        baseGeneration: 0,
        closed: false,
        off: () => {},
      };
      store.set(entry.own, IDLE);
      const offRows = store.sub(deps.rows.stateOf(guid), () => onRows(entry));
      const offFilter = store.sub(deps.filter.stateOf(guid), () => onFilter(entry));
      entry.off = () => {
        offRows();
        offFilter();
      };
      schedule(entry, 0);
      return entry;
    },
    (entry) => {
      entry.closed = true;
      entry.generation += 1;
      stopTimer(entry);
      entry.off();
      store.set(entry.own, IDLE);
    },
  );

  void waiter.done.then((arrived) => {
    if (!arrived || disposed) return;
    connected = true;
    for (const [, entry] of holds.entries()) schedule(entry, 0);
  });

  return {
    stateOf: slots.view,
    acquire: (guid) => holds.acquire(guid),
    dispose() {
      disposed = true;
      waiter.cancel();
      holds.dispose();
    },
  };
}
