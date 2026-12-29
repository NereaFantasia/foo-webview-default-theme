import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { settle } from '../host/hostCall.ts';
import { queuePath } from '../host/queueCommands.ts';
import { serviceKey } from '../kit/serviceKey.ts';
import { briefNoticeAtom } from '../kit/briefNotice.ts';
import type { Store } from '../kit/store.ts';
import type { MusicQuality } from '../server/musicObjects.ts';
import type { AudioMix } from '../server/musicMix.ts';
import { exclusive, LIBRARY_VIEW_PLAYLIST } from './libraryView.ts';
import { onlineAddress, readMixAddress, readOnlineAddress } from '../server/onlineAddress.ts';
import { startOnlinePrefetch } from './onlinePrefetch.ts';
import type { PlaybackService } from './playbackContract.ts';
import { passingHeadAtom } from './queue/queueState.ts';

export interface OnlinePlaybackFace {
  on: typeof fb.on;
  queue: Pick<typeof fb.queue, 'get' | 'remove' | 'insertNext' | 'playNow'>;
  playlist: Pick<typeof fb.playlist, 'getAll' | 'getTracks' | 'removeTracks' | 'insertTracks'>;
  player: Pick<
    typeof fb.player,
    'getState' | 'getCurrentTrack' | 'getCurrentTrackIndex' | 'getPosition' | 'seek' | 'pause'
  >;
}

/** 等 fb2k 切换到新地址、再等它能 seek 的时限，毫秒。后端没在监听时，fb2k 约 10 秒才放弃一项 */
const ARRIVAL_MS = 15000;
/** 专用列表正忙时，隔多久再试一次改写，毫秒 */
const BUSY_RETRY_MS = 1000;

/** 把旧端口的在线地址换成 `port` 上的。不是旧端口的在线地址时返回 null */
function refreshed(path: string | undefined, port: number): string | null {
  const address = path === undefined ? null : readOnlineAddress(path);
  return address && address.port !== port
    ? onlineAddress(
        port,
        address.ref,
        address.quality,
        address.extension,
        address.mix,
        address.loudness,
      )
    : null;
}

/** 从后往前找最后一段连续的旧端口在线条目，返回起点与换成新端口的地址。第 `keep` 条不算 */
function lastStaleRun(paths: readonly string[], port: number, keep: number | null = null) {
  const fresh: string[] = [];
  let end = paths.length - 1;
  const stale = (index: number) => (index === keep ? null : refreshed(paths[index], port));
  while (end >= 0 && !stale(end)) end -= 1;
  let start = end;
  for (let next = stale(start); next !== null; next = stale(start)) {
    fresh.unshift(next);
    start -= 1;
  }
  return fresh.length ? { start: start + 1, fresh } : null;
}

/** 正在换音质的那一首（换之前的地址）与要换成的档位。没在换时为 null */
export interface QualitySwitch {
  readonly from: string;
  readonly quality: MusicQuality;
  readonly mix?: AudioMix;
}

const switchingAtom = atom<QualitySwitch | null>(null);
export const qualitySwitchAtom: Atom<QualitySwitch | null> = atom((get) => get(switchingAtom));

const range = (start: number, length: number) =>
  Array.from({ length }, (_, offset) => start + offset);

export interface OnlinePlaybackService {
  /**
   * 把正在播放的在线曲目换成 `quality`，从当前位置接着播：在 fb2k 看来是换一条路径，插到队首立即播放，再跳回原位置。
   * 专用列表里那一行不改，之后点「上一首」仍按原来的档位播放。当前不是在线曲目、后端没连上，或 fb2k 没有换过去时返回 false。
   * 换的途中 `qualitySwitchAtom` 记录着这一次
   */
  switchQuality(quality: MusicQuality, from?: string, mix?: AudioMix): Promise<boolean>;
  /** 第一次拿到端口，并把队列与专用列表里的在线地址改到这个端口之后兑现；一直没拿到端口时不兑现 */
  readonly addressed: Promise<void>;
  dispose(): void;
}

/**
 * 后端换了端口时，把队列、专用列表与正在播放的在线曲目改到新端口。fb2k 只认路径，`queue.setContents` 不收路径，
 * 专用列表也没有替换接口，所以按连续的旧条目分段，从后往前先在原位插入新地址，再删除旧条目，本地条目不动。
 * 改写不是原子的：途中 fb2k 可能换曲、队首出队，因此每段动手前重新读取，换过曲就重来。中途放弃时，
 * 同一首最多新旧各留一条，不会丢条目。专用列表的写入带内容版本，列表在读与写之间被改过时这一轮作罢
 * `queue.insertNext` 按曲目去重，同一首在队列里出现两次时，改写后只剩一条。专用列表每段改写都会存一个撤销点
 *
 * 正在播放的在线曲目会在 fb2k 的预读缓冲用完后中断，所以先用新地址从当前位置接着播。只在播放中这样做：
 * 暂停时接着播会解除暂停。暂停后继续播放时，缓冲之外的部分读不到，由 fb2k 按失败跳过
 *
 * fb2k 的续播游标所在的那一行不改：删掉它，下一首会从列表开头播放（实测如此）。
 * 游标由 `getCurrentTrackIndex` 读取。正在播放按路径入队的条目时，它返回没有位置，但 fb2k 仍记着原来那一行，这时整张列表先不改。
 * 没改完的行等换曲后再读一次游标，接着改。游标移到别处后，改它原来那一行不影响续播（实测）
 *
 * 页面载入后第一次拿到端口时也检查一遍：fb2k 重启时恢复的队列与列表里，可能还是上次的端口
 *
 * 在线曲目播放时由 `startOnlinePrefetch` 预取下一首，随本服务启动，一起释放
 */
export function startOnlinePlayback(
  store: Store,
  port: Atom<number | null>,
  playback: Pick<PlaybackService, 'holdPosition'>,
  host: OnlinePlaybackFace = fb,
): OnlinePlaybackService {
  store.set(switchingAtom, null);
  const prefetch = startOnlinePrefetch(store);
  let disposed = false;
  let run = 0;
  let shifted = 0;
  let switching = false;
  let lastPath = '';
  const waits = new Set<() => void>();
  let retry: ReturnType<typeof setTimeout> | undefined;
  let settleAddresses = () => {};
  const addressed = new Promise<void>((resolve) => (settleAddresses = resolve));
  // 专用列表还有旧端口的行没改：游标在那一行，或读不到游标。换曲后用这一轮的条件接着改
  let pending: { readonly target: number; readonly current: () => boolean } | null = null;
  const offs = [
    host.on('playback:stopped', ({ reason }) => {
      if (reason === 'starting_another') return;
      shifted += 1;
      lastPath = '';
      for (const cancel of waits) cancel();
    }),
    host.on('playback:trackChanged', (track) => {
      lastPath = track.path;
      shifted += 1;
      if (pending?.current()) void listPass(pending.target, pending.current);
    }),
  ];

  /**
   * 换到 `path` 并恢复原播放状态。定位失败或等待超时也要报告，不能把从头播放算作恢复成功。
   * 整个过程播放栏的进度停在 `position`，不跟随宿主的换曲与归零
   */
  async function replaceCurrent(
    path: string,
    position: number,
    current: () => boolean,
    paused = false,
  ) {
    const before = shifted;
    // 只允许本次请求触发的一次换曲。用户停止或另选歌曲后，不能再改动播放器
    const active = () =>
      current() && (shifted === before || (shifted === before + 1 && lastPath === path));
    const release = playback.holdPosition(position);
    let resumed = false;
    store.set(passingHeadAtom, path);
    try {
      const arrival = await arrive(path, active, paused);
      if (arrival === 'failed' || !active()) return false;
      if (position < 1) return true;
      if (arrival !== 'seekable') return false;
      const sought = await settle(() => host.player.seek(position));
      resumed = active() && sought?.success === true;
      return resumed;
    } finally {
      store.set(passingHeadAtom, null);
      release(resumed);
    }
  }

  /** 等 fb2k 换到 `path`。没换过去返回 failed，换过去了但等不到能 seek 返回 switched，能 seek 时返回 seekable */
  async function arrive(
    path: string,
    current: () => boolean,
    paused: boolean,
  ): Promise<'failed' | 'switched' | 'seekable'> {
    const before = shifted;
    // insertNext 会把已有条目挪到队首。直接播放它原来的位置，切换被拒时队列顺序不变
    const queue = await settle(() => host.queue.get());
    if (!queue?.success || !current() || shifted !== before) return 'failed';
    let index = queue.items.findIndex((item) => item.path === path && item.subsong === 0);
    let version = queue.contentVersion;
    let added = false;
    if (index < 0) {
      const inserted = await settle(() => host.queue.insertNext([path], 0, version));
      if (!inserted?.success || inserted.insertedCount + inserted.movedCount < 1) return 'failed';
      index = 0;
      version = inserted.contentVersion;
      added = inserted.insertedCount === 1 && inserted.movedCount === 0;
    }

    // 只撤销自己新增且队列版本未变的队首，不能删掉用户原有的条目
    const undoInsert = async () => {
      if (added) await settle(() => host.queue.remove([0], version));
    };
    if (!current() || shifted !== before) {
      await undoInsert();
      return 'failed';
    }
    let switched = false;
    let pause: Promise<boolean> | undefined;
    let finish: (result: boolean) => void = () => {};
    const done = new Promise<boolean>((resolve) => (finish = resolve));
    const stops = [
      host.on('playback:trackChanged', (track) => {
        switched = track.path === path && current();
        if (!switched) finish(false);
        else if (paused && !pause) {
          // 音轨打开时未必已经可以定位。先暂停，避免等待期间从头播放
          pause = settle(() => host.player.pause()).then((answer) => {
            if (!answer?.success) finish(false);
            return answer?.success === true;
          });
        }
      }),
      host.on('playback:stateChanged', (state) => {
        if (switched && state.canSeek) finish(true);
      }),
    ];
    const cancel = () => finish(false);
    waits.add(cancel);
    const timer = setTimeout(cancel, ARRIVAL_MS);
    try {
      const played = await settle(() => host.queue.playNow(index, version));
      if (played?.success !== true) {
        await undoInsert();
        return 'failed';
      }
      if (!current()) return 'failed';
      const seekable = await done;
      if (!switched || !current() || (pause && !(await pause))) return 'failed';
      return seekable ? 'seekable' : 'switched';
    } finally {
      clearTimeout(timer);
      waits.delete(cancel);
      for (const stop of stops) stop();
    }
  }

  /** `path` 是正在播放的旧端口地址 */
  async function resumeCurrent(path: string, target: number, current: () => boolean) {
    const before = shifted;
    const state = await settle(() => host.player.getState());
    if (!current() || shifted !== before || !state?.success || state.state !== 'playing') return;
    const address = readOnlineAddress(path);
    const fresh =
      address &&
      onlineAddress(
        target,
        address.ref,
        address.quality,
        address.extension,
        address.mix,
        address.loudness,
      );
    const where = await settle(() => host.player.getPosition());
    if (!fresh || !current() || before !== shifted || !where?.success || where.path !== path)
      return;
    await replaceCurrent(fresh, where.position, current);
  }

  async function rewriteQueue(target: number, current: () => boolean): Promise<void> {
    let rounds = Number.POSITIVE_INFINITY;
    for (let round = 0; round < rounds; round += 1) {
      const seen = shifted;
      const answer = await settle(() => host.queue.get());
      if (!current() || answer?.success !== true) return;
      rounds = Math.min(rounds, answer.items.length + 1);
      const paths = answer.items.map((item) => item.path);
      const segment = lastStaleRun(paths, target);
      if (!segment) return;
      // 读完之后换过曲，队首已出队，位置不再可信：重新读取
      if (seen !== shifted) continue;
      const inserted = await settle(() =>
        host.queue.insertNext(segment.fresh.map(queuePath), segment.start),
      );
      if (inserted?.success !== true) return;
      const stale = paths.slice(segment.start, segment.start + segment.fresh.length);
      // 新地址已经入队，旧条目不论 current() 都要删，否则同一首在队列里新旧各一条
      if (!(await dropFromQueue(stale)) || !current()) return;
    }
  }

  /**
   * 重读队列，删掉最后一段与 `stale` 逐条相同的条目。`insertNext` 会挪动已入队的同一首，
   * 删除位置不能按插入位置推算
   */
  async function dropFromQueue(stale: readonly string[]): Promise<boolean> {
    const answer = await settle(() => host.queue.get());
    if (answer?.success !== true) return false;
    const paths = answer.items.map((item) => item.path);
    let start = paths.length - stale.length;
    while (start >= 0 && !stale.every((path, offset) => paths[start + offset] === path)) start -= 1;
    if (start < 0) return false;
    const removed = await settle(() =>
      host.queue.remove(range(start, stale.length), answer.contentVersion),
    );
    return removed?.success === true;
  }

  /** 改完返回 true。还有因为游标留着没改的行，或读不到状态时返回 false，换曲后再来 */
  async function rewriteLibraryView(target: number, current: () => boolean): Promise<boolean> {
    const all = await settle(() => host.playlist.getAll());
    if (!current() || all?.success !== true) return false;
    const list = all.playlists.find((playlist) => playlist.name === LIBRARY_VIEW_PLAYLIST);
    if (!list) return true;
    const state = await settle(() => host.player.getState());
    const where = await settle(() => host.player.getCurrentTrackIndex());
    if (!current() || state?.success !== true || where?.success !== true) return false;
    let held: number | null = null;
    if (state.state !== 'stopped') {
      if (!where.found) return false;
      if (where.playlistGuid === list.guid) held = where.index;
    }
    // getTracks 默认只给 100 行：按列表现有的行数请求，列表变长后下一轮按新的行数请求
    let size = list.trackCount;
    for (let round = 0; round <= size; round += 1) {
      const page = await settle(() =>
        host.playlist.getTracks(list.guid, 0, Math.max(size, 1), undefined, ['path']),
      );
      if (!current() || page?.success !== true || page.contentVersion === undefined) return false;
      size = Math.max(size, page.total);
      const paths = page.tracks.map((track) => track.path ?? '');
      const segment = lastStaleRun(paths, target, held);
      if (!segment) return held === null || refreshed(paths[held], target) === null;
      const { start, fresh } = segment;
      const inserted = await settle(() =>
        host.playlist.insertTracks(list.guid, start, fresh, page.contentVersion),
      );
      if (inserted?.success !== true || inserted.addedCount !== fresh.length) return false;
      // 新地址已经插入，旧行不论 current() 都要删，否则同一首在列表里新旧各一行
      const removed = await settle(() =>
        host.playlist.removeTracks(
          list.guid,
          range(start + fresh.length, fresh.length),
          inserted.contentVersion,
        ),
      );
      if (!current() || removed?.success !== true) return false;
    }
    return false;
  }

  /** 专用列表上的操作与起播共用一把锁。正忙时稍后再试 */
  async function listPass(target: number, current: () => boolean): Promise<void> {
    const result = await exclusive(store, () => rewriteLibraryView(target, current));
    if (!current()) return;
    if (result === 'busy') {
      clearTimeout(retry);
      retry = setTimeout(() => void listPass(target, current), BUSY_RETRY_MS);
      return;
    }
    pending = result ? null : { target, current };
  }

  async function sync(target: number): Promise<void> {
    const mine = ++run;
    clearTimeout(retry);
    const current = () => !disposed && mine === run && store.get(port) === target;
    pending = null;
    const before = shifted;
    const answer = await settle(() => host.player.getCurrentTrack());
    if (!current()) return;
    const playing = answer?.success === true && answer.found ? (answer.track?.path ?? null) : null;
    if (before === shifted && playing !== null && refreshed(playing, target) !== null)
      await resumeCurrent(playing, target, current);
    await rewriteQueue(target, current);
    await listPass(target, current);
    if (current()) settleAddresses();
  }

  const follow = () => {
    const value = store.get(port);
    for (const cancel of waits) cancel();
    if (value !== null && !disposed) void sync(value);
  };
  offs.push(store.sub(port, follow));
  follow();

  return {
    addressed,
    async switchQuality(quality, from, mix) {
      const target = store.get(port);
      if (target === null || disposed || switching) return false;
      const mine = run;
      const before = shifted;
      const valid = () => !disposed && mine === run && store.get(port) === target;
      switching = true;
      let mark: QualitySwitch | null = null;
      try {
        const answer = await settle(() => host.player.getCurrentTrack());
        if (!valid() || shifted !== before || !answer?.success || !answer.found || !answer.track)
          return false;
        const { path } = answer.track;
        if (from !== undefined && from !== path) return false;
        const address = mix ? readMixAddress(path) : readOnlineAddress(path);
        if (!address) return false;
        const fresh = onlineAddress(
          target,
          address.ref,
          quality,
          address.extension,
          mix,
          address.loudness,
        );
        if (!fresh || fresh === path) return false;
        mark = { from: path, quality, ...(mix && { mix }) };
        store.set(switchingAtom, mark);
        const [where, state] = await Promise.all([
          settle(() => host.player.getPosition()),
          settle(() => host.player.getState()),
        ]);
        if (
          !valid() ||
          shifted !== before ||
          !where?.success ||
          where.path !== path ||
          !state?.success ||
          state.state === 'stopped'
        )
          return false;
        const restored = await replaceCurrent(
          fresh,
          where.position,
          valid,
          state.state === 'paused',
        );
        if (!restored && valid()) {
          if (shifted === before) store.set(briefNoticeAtom, { text: 'online.mix.switchFailed' });
          else if (shifted === before + 1 && lastPath === fresh)
            store.set(briefNoticeAtom, { text: 'online.mix.restoreFailed' });
        }
        return restored;
      } finally {
        switching = false;
        if (mark && store.get(switchingAtom) === mark) store.set(switchingAtom, null);
      }
    },
    dispose() {
      disposed = true;
      for (const cancel of waits) cancel();
      store.set(switchingAtom, null);
      prefetch.dispose();
      clearTimeout(retry);
      for (const off of offs.splice(0)) off();
    },
  };
}

export const onlinePlaybackKey = serviceKey<OnlinePlaybackService>('onlinePlayback');
