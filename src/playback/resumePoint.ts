import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { log } from '../diagnostics/eventLog.ts';
import { settle } from '../host/hostCall.ts';
import { waitForHost, type HostReadyFace } from '../host/waitForHost.ts';
import { defineLocalPref, storedRecord } from '../kit/localPref.ts';
import type { Store } from '../kit/store.ts';
import { readOnlineAddress } from '../server/onlineAddress.ts';
import { exclusive } from './libraryView.ts';
import { trackKeyOf, type PlaybackState } from './playbackContract.ts';

export const RESUME_POINT_KEY = 'default-theme.playback.resume-point.v1';

/** 播放中进度每变这么多秒写一次 */
const STEP_S = 5;
/** 进度不到这么多秒时从头放 */
const MIN_POSITION_S = 1;
/** 等曲目打开、能跳转的时限，毫秒 */
const SEEK_WAIT_MS = 15_000;
/** 上次是在线曲目时等后端的时限，毫秒 */
const BACKEND_WAIT_MS = 15_000;
/** 整张列表里找曲目时一页的行数 */
const PAGE = 2000;

/** 上次播放到哪里：列表、行号、曲目键（`trackKeyOf`）与进度（秒） */
export interface ResumePoint {
  readonly guid: string;
  readonly row: number;
  readonly key: string;
  readonly position: number;
}

function parsePoint(raw: string): ResumePoint | undefined {
  const { guid, row, key, position } = storedRecord(raw);
  return typeof guid === 'string' &&
    typeof key === 'string' &&
    typeof row === 'number' &&
    Number.isInteger(row) &&
    row >= 0 &&
    typeof position === 'number' &&
    Number.isFinite(position)
    ? { guid, row, key, position }
    : undefined;
}

const pref = defineLocalPref<ResumePoint | null>({
  key: RESUME_POINT_KEY,
  fallback: null,
  parse: parsePoint,
  format: (point) => JSON.stringify(point),
});

/** 上次播放到的位置；没有记录时为 null */
export const resumePointAtom: Atom<ResumePoint | null> = pref.atom;

/** `waiting`：正在准备回到上次的曲目；`pressed`：准备期间用户按了播放、上一首或下一首 */
const phaseAtom = atom<'idle' | 'waiting' | 'pressed'>('idle');

/**
 * 正在准备回到上次的曲目时，记下用户按了播放，答 true；准备好后直接播放那一首。调用方不再请宿主播放或换曲：
 * 宿主这次启动后还没有播放过，会从活动列表起播。其余时候答 false
 */
export function playWhenResumed(store: Store): boolean {
  if (store.get(phaseAtom) === 'idle') return false;
  store.set(phaseAtom, 'pressed');
  return true;
}

/**
 * 记下的那一首此刻在第几行：先看记下的行，对不上时在整张列表里取离它最近的同一首。已不在列表里或读取失败时为 null
 */
export async function rowOfPoint(
  host: { readonly playlist: Pick<typeof fb.playlist, 'getTracks'> },
  point: Pick<ResumePoint, 'guid' | 'row' | 'key'>,
): Promise<{ row: number; online: boolean } | null> {
  const read = (start: number, count: number) =>
    settle(() => host.playlist.getTracks(point.guid, start, count, undefined, ['path', 'subsong']));
  const match = ({ path = '', subsong = 0 }: { path?: string; subsong?: number }) =>
    trackKeyOf({ path, subsong }) === point.key;
  const online = (path = '') => readOnlineAddress(path) !== null;
  const same = await read(point.row, 1);
  if (same?.success !== true) return null;
  const [there] = same.tracks;
  if (there && match(there)) return { row: point.row, online: online(there.path) };
  let best: { row: number; online: boolean } | null = null;
  for (let start = 0; start < same.total; start += PAGE) {
    const page = await read(start, PAGE);
    if (page?.success !== true) return null;
    for (const [at, track] of page.tracks.entries()) {
      const row = start + at;
      if (match(track) && Math.abs(row - point.row) < Math.abs((best?.row ?? Infinity) - point.row))
        best = { row, online: online(track.path) };
    }
  }
  return best;
}

/** 等宿主换到 `key` 这一首、能跳转后跳到 `position` 秒；等不到就从头放 */
export function seekWhenReady(
  store: Store,
  state: Atom<Pick<PlaybackState, 'track' | 'canSeek'>>,
  host: { readonly player: Pick<typeof fb.player, 'seek'> },
  key: string,
  position: number,
): void {
  if (position < MIN_POSITION_S) return;
  const ready = () => {
    const { track, canSeek } = store.get(state);
    return canSeek && trackKeyOf(track) === key;
  };
  const seek = () => void settle(() => host.player.seek(position));
  if (ready()) return seek();
  const timer = setTimeout(() => off(), SEEK_WAIT_MS);
  const off = store.sub(state, () => {
    if (!ready()) return;
    off();
    clearTimeout(timer);
    seek();
  });
}

export interface ResumePointFace extends HostReadyFace {
  on: typeof fb.on;
  readonly player: Pick<
    typeof fb.player,
    'getState' | 'getCurrentTrack' | 'getCurrentTrackIndex' | 'pause' | 'seek'
  >;
  readonly playlist: Pick<typeof fb.playlist, 'getPlaying' | 'getTracks' | 'playTrack'>;
  readonly queue: Pick<typeof fb.queue, 'getCount'>;
}

export interface ResumePointDeps {
  readonly state: Atom<Pick<PlaybackState, 'track' | 'state' | 'position' | 'canSeek'>>;
  /** 播放序列里的在线地址改到后端当前端口之后兑现；后端没起来时不兑现 */
  readonly addressed: Promise<void>;
}

export interface ResumePointService {
  /** 恢复完成，或确认不用恢复时兑现，不会拒绝 */
  readonly ready: Promise<void>;
  dispose(): void;
}

/**
 * 记下播放到哪里，foobar2000 重启后回到那一首并暂停在原进度，按播放接着放
 *
 * 换曲、暂停、停止时写，播放中进度每变 `STEP_S` 秒写一次；停止时进度记 0。不在列表里的曲目不记，重启后回到
 * 它之前的那一首。换音质是按路径插播同一首，曲目键不变，仍算原来那一行
 *
 * 只在宿主停着、并且这次启动之后还没有播放过时恢复：用户停下后重新载入页面，宿主仍报得出上次在播的列表。
 * foobar2000 自己恢复了播放时不动。上次是在线曲目时先等 `addressed`。恢复之前用户起播了别的、
 * 往插播队列里加了曲目，就不恢复
 */
export function startResumePoint(
  store: Store,
  deps: ResumePointDeps,
  host: ResumePointFace = fb,
): ResumePointService {
  const last = pref.load(store);
  store.set(phaseAtom, 'idle');
  let disposed = false;
  /** 在播的就是记下的那一行，进度要跟着写 */
  let listed = false;
  /** 这一页载入之后打开过曲目 */
  let opened = false;
  /** 恢复开始之后宿主起播过 */
  let started = false;
  let resuming = false;
  let state = store.get(deps.state).state;
  const waiter = waitForHost(host);
  const offs: (() => void)[] = [];

  function locate(key: string, guid?: string | null, row?: number | null): void {
    const known = store.get(pref.atom);
    if (guid == null || row == null) {
      listed = key !== '' && key === known?.key;
      return;
    }
    listed = true;
    // 重新载入页面时在播的还是那一首，进度接着用
    const position = !opened && known?.key === key ? known.position : 0;
    pref.set(store, { guid, row, key, position });
  }

  function follow(): void {
    const now = store.get(deps.state);
    const changed = now.state !== state;
    state = now.state;
    const known = store.get(pref.atom);
    if (!listed || !known || trackKeyOf(now.track) !== known.key) return;
    if (changed || Math.abs(now.position - known.position) >= STEP_S)
      pref.set(store, { ...known, position: now.position });
  }

  async function resume(point: ResumePoint): Promise<boolean> {
    const free = () => !disposed && !started;
    let at = await rowOfPoint(host, point);
    if (at?.online) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), BACKEND_WAIT_MS);
      });
      const arrived = await Promise.race([deps.addressed.then(() => true), late]);
      clearTimeout(timer);
      if (!arrived || !free()) return false;
      at = await rowOfPoint(host, point);
    }
    if (!at || !free()) return false;
    const { row } = at;
    const played = await exclusive(store, async () => {
      const [now, queued] = await Promise.all([
        settle(() => host.player.getState()),
        settle(() => host.queue.getCount()),
      ]);
      // 起播会清空插播队列
      if (now?.success !== true || now.state !== 'stopped') return false;
      if (queued?.success !== true || queued.count > 0 || !free()) return false;
      const playing = settle(() => host.playlist.playTrack(point.guid, row));
      // 紧跟着起播发出，宿主暂停时位置还是 0
      if (store.get(phaseAtom) !== 'pressed') void settle(() => host.player.pause());
      store.set(phaseAtom, 'idle');
      return (await playing)?.success === true;
    });
    if (played !== true || disposed) return false;
    seekWhenReady(store, deps.state, host, point.key, point.position);
    return true;
  }

  /** 宿主停着，并且这次启动之后还没有播放过 */
  async function fresh(): Promise<boolean> {
    const now = await settle(() => host.player.getState());
    if (now?.success !== true || now.state !== 'stopped') return false;
    const playing = await settle(() => host.playlist.getPlaying());
    return playing?.success === true && !playing.found;
  }

  async function restore(): Promise<void> {
    if (!last || opened || resuming || disposed) return;
    resuming = true;
    started = false;
    if ((await fresh()) && !started && !disposed) {
      store.set(phaseAtom, 'waiting');
      const resumed = await resume(last);
      store.set(phaseAtom, 'idle');
      if (resumed) log.info('media', 'resume.restored');
    }
    resuming = false;
  }

  async function connect(): Promise<void> {
    if (!(await waiter.done) || disposed) return;
    offs.push(
      host.on('playback:starting', () => {
        started = true;
      }),
      host.on('playback:trackChanged', (track) => {
        const key = trackKeyOf(track);
        started = true;
        opened = true;
        locate(key, track.playlistGuid, track.index);
      }),
      host.on('playback:stopped', ({ reason }) => {
        const known = store.get(pref.atom);
        if (listed && known && (reason === 'user' || reason === 'eof'))
          pref.set(store, { ...known, position: 0 });
        listed = false;
        // foobar2000 自己恢复的那一首打不开时，停下后才轮到这里
        void restore();
      }),
      store.sub(deps.state, follow),
    );
    await restore();
    if (opened || disposed) return;
    const [track, at] = await Promise.all([
      settle(() => host.player.getCurrentTrack()),
      settle(() => host.player.getCurrentTrackIndex()),
    ]);
    if (opened || disposed || track?.success !== true || !track.found || !track.track) return;
    if (at?.success === true) locate(trackKeyOf(track.track), at.playlistGuid, at.index);
  }

  return {
    ready: connect(),
    dispose() {
      disposed = true;
      waiter.cancel();
      for (const off of offs.splice(0)) off();
    },
  };
}
