import type { LocatedTrack, PlaylistInfo } from 'foo-webview-sdk';
import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { settle } from '../../host/hostCall.ts';
import { waitForHost, type HostReadyFace } from '../../host/waitForHost.ts';
import type { Store } from '../../kit/store.ts';
import { trackKeyOf } from '../playbackContract.ts';
import { playlistsAtom, type PlaylistsService } from '../playlists.ts';
import { resumePointAtom, rowOfPoint } from '../resumePoint.ts';
import type { QueueSpot, QueueView } from './queueState.ts';
import {
  EMPTY_UP_NEXT,
  upNextTrackOf,
  type UpNextRow,
  type UpNextTrack,
  type UpNextView,
} from './upNextModel.ts';
import { createUpNextPages, type UpNextRange } from './upNextPages.ts';

export interface UpNextFace extends HostReadyFace {
  on: typeof fb.on;
  player: Pick<typeof fb.player, 'getCurrentTrackIndex'>;
  config: Pick<typeof fb.config, 'getPlaybackFollowCursor'>;
  playlist: Pick<typeof fb.playlist, 'getTracks'>;
}

/** 推算「接下来」所需的几项输入，由装配处从播放服务与队列服务传入 */
export interface UpNextDeps {
  /** 播放顺序的名字，没有读到时为 null */
  readonly order: Atom<string | null>;
  readonly stopped: Atom<boolean>;
  readonly queue: Atom<QueueView>;
  /** 播放列表目录由它维护，从 `playlistsAtom` 读；目录可能没跟上时经它现读 */
  readonly playlists: Pick<PlaylistsService, 'ready' | 'refresh'>;
}

export { UP_NEXT_FIELDS, UP_NEXT_PAGE_SIZE } from './upNextModel.ts';
export type { UpNextRow, UpNextTrack, UpNextView } from './upNextModel.ts';

const viewAtom = atom<UpNextView>(EMPTY_UP_NEXT);
const earlierAtom = atom<UpNextView>(EMPTY_UP_NEXT);
const currentAtom = atom<LocatedTrack | null>(null);
const followCursorAtom = atom<boolean | null>(null);

/** 队列页列出的那一段：推算得出下一首时与 `upNextAtom` 相同，推算不出时是整张列表（`whole` 不为 null） */
export const upListAtom: Atom<UpNextView> = atom((get) => get(viewAtom));

/** foobar2000 的「播放跟随光标」是否开着；还没读到时为 null */
export const playbackFollowsCursorAtom: Atom<boolean | null> = atom((get) => get(followCursorAtom));

const PENDING_UP_NEXT: UpNextView = { ...EMPTY_UP_NEXT, refreshing: true };
/** 推算出的后续曲目，第一行就是下一首；推算不出时为空 */
export const upNextAtom: Atom<UpNextView> = atom((get) => {
  const view = get(viewAtom);
  if (!view.whole) return view;
  return view.refreshing ? PENDING_UP_NEXT : EMPTY_UP_NEXT;
});
/**
 * 正在播放的曲目之前的各行，偏移就是行号，`total` 是行数。正在播放的是第 0 行时 `total` 为 0、`list` 不为 null。
 * 播放列表外的曲目排在起点那一行之后，因此起点那一行也在内。推算不出「接下来」时 `list` 为 null
 */
export const upEarlierAtom: Atom<UpNextView> = atom((get) => get(earlierAtom));
/**
 * 前面那一段末尾正在播的这一首，与这一段、「接下来」同时换上：队列页里这三处同一帧切到下一首。
 * 取自换曲事件；前面那一段的 `list` 为 null、正在播放的在列表外，或还没收到过换曲事件时为 null
 */
export const upCurrentAtom: Atom<LocatedTrack | null> = atom((get) => get(currentAtom));

/** 能推算出下一首的两种顺序。其余几种是随机顺序，单曲循环只重播当前这首 */
const PREDICTABLE = new Set(['default', 'repeat-playlist']);

const ITEM_EVENTS = [
  'playlist:itemsAdded',
  'playlist:itemsRemoved',
  'playlist:itemsReordered',
  'playlist:itemsReplaced',
] as const;
const LIST_EVENTS = ['playlist:created', 'playlist:removed', 'playlist:reordered'] as const;

interface ResumeSpot extends QueueSpot {
  readonly handle?: string;
  readonly key?: string;
}

export interface UpNextService {
  readonly ready: Promise<void>;
  readRange(first: number, last: number, retry?: boolean): Promise<void>;
  readSelection(offsets: readonly number[], version: number): Promise<UpNextRow[] | null>;
  /** 前面那一段按行号读取，规则同 `readRange` */
  readEarlier(first: number, last: number, retry?: boolean): Promise<void>;
  /** 这一段已读的行不因视口移走而被挤掉，规则见 `createUpNextPages` 的 `keep` */
  keepRange(range: UpNextRange | null): void;
  /** 前面那一段的 `keepRange` */
  keepEarlier(range: UpNextRange | null): void;
  dispose(): void;
}

/**
 * 「接下来」：队列播完之后核心会接着播放的曲目，按正在播放的列表推算，只读
 *
 * 起点是续播起点：播放列表里的曲目时就是它起播的那一行，换曲时取自事件载荷，启动时读 `getCurrentTrackIndex`。
 * 队列里若有带列表位置的条目，播完它们后起点跟到最后一条的位置，可能换到另一张列表。从起点的下一行往下列，
 * 到列表末尾为止。
 * 列表循环时回到开头是播放顺序的事，这里不列
 *
 * 下面几种情形推算不出或推算不准，`upNextAtom` 为空，`upListAtom` 改为列出起点所在的整张列表：
 * - 随机类顺序与单曲循环
 * - 开了「播放跟随光标」（下一首可能是焦点所在的那行）
 * - 停止时
 * - 播放列表外的曲目（只带句柄的队列条目）期间，起点那一首从它的列表里移除了。这期间宿主不报起点，沿用之前
 *   记下的那一行，列表改动后按曲目重新找到它
 */
export function startUpNext(store: Store, deps: UpNextDeps, host: UpNextFace = fb): UpNextService {
  store.set(viewAtom, { ...EMPTY_UP_NEXT, refreshing: true });
  store.set(earlierAtom, EMPTY_UP_NEXT);
  store.set(followCursorAtom, null);
  let disposed = false;
  let generation = 0;
  // 读取起点的代次与推算的代次分开：起点只因换曲、列表变动而推进，推算还会因顺序、队列的变化而推进
  let anchorGeneration = 0;
  let readingAnchor = false;
  let anchor: QueueSpot | null = null;
  // 起点所在列表的 GUID，宿主没报时为 null。序号会随增删、重排变，用它认目录里的那一张是否还是同一张
  let anchorGuid: string | null = null;
  // 正在播放的不在任何列表里，起点是之前记下的
  let outside = false;
  // 换曲事件报来的是列表外的曲目，起点那一行已经播过。启动时读不到位置的不算，那时起点就是正在播放的那一行
  let beside = false;
  // 播放列表外的曲目期间列表变过，起点那一首已找不到
  let drifted = false;
  let computedSpot: ResumeSpot | null = null;
  let queuedSource: { key: string; guid: string } | null = null;
  const offs: (() => void)[] = [];
  const waiter = waitForHost(host);

  // 换曲时「接下来」少一行、前面那一段多一行。一段读好后先等另一段，两段同时换上，滚动高度与阅读锚点不会在中途错开。
  // 还在读的那一段只换上刷新标记与代次，行与总数沿用已发布的：连续换曲时，上一轮读好却还没发布的总数也不会漏出去
  let nextView = store.get(viewAtom);
  let earlierView = store.get(earlierAtom);
  // 最近一次换曲事件带来的曲目，它就是起播那一行；`nextCurrent` 随下一次两段同时换上
  let anchorTrack: LocatedTrack | null = null;
  let nextCurrent: LocatedTrack | null = null;
  const refreshing = (target: typeof viewAtom, view: UpNextView) =>
    store.set(target, { ...store.get(target), refreshing: true, version: view.version });
  const sync = () => {
    if (disposed) return;
    if (!nextView.refreshing && !earlierView.refreshing) {
      store.set(currentAtom, nextCurrent);
      store.set(viewAtom, nextView);
      store.set(earlierAtom, earlierView);
      return;
    }
    if (nextView.refreshing) refreshing(viewAtom, nextView);
    if (earlierView.refreshing) refreshing(earlierAtom, earlierView);
  };
  const pages = createUpNextPages(host.playlist, (view) => {
    nextView = view;
    sync();
  });
  const earlier = createUpNextPages(
    host.playlist,
    (view) => {
      earlierView = view;
      sync();
    },
    { lazy: true },
  );

  function startSpot(): ResumeSpot | null {
    const { entries } = store.get(deps.queue);
    for (let index = entries.length - 1; index >= 0; index--) {
      const entry = entries[index];
      if (entry?.spot) return { ...entry.spot, handle: entry.track.handle, key: entry.key };
    }
    return anchor;
  }

  /** 几次读取同时在途时只认最后发出的那次，晚到的旧应答不会盖掉新的起点 */
  async function readAnchor(): Promise<boolean> {
    const mine = ++anchorGeneration;
    readingAnchor = true;
    const answer = await settle(() => host.player.getCurrentTrackIndex());
    if (disposed || mine !== anchorGeneration) return false;
    readingAnchor = false;
    if (answer?.success !== true) {
      anchor = null;
      return true;
    }
    locate(answer.playlist, answer.index, answer.playlistGuid);
    return true;
  }

  /** 没有列表位置时沿用之前记下的那一行 */
  function locate(
    playlist: number | null | undefined,
    row: number | null | undefined,
    guid: string | null | undefined,
  ): void {
    if (playlist == null || row == null) {
      outside = anchor !== null;
      return;
    }
    anchor = { playlist, row };
    anchorGuid = guid ?? null;
    outside = false;
    beside = false;
    drifted = false;
  }

  /**
   * 宿主报不出起点时取上次播放到的那一行：foobar2000 重启之后还没有播放过，或它恢复的在线曲目还没打开。
   * 按正在播放的不在列表里处理，等换曲事件带来起点
   */
  function recall(): void {
    const last = store.get(resumePointAtom);
    const list = directory().find((item) => item.guid === last?.guid);
    if (!last || !list || last.row >= list.trackCount) return;
    anchor = { playlist: list.index, row: last.row };
    anchorGuid = list.guid;
    outside = true;
  }

  /** 目录里的全部列表，含宿主自建的那几张：主题从专用列表起播 */
  const directory = (): readonly PlaylistInfo[] => {
    const { items, hidden } = store.get(playlistsAtom);
    return [...items, ...hidden];
  };

  /**
   * 目录里序号为 `index` 的那张。找不到或 GUID 与 `guid` 不符时，目录还没跟上（刚建好就起播、序号刚挪过），
   * 现读一次再找。读不出时目录保持上一次读回的内容
   */
  async function listAt(index: number, guid: string | null): Promise<PlaylistInfo | undefined> {
    const find = () => directory().find((playlist) => playlist.index === index);
    const found = find();
    if (found && (guid === null || found.guid === guid)) return found;
    await deps.playlists.refresh();
    return find();
  }

  /** 起点所在的列表，按 GUID 找：增删、重排列表后序号会变。没有起点或列表已删除时为 undefined */
  async function anchorList(): Promise<PlaylistInfo | undefined> {
    if (!anchor) return undefined;
    const { playlist } = anchor;
    const find = () =>
      directory().find((item) =>
        anchorGuid === null ? item.index === playlist : item.guid === anchorGuid,
      );
    const found = find();
    if (found) return found;
    await deps.playlists.refresh();
    return find();
  }

  async function trackAt(guid: string, row: number): Promise<UpNextTrack | null> {
    const page = await settle(() =>
      host.playlist.getTracks(guid, row, 1, undefined, ['handle', 'path', 'subsong']),
    );
    const track = page?.success === true ? page.tracks[0] : undefined;
    return track ? upNextTrackOf(track) : null;
  }

  const resetBoth = () => {
    nextCurrent = null;
    pages.reset(null);
    earlier.reset(null);
  };

  async function recompute(): Promise<void> {
    if (disposed) return;
    const mine = ++generation;
    pages.suspend();
    earlier.suspend();
    const order = store.get(deps.order);
    const followCursor = store.get(followCursorAtom);
    if (order === null || followCursor === null) {
      resetBoth();
      return;
    }
    if (readingAnchor) return;
    const start = startSpot();
    computedSpot = start;
    const stopped = store.get(deps.stopped);
    if (!PREDICTABLE.has(order) || stopped || followCursor || drifted) {
      const list = await anchorList();
      if (disposed || mine !== generation) return;
      if (!list) {
        resetBoth();
        return;
      }
      nextCurrent = null;
      earlier.reset(null);
      // 停止时宿主报的是续播那一行，不是正在播放的
      const playing = stopped || outside || drifted ? null : (anchor?.row ?? null);
      await pages.replace({
        list: { guid: list.guid, index: list.index, name: list.name },
        count: list.trackCount,
        after: 0,
        total: list.trackCount,
        whole: { playing },
      });
      return;
    }
    if (!start) {
      resetBoth();
      return;
    }
    const list = await listAt(start.playlist, start === anchor ? anchorGuid : null);
    if (disposed || mine !== generation) return;
    if (!list || start.row < 0 || start.row >= list.trackCount) {
      resetBoth();
      return;
    }

    if (start.handle && start.key) {
      // 外部条目的列表序号与行号可能过时。身份不符时停止推算，不把另一首的后续当作来源
      if (queuedSource?.key === start.key && queuedSource.guid !== list.guid) {
        resetBoth();
        return;
      }
      const listed = await trackAt(list.guid, start.row);
      if (disposed || mine !== generation) return;
      if (listed?.handle !== start.handle) {
        resetBoth();
        return;
      }
      queuedSource = { key: start.key, guid: list.guid };
    } else queuedSource = null;
    // 前面那一段跟着正在播放的这一行，不跟续播起点：队列里排着别处的曲目时，两者不在同一张列表
    const playing =
      outside && !beside ? undefined : directory().find((item) => item.index === anchor?.playlist);
    const row = anchor?.row ?? -1;
    // 重播起点那一行，或给它换了音质时，宿主也不报位置：正在播放的就是那一行，它不算在前面。
    // 换音质后句柄会变，按曲目身份比较
    const replaying =
      beside &&
      playing !== undefined &&
      anchorTrack !== null &&
      trackKeyOf(await trackAt(playing.guid, row)) === trackKeyOf(anchorTrack);
    if (disposed || mine !== generation) return;
    nextCurrent =
      playing && anchorTrack?.playlistGuid === playing.guid && anchorTrack.index === row
        ? anchorTrack
        : null;
    if (playing && row >= 0 && row < playing.trackCount)
      void earlier.replace({
        list: { guid: playing.guid, index: playing.index, name: playing.name },
        count: playing.trackCount,
        after: 0,
        total: beside && !replaying ? row + 1 : row,
      });
    else earlier.reset(null);
    // 只列这一轮还剩的曲目：循环列表走到末尾后回到开头是播放顺序的事，不在这里推算。最后一首在播放时 total 为 0，这一段不出现
    const after = start.row + 1;
    await pages.replace({
      list: { guid: list.guid, index: list.index, name: list.name },
      count: list.trackCount,
      after,
      total: list.trackCount - after,
    });
  }

  const refresh = async (moved: boolean, track?: LocatedTrack) => {
    // 换曲已发生、起点尚未读回时，旧的续读也不能再写入状态
    generation++;
    pages.suspend();
    earlier.suspend();
    if (track) {
      // 换曲事件带着起播的位置，还在途的起点读取作废
      anchorGeneration++;
      readingAnchor = false;
      anchorTrack = track;
      locate(track.playlist, track.index, track.playlistGuid);
      beside = outside;
      // 起播前常先改了来源列表（主题起播先换掉专用列表的内容），列表事件那一路的重算已随起点读取作废，
      // 目录里的行数要在这里读回
      if (track.playlist != null) await deps.playlists.refresh();
    } else if (outside && moved) {
      const mine = ++anchorGeneration;
      readingAnchor = true;
      const point = store.get(resumePointAtom);
      const [found] = await Promise.all([
        point !== null && point.guid === anchorGuid ? rowOfPoint(host, point) : null,
        deps.playlists.refresh(),
      ]);
      if (disposed || mine !== anchorGeneration) return;
      readingAnchor = false;
      const list = directory().find((item) => item.guid === anchorGuid);
      drifted = !found || !list;
      if (found && list) anchor = { playlist: list.index, row: found.row };
    } else {
      // 列表有增删重排时，目录里的行数、序号也要等它读回
      const [read] = await Promise.all([
        readAnchor(),
        moved ? deps.playlists.refresh() : undefined,
      ]);
      if (!read) return;
    }
    await recompute();
  };

  async function connect(): Promise<void> {
    const arrived = await waiter.done;
    if (disposed || !arrived) return;
    offs.push(
      host.on('playback:trackChanged', (track) => void refresh(false, track)),
      host.on('playback:followCursorChanged', ({ enabled }) => {
        store.set(followCursorAtom, enabled);
        void recompute();
      }),
      ...ITEM_EVENTS.map((event) =>
        host.on(event, ({ playlist }) => {
          if (
            playlist === anchor?.playlist ||
            playlist === startSpot()?.playlist ||
            playlist === nextView.list?.index
          ) {
            void refresh(true);
          }
        }),
      ),
      ...LIST_EVENTS.map((event) => host.on(event, () => void refresh(true))),
      host.on('playlist:renamed', () => void deps.playlists.refresh().then(recompute)),
      store.sub(deps.order, () => void recompute()),
      store.sub(deps.stopped, () => void refresh(false)),
      store.sub(deps.queue, () => {
        const next = startSpot();
        // 手动队列回读与状态刷新未变更续播起点时，保留滚动高度与已加载分页数据
        if (
          next?.playlist !== computedSpot?.playlist ||
          next?.row !== computedSpot?.row ||
          next?.handle !== computedSpot?.handle ||
          next?.key !== computedSpot?.key
        )
          void recompute();
      }),
    );
    const follow = await settle(() => host.config.getPlaybackFollowCursor());
    if (disposed) return;
    // 事件已给出当前值时，初读的旧值不再可信
    if (store.get(followCursorAtom) === null && follow?.success === true)
      store.set(followCursorAtom, follow.enabled);
    await Promise.all([readAnchor(), deps.playlists.ready]);
    if (!anchor && !readingAnchor) recall();
    await recompute();
  }

  return {
    ready: connect(),
    readRange: pages.readRange,
    readSelection: pages.readSelection,
    readEarlier: earlier.readRange,
    keepRange: pages.keep,
    keepEarlier: earlier.keep,
    dispose() {
      disposed = true;
      pages.dispose();
      earlier.dispose();
      waiter.cancel();
      for (const off of offs.splice(0)) off();
    },
  };
}
