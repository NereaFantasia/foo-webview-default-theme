import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import {
  albumArtistOf,
  albumGroupsAtom,
  albumKeyOf,
  type Album,
} from '../../host/libraryContract.ts';
import { briefNoticeAtom } from '../../kit/briefNotice.ts';
import { serviceKey } from '../../kit/serviceKey.ts';
import type { Store } from '../../kit/store.ts';
import type { NavHistoryService } from '../../nav/navHistory.ts';
import type { MusicClient } from '../../playback/musicClient.ts';
import type { MusicStatusService } from '../../playback/musicStatus.ts';
import type { AlbumLookupsClient } from '../../server/albumLookups.ts';
import type { BackendConnection } from '../../server/backendConnection.ts';
import type { TagEditsService } from '../../track/tagEdits.ts';
import { albumsAtom } from '../albums.ts';
import { fetchAlbumTracks, type AlbumTracksFace } from '../albumTracks.ts';
import type { MusicbrainzClient } from '../biography/identity/musicbrainzApi.ts';
import type { FieldProposal } from './albumFields.ts';
import {
  BATCH_FIELDS,
  findAlbumGaps,
  type AlbumGaps,
  type AlbumGapsFace,
  type BatchField,
} from './albumGaps.ts';
import {
  factsOf,
  filesOf,
  findsAlbums,
  pathsOf,
  type AlbumInfoService,
  type WriteFailures,
} from './albumInfo.ts';
import { lookupRecords, lookupRows, stampOf, type LookupRecord } from './albumLookups.ts';
import {
  batchItem,
  BATCH_FIELDS_PREF,
  isBatchField,
  type BatchItem,
  type WrittenFields,
} from './batchItems.ts';
import {
  applyWrites,
  planWrites,
  reversed,
  type FailedWrite,
  type TrackWrite,
} from './batchWrites.ts';
import {
  ALBUM_SOURCES,
  AlbumSourceError,
  findAlbum,
  musicbrainzAlbums,
  platformAlbums,
  type AlbumSourceFailure,
  type AlbumSourceId,
} from './albumSources.ts';

export interface BatchResult {
  readonly kind: 'write' | 'undo';
  /** 写成了的专辑与文件 */
  readonly albums: number;
  readonly files: number;
  readonly failures: Omit<WriteFailures, 'kind'> | null;
}

export interface BatchState {
  /** loading：在读媒体库的索引与以前的记录 */
  readonly phase: 'loading' | 'ready' | 'failed';
  readonly items: readonly BatchItem[];
  /** 「补全内容」里选了的字段 */
  readonly fields: readonly BatchField[];
  readonly run: 'idle' | 'running' | 'paused';
  /** 正在查的专辑 */
  readonly looking: ReadonlySet<string>;
  /** 这次查找的进度，按专辑计；剩余时间在查过几张之后才给，单位分钟 */
  readonly progress: {
    readonly done: number;
    readonly total: number;
    readonly minutes: number | null;
  };
  /** 停下的来源与原因 */
  readonly stopped: ReadonlyMap<AlbumSourceId, AlbumSourceFailure>;
  /** 正在写入或撤销，按专辑计 */
  readonly job: {
    readonly kind: BatchResult['kind'];
    readonly done: number;
    readonly total: number;
  } | null;
  readonly result: BatchResult | null;
}

export interface AlbumBatchService {
  readonly state: Atom<BatchState>;
  /** 打开批量页。给了 `albums` 时先查这几张，以前查过或忽略的也重新查 */
  open(albums?: readonly Album[]): void;
  /** 页面挂上时调用，答放手函数 */
  want(): () => void;
  reload(): void;
  start(): void;
  pause(): void;
  /** 重新启用停下的来源 */
  resume(source: AlbumSourceId): void;
  /** 勾选或取消几张专辑 */
  toggle(keys: readonly string[], on: boolean): void;
  /** 改「补全内容」；空的不接受 */
  setFields(fields: readonly BatchField[]): void;
  ignore(keys: readonly string[], ignored: boolean): void;
  /** 丢掉以前查到的内容，重新查 */
  again(keys: readonly string[]): void;
  /** 写入勾选的专辑，只填空着的字段 */
  write(): Promise<void>;
  /** 写完手上这一张后停下 */
  stopWriting(): void;
  /** 撤销最近一次写入；之后又被改过的文件不动 */
  undo(): Promise<void>;
  dismissResult(): void;
  dispose(): void;
}

/** 同一张专辑在一个来源上连不上几次后，这次运行不再试 */
const TRIES = 3;
/** 一个来源相邻两张之间的间隔，毫秒。MusicBrainz 的间隔由它的请求队列守着 */
const GAP_MS: Readonly<Record<AlbumSourceId, number>> = { wy: 400, mb: 0, tx: 400 };
/** 连着几张连不上时歇一会儿。MusicBrainz 过载时会随机拒绝，放宽一些 */
const FAILS: Readonly<Record<AlbumSourceId, number>> = { wy: 3, mb: 6, tx: 3 };
const REST_MS = 60_000;
/** 歇过几次仍连不上时停下这个来源 */
const RESTS = 2;
/** 查过几张之后才估剩余时间 */
const SAMPLES = 3;
/** 媒体库有变动后至少隔这么久才重读索引，毫秒 */
const RESCAN_MS = 3000;
const SAVE_MS = 1000;
/** 等本地服务连上的时间，毫秒；超时后先不带以前的记录 */
const ARCHIVE_WAIT_MS = 3000;

interface WrittenAlbum {
  readonly key: string;
  readonly fields: WrittenFields;
  readonly tracks: readonly TrackWrite[];
}

interface Lane {
  /** 正在查的专辑，空闲时为 null */
  key: string | null;
  timer: ReturnType<typeof setTimeout> | undefined;
  fails: number;
  rests: number;
  /** 问过的张数与花的时间，供估算 */
  count: number;
  spent: number;
}

export interface AlbumBatchDeps {
  readonly history: Pick<NavHistoryService, 'navigate'>;
  readonly client: Pick<MusicClient, 'search' | 'list' | 'about'>;
  readonly status: Pick<MusicStatusService, 'state' | 'refresh' | 'reconnect'>;
  readonly musicbrainz: MusicbrainzClient;
  readonly tags: Pick<TagEditsService, 'read' | 'write'>;
  /** 核对对话框的服务 */
  readonly single: Pick<AlbumInfoService, 'genres' | 'saved'>;
  readonly archive: Pick<AlbumLookupsClient, 'load' | 'save' | 'cleared'>;
  readonly port: BackendConnection['port'];
}

/**
 * 批量补全专辑信息。缺哪些字段从媒体库的索引读，查到的内容存在本地服务里，页面上的分类由两者算出；
 * 识别期间不读文件，写入时才按文件里此刻的标签算出要改的内容
 */
export function startAlbumBatch(
  store: Store,
  deps: AlbumBatchDeps,
  host: AlbumTracksFace & AlbumGapsFace = fb,
  now: () => number = Date.now,
): AlbumBatchService {
  const catalogs = {
    wy: platformAlbums(deps.client, 'wy'),
    mb: musicbrainzAlbums(deps.musicbrainz),
    tx: platformAlbums(deps.client, 'tx'),
  };
  const lifetime = new AbortController();
  BATCH_FIELDS_PREF.load(store);
  const phase = atom<BatchState['phase']>('loading');
  const gapsAtom = atom<readonly AlbumGaps[]>([]);
  const records = atom<ReadonlyMap<string, LookupRecord>>(new Map());
  const skipped = atom<ReadonlySet<string>>(new Set<string>());
  const reviewed = atom<ReadonlySet<string>>(new Set<string>());
  /** 写入时才知道标签里有非 ASCII 文字的 WAV 专辑 */
  const refused = atom<ReadonlySet<string>>(new Set<string>());
  /** 从菜单点名的专辑，排在列表最前 */
  const named = atom<ReadonlySet<string>>(new Set<string>());
  /** 这次运行写入过的专辑与字段 */
  const written = atom<ReadonlyMap<string, WrittenFields>>(new Map());
  const run = atom<BatchState['run']>('idle');
  const looking = atom<ReadonlySet<string>>(new Set<string>());
  const stopped = atom<BatchState['stopped']>(new Map());
  const job = atom<BatchState['job']>(null);
  const result = atom<BatchResult | null>(null);
  /** 这次查找问过的次数，与不必再问的张数 */
  const asked = atom({ times: 0, albums: 0 });

  let watchers = 0;
  let loaded = false;
  let archived = false;
  let scanning = 0;
  let rescan: ReturnType<typeof setTimeout> | undefined;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let halted = false;
  let lastWrite: readonly WrittenAlbum[] = [];
  /** 点名要先查的专辑 */
  let first = new Set<string>();
  const unsaved = new Map<string, LookupRecord | null>();
  const tries = new Map<string, number>();
  const lanes = Object.fromEntries(
    ALBUM_SOURCES.map((id): [AlbumSourceId, Lane] => [
      id,
      { key: null, timer: undefined, fails: 0, rests: 0, count: 0, spent: 0 },
    ]),
  ) as Record<AlbumSourceId, Lane>;

  /** 能用的来源；平台的状态还没读到时为 null。来源没变时沿用同一个数组，各张不必重算 */
  let usable: readonly AlbumSourceId[] = [];
  const available = atom((get): readonly AlbumSourceId[] | null => {
    const read = get(deps.status.state);
    if (read.status === 'unknown') return null;
    const next = ALBUM_SOURCES.filter(
      (id) => id === 'mb' || (read.status === 'ready' && findsAlbums(read.music, id)),
    );
    if (next.join() !== usable.join()) usable = next;
    return usable;
  });

  const NONE: WrittenFields = new Map();
  /** 每张算过一次就留着，依据没变时沿用同一个对象 */
  let memo = new Map<string, { readonly by: readonly unknown[]; readonly item: BatchItem }>();
  const items = atom((get): readonly BatchItem[] => {
    const known = get(records);
    const done = get(written);
    const sources = get(available) ?? ALBUM_SOURCES;
    const genres = get(deps.single.genres);
    const fields = get(BATCH_FIELDS_PREF.atom);
    const next: typeof memo = new Map();
    const list = get(gapsAtom).map((entry) => {
      const { key } = entry;
      const own = known.get(key) ?? null;
      const state = {
        record: own?.stamp === stampOf(entry.album) ? own : null,
        skipped: get(skipped).has(key),
        reviewed: get(reviewed).has(key),
        refused: get(refused).has(key),
        written: done.get(key) ?? NONE,
        fields,
        sources,
        genres,
      };
      const by = [entry, ...Object.values(state)];
      const old = memo.get(key);
      const kept =
        old && by.every((value, at) => value === old.by[at])
          ? old
          : { by, item: batchItem(entry, state) };
      next.set(key, kept);
      return kept.item;
    });
    memo = next;
    const shown = list.filter((item) => Object.keys(item.gaps).length || item.written.size);
    const front = get(named);
    return front.size
      ? [
          ...shown.filter(({ key }) => front.has(key)),
          ...shown.filter(({ key }) => !front.has(key)),
        ]
      : shown;
  });

  const tryKey = (id: AlbumSourceId, key: string) => `${id}\0${key}`;
  /** 这个来源现在能替这一张做的事还没做完 */
  const open = (item: BatchItem, id: AlbumSourceId) =>
    item.outcome !== 'ignored' &&
    item.left.includes(id) &&
    !store.get(stopped).has(id) &&
    (tries.get(tryKey(id, item.key)) ?? 0) < TRIES;

  const pending = (item: BatchItem) => ALBUM_SOURCES.some((id) => open(item, id));

  const progress = atom((get): BatchState['progress'] => {
    const { albums } = get(asked);
    get(stopped);
    const list = get(items);
    const total = albums + list.filter(pending).length;
    const spans = ALBUM_SOURCES.flatMap((id) => {
      const waiting = list.filter((item) => open(item, id)).length;
      const { count, spent } = lanes[id];
      if (!waiting) return [];
      return [count < SAMPLES ? null : (waiting * spent) / count];
    });
    const minutes = spans.some((span) => span === null)
      ? null
      : Math.ceil(Math.max(0, ...spans.map((span) => span ?? 0)) / 60_000);
    return { done: albums, total, minutes };
  });

  const state = atom((get): BatchState => ({
    phase: get(phase),
    items: get(items),
    fields: get(BATCH_FIELDS_PREF.atom),
    run: get(run),
    looking: get(looking),
    progress: get(progress),
    stopped: get(stopped),
    job: get(job),
    result: get(result),
  }));

  async function scan(): Promise<void> {
    const list = store.get(albumsAtom);
    if (list.status !== 'ready' && !list.albums.length) {
      if (list.status === 'failed') store.set(phase, 'failed');
      return;
    }
    const mine = ++scanning;
    const found = await findAlbumGaps(host, list.albums, store.get(albumGroupsAtom));
    if (mine !== scanning || lifetime.signal.aborted) return;
    if (!found) {
      if (store.get(phase) === 'loading') store.set(phase, 'failed');
      return;
    }
    const gaps = new Map(found.map((entry) => [entry.key, entry]));
    store.set(
      gapsAtom,
      list.albums.flatMap((album): AlbumGaps[] => {
        const key = albumKeyOf(album);
        const own = gaps.get(key);
        // 刚写全的专辑已不缺字段，仍留在原处
        return own ? [own] : store.get(written).has(key) ? [{ key, album, gaps: {} }] : [];
      }),
    );
    if (loaded) store.set(phase, 'ready');
    pump();
  }

  function restore(): void {
    if (archived || lifetime.signal.aborted) return;
    archived = true;
    deps.archive.load().then(
      (rows) => {
        if (lifetime.signal.aborted) return;
        // 等待期间已经查到的、点名要重查的以手上的为准
        const old = [...lookupRecords(rows)].filter(([key]) => !unsaved.has(key));
        store.set(records, new Map([...old, ...store.get(records)]));
        ready();
      },
      () => {
        archived = false;
        ready();
      },
    );
  }
  function ready(): void {
    if (loaded) return;
    loaded = true;
    void scan();
  }

  let waitTimer: ReturnType<typeof setTimeout> | undefined;
  function begin(): void {
    deps.status.refresh();
    if (loaded) return void scan();
    if (store.get(deps.port) !== null) restore();
    else waitTimer ??= setTimeout(ready, ARCHIVE_WAIT_MS);
  }

  function flush(): void {
    clearTimeout(saveTimer);
    saveTimer = undefined;
    if (!unsaved.size || store.get(deps.port) === null) return;
    const batch = new Map(unsaved);
    unsaved.clear();
    deps.archive.save(lookupRows(batch)).catch(() => {
      // 没存上的留到下一次；期间又有新内容的以新的为准
      for (const [key, record] of batch) if (!unsaved.has(key)) unsaved.set(key, record);
    });
  }
  function remember(changes: ReadonlyMap<string, LookupRecord | null>): void {
    const next = new Map(store.get(records));
    for (const [key, record] of changes) {
      if (record) next.set(key, record);
      else next.delete(key);
      unsaved.set(key, record);
    }
    store.set(records, next);
    saveTimer ??= setTimeout(flush, SAVE_MS);
  }

  const itemsOf = (keys: readonly string[]): readonly BatchItem[] => {
    const wanted = new Set(keys);
    return store.get(items).filter(({ key }) => wanted.has(key));
  };
  const recordOf = (album: Album): LookupRecord => {
    const old = store.get(records).get(albumKeyOf(album));
    const stamp = stampOf(album);
    return old?.stamp === stamp ? old : { stamp, asked: [], found: [], ignored: false };
  };

  function halt(id: AlbumSourceId, reason: AlbumSourceFailure): void {
    store.set(stopped, new Map(store.get(stopped)).set(id, reason));
  }

  async function look(id: AlbumSourceId, { key, album }: BatchItem): Promise<void> {
    const lane = lanes[id];
    lane.key = key;
    store.set(looking, new Set(store.get(looking)).add(key));
    const began = now();
    let wait = GAP_MS[id];
    try {
      const tracks = await fetchAlbumTracks(host, album);
      const songs = tracks.map(({ title, duration }) => ({ title, seconds: duration }));
      const wanted = { title: album.name, artist: albumArtistOf(album), songs };
      const found = songs.length ? await findAlbum(catalogs[id], wanted, lifetime.signal) : null;
      if (lifetime.signal.aborted) return;
      const record = recordOf(album);
      const own = found && {
        title: found.record.title,
        matched: found.matched,
        facts: {
          ...factsOf({ title: album.name, count: songs.length }, id, found),
          trackNumbers: null,
        },
      };
      remember(
        new Map([
          [
            key,
            {
              ...record,
              asked: [...record.asked.filter((item) => item !== id), id],
              found: [
                ...record.found.filter(({ facts }) => facts.origin !== id),
                ...(own ? [own] : []),
              ],
            },
          ],
        ]),
      );
      lane.fails = 0;
      lane.rests = 0;
    } catch (error) {
      if (lifetime.signal.aborted) return;
      tries.set(tryKey(id, key), (tries.get(tryKey(id, key)) ?? 0) + 1);
      if (error instanceof AlbumSourceError) {
        if (error.reason !== 'offline') halt(id, error.reason);
        lane.fails += 1;
        if (lane.fails >= FAILS[id]) {
          lane.fails = 0;
          lane.rests += 1;
          if (lane.rests > RESTS) halt(id, 'offline');
          else wait = REST_MS;
        }
      }
    }
    lane.key = null;
    lane.count += 1;
    lane.spent += now() - began + (wait === REST_MS ? 0 : wait);
    const left = new Set(store.get(looking));
    if (!ALBUM_SOURCES.some((other) => lanes[other].key === key)) left.delete(key);
    store.set(looking, left);
    const [after] = itemsOf([key]);
    store.set(asked, (count) => ({
      times: count.times + 1,
      albums: count.albums + (after && pending(after) ? 0 : 1),
    }));
    lane.timer = setTimeout(() => {
      lane.timer = undefined;
      pump();
    }, wait);
    pump();
  }

  /** 让空着的来源接着查；都没有可查的就结束 */
  function pump(): void {
    if (store.get(run) !== 'running' || store.get(phase) !== 'ready') return;
    if (store.get(available) === null) return;
    const list = store.get(items);
    let working = false;
    for (const id of ALBUM_SOURCES) {
      const lane = lanes[id];
      if (lane.key === null && lane.timer === undefined) {
        const queue = list.filter((item) => open(item, id));
        const next = queue.find(({ key }) => first.has(key)) ?? queue[0];
        if (!next) continue;
        void look(id, next);
      }
      working = true;
    }
    if (!working) finish();
  }

  function finish(): void {
    store.set(run, 'idle');
    first = new Set();
    flush();
    if (watchers > 0) return;
    const count = store
      .get(items)
      .filter(({ group }) => group === 'ready' || group === 'confirm').length;
    const halted = store.get(stopped).size > 0;
    store.set(briefNoticeAtom, {
      text: halted
        ? 'albumBatch.interrupted'
        : count
          ? 'albumBatch.finished'
          : 'albumBatch.finishedNone',
      params: { count },
      ...(count || halted
        ? { action: { label: 'albumBatch.view', run: () => service.open() } }
        : {}),
    });
  }

  function start(): void {
    if (store.get(run) === 'running') return;
    if (store.get(run) === 'idle') {
      tries.clear();
      store.set(stopped, new Map());
      for (const lane of Object.values(lanes)) Object.assign(lane, { fails: 0, rests: 0 });
      store.set(asked, { times: 0, albums: 0 });
    }
    store.set(run, 'running');
    pump();
  }

  /** 从集合里加上或去掉几个键 */
  const mark = (target: typeof skipped, keys: readonly string[], on: boolean) => {
    const next = new Set(store.get(target));
    for (const key of keys)
      if (on) next.add(key);
      else next.delete(key);
    store.set(target, next);
  };
  /** 记下一张专辑写入或撤销了哪些字段 */
  const noteWritten = (key: string, fields: WrittenFields, undone: boolean) => {
    const own = new Map(store.get(written).get(key));
    for (const [field, text] of fields)
      if (undone) own.delete(field);
      else own.set(field, text);
    const next = new Map(store.get(written));
    if (own.size) next.set(key, own);
    else next.delete(key);
    store.set(written, next);
  };
  const batchFields = (fields: readonly FieldProposal[]): WrittenFields =>
    new Map(
      fields.flatMap(({ field, text }) => (isBatchField(field) ? [[field, text] as const] : [])),
    );

  function conclude(
    kind: BatchResult['kind'],
    albums: readonly WrittenAlbum[],
    failed: readonly FailedWrite[],
  ): void {
    const reason = failed[0]?.[1];
    const paths = pathsOf(failed.map(([track]) => track));
    store.set(job, null);
    store.set(result, {
      kind,
      albums: albums.length,
      files: filesOf(albums.flatMap(({ tracks }) => tracks.map(({ track }) => track))),
      failures: reason ? { count: paths.length, paths, reason } : null,
    });
    void scan();
  }

  const service: AlbumBatchService = {
    state,
    open(albums) {
      if (albums?.length) {
        const keys = albums.map((album) => albumKeyOf(album) as string);
        first = new Set([...first, ...keys]);
        store.set(named, new Set(keys));
        for (const key of keys) for (const id of ALBUM_SOURCES) tries.delete(tryKey(id, key));
        remember(new Map(keys.map((key) => [key, null])));
        start();
        begin();
      } else store.set(named, new Set());
      deps.history.navigate({ id: 'albumBatch' });
    },
    want() {
      watchers += 1;
      if (watchers === 1) begin();
      let held = true;
      return () => {
        if (!held) return;
        held = false;
        watchers -= 1;
      };
    },
    reload() {
      store.set(phase, 'loading');
      begin();
    },
    start,
    pause() {
      if (store.get(run) === 'running') store.set(run, 'paused');
      flush();
    },
    resume(id) {
      const next = new Map(store.get(stopped));
      next.delete(id);
      store.set(stopped, next);
      Object.assign(lanes[id], { fails: 0, rests: 0 });
      for (const key of tries.keys()) if (key.startsWith(`${id}\0`)) tries.delete(key);
      if (id !== 'mb') void deps.status.reconnect();
      if (store.get(run) === 'idle') store.set(run, 'running');
      pump();
    },
    toggle(keys, on) {
      if (!store.get(job)) mark(skipped, keys, !on);
    },
    setFields(fields) {
      const next = BATCH_FIELDS.filter((field) => fields.includes(field));
      if (next.length && !store.get(job)) BATCH_FIELDS_PREF.set(store, next);
    },
    ignore(keys, ignored) {
      remember(
        new Map(itemsOf(keys).map(({ key, album }) => [key, { ...recordOf(album), ignored }])),
      );
      pump();
    },
    again(keys) {
      for (const key of keys) for (const id of ALBUM_SOURCES) tries.delete(tryKey(id, key));
      store.set(written, new Map([...store.get(written)].filter(([key]) => !keys.includes(key))));
      mark(reviewed, keys, false);
      mark(refused, keys, false);
      remember(new Map(keys.map((key) => [key, null])));
      if (store.get(run) === 'idle') start();
      else pump();
    },
    async write() {
      if (store.get(job)) return;
      const chosen = store.get(items).filter(({ on }) => on);
      if (!chosen.length) return;
      halted = false;
      store.set(result, null);
      const done: WrittenAlbum[] = [];
      const failed: FailedWrite[] = [];
      for (const [index, item] of chosen.entries()) {
        if (halted || lifetime.signal.aborted) break;
        store.set(job, { kind: 'write', done: index, total: chosen.length });
        const plan = await planWrites(host, deps.tags, store.get(deps.single.genres), item);
        if (!plan) continue;
        failed.push(...plan.unread.map((track): FailedWrite => [track, 'unread']));
        const before = failed.length;
        const tracks = await applyWrites(deps.tags, plan.writes, failed, lifetime.signal);
        if (failed.slice(before).some(([, reason]) => reason === 'ascii'))
          mark(refused, [item.key], true);
        if (!tracks.length) continue;
        const fields = batchFields(item.proposals.filter(({ on }) => on));
        done.push({ key: item.key, fields, tracks });
        // 有文件没写进去的专辑仍列着，可以再写一次
        if (failed.length === before) noteWritten(item.key, fields, false);
      }
      if (lifetime.signal.aborted) return;
      if (done.length) lastWrite = done;
      conclude('write', done, failed);
    },
    stopWriting() {
      halted = true;
    },
    async undo() {
      if (store.get(job) || !lastWrite.length) return;
      const albums = lastWrite;
      lastWrite = [];
      halted = false;
      store.set(result, null);
      const done: WrittenAlbum[] = [];
      const failed: FailedWrite[] = [];
      for (const [index, item] of albums.entries()) {
        store.set(job, { kind: 'undo', done: index, total: albums.length });
        const tracks = await applyWrites(deps.tags, reversed(item.tracks), failed, lifetime.signal);
        if (lifetime.signal.aborted) return;
        if (tracks.length) done.push({ ...item, tracks });
        noteWritten(item.key, item.fields, true);
      }
      conclude('undo', done, failed);
    },
    dismissResult: () => store.set(result, null),
    dispose() {
      flush();
      lifetime.abort();
      for (const { timer } of Object.values(lanes)) clearTimeout(timer);
      clearTimeout(rescan);
      clearTimeout(waitTimer);
      for (const stop of stops) stop();
    },
  };

  const stops = [
    // 清单换了就重读索引；写入期间攒着，写完再读
    store.sub(albumsAtom, () => {
      if (!loaded || store.get(job) || rescan !== undefined) return;
      if (!watchers && store.get(run) !== 'running') return;
      rescan = setTimeout(
        () => {
          rescan = undefined;
          if (!store.get(job)) void scan();
        },
        store.get(phase) === 'loading' ? 0 : RESCAN_MS,
      );
    }),
    store.sub(deps.port, () => {
      if (store.get(deps.port) === null) return;
      if (watchers || loaded) restore();
      flush();
    }),
    store.sub(available, pump),
    // 账号有变动时再给要登录的来源一次机会，仍未登录的查一次又会停下
    store.sub(deps.status.state, () => {
      const kept = [...store.get(stopped)].filter(([, reason]) => reason !== 'sign-in');
      if (kept.length === store.get(stopped).size) return;
      store.set(stopped, new Map(kept));
      pump();
    }),
    store.sub(BATCH_FIELDS_PREF.atom, pump),
    // 列表里的专辑在对话框里写入或撤销了
    store.sub(deps.single.saved, () => {
      const change = store.get(deps.single.saved);
      if (!change || !store.get(gapsAtom).some(({ key }) => key === change.key)) return;
      noteWritten(change.key, batchFields(change.fields), change.undone);
      mark(reviewed, [change.key], !change.undone);
    }),
    store.sub(deps.archive.cleared, () => {
      unsaved.clear();
      store.set(records, new Map());
    }),
  ];
  return service;
}

export const albumBatchKey = serviceKey<AlbumBatchService>('albumBatch');
