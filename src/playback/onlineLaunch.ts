import { atom, type Atom } from 'jotai/vanilla';
import { SPIN_AFTER_MS } from '../kit/spinDelay.ts';
import type { Store } from '../kit/store.ts';
import { checkOnlineTrack } from '../server/holdTrack.ts';
import { isMvTrack, type MusicRef } from '../server/musicObjects.ts';
import type { MusicFailureCode, MusicStreamFailure } from '../server/musicProtocol.ts';
import { readOnlineAddress } from '../server/onlineAddress.ts';
import { onlineKey } from './onlineTracks.ts';
import { playbackAtom, playingOnlineKeyAtom } from './playback.ts';

/** 最近一次点播时打不开的在线曲目与原因，提示关掉后为 null */
export const onlineRefusedAtom = atom<Pick<MusicStreamFailure, 'ref' | 'code'> | null>(null);

const openingAtom = atom<string | null>(null);

/** 点播后等着打开的在线曲目（`onlineKey`），播放键据此转圈。换到这一首或放弃后为 null */
export const onlineOpeningAtom: Atom<string | null> = atom((get) => get(openingAtom));

/** 最近一次点「播放 MV」要放的那一支。视频页据此提前打开画面，不等宿主换曲 */
export const requestedMvAtom = atom<MusicRef | null>(null);

/** 仍在核对的一次点播 */
interface Launch {
  readonly path: string;
  readonly stop: AbortController;
  readonly done: Promise<boolean>;
}

const launchAtom = atom<Launch | null>(null);

/** 从第一首起播时，最多核对这么多首 */
export const LIST_TRIES = 5;
/** 宿主收下起播命令后，转圈最多再留这么久等它报出换曲，毫秒 */
const ARRIVAL_MS = 1500;

/** 只与这一首有关的失败，换一首可能就能播放。登录失效、限流与连接失败换曲也无用 */
const TRACK_FAILURES: ReadonlySet<MusicFailureCode> = new Set([
  'membership-required',
  'not-found',
  'track-missing',
  'unblock-missing',
  'unplayable',
  'audio-too-large',
  'no-compatible-audio',
  'unsupported',
]);

/** 另有起播时，放弃仍在核对的点播 */
export function supersedeLaunch(store: Store): void {
  store.get(launchAtom)?.stop.abort();
  store.set(launchAtom, null);
}

/** 起播前要核对的在线曲目。本地文件与正在播放的这一首不核对；MV 打开较慢，由后端边打开边输出，也不核对 */
function checkedRef(store: Store, path: string | undefined): MusicRef | null {
  const ref = path === undefined ? undefined : readOnlineAddress(path)?.ref;
  if (!ref || isMvTrack(ref)) return null;
  const { track, state } = store.get(playbackAtom);
  return track?.path === path && state !== 'stopped' ? null : ref;
}

/** 等宿主换到 `key` 这一首 */
function arrival(store: Store, key: string): Promise<void> {
  return new Promise((done) => {
    const arrived = () => store.get(playingOnlineKeyAtom) === key;
    const finish = () => {
      clearTimeout(timer);
      off();
      done();
    };
    const timer = setTimeout(finish, ARRIVAL_MS);
    const off = store.sub(playingOnlineKeyAtom, () => {
      if (arrived()) finish();
    });
    if (arrived()) finish();
  });
}

async function attempt(
  store: Store,
  paths: readonly string[],
  index: number,
  run: (index: number) => Promise<boolean>,
  signal: AbortSignal,
): Promise<boolean> {
  const last = index === 0 ? Math.min(paths.length, LIST_TRIES) - 1 : index;
  for (let at = index; ; at += 1) {
    const path = paths[at];
    const ref = checkedRef(store, path);
    if (path === undefined || !ref) {
      store.set(launchAtom, null);
      return run(at);
    }
    const key = onlineKey(ref);
    const timer = setTimeout(() => store.set(openingAtom, key), SPIN_AFTER_MS);
    try {
      const code = await checkOnlineTrack(path, signal);
      if (signal.aborted) return true;
      if (code === null) {
        store.set(launchAtom, null);
        const ok = await run(at);
        clearTimeout(timer);
        if (ok && store.get(openingAtom) === key) await arrival(store, key);
        return ok;
      }
      store.set(onlineRefusedAtom, { ref, code });
      if (at >= last || !TRACK_FAILURES.has(code)) {
        store.set(launchAtom, null);
        return true;
      }
    } finally {
      clearTimeout(timer);
      if (store.get(openingAtom) === key) store.set(openingAtom, null);
    }
  }
}

/**
 * 从 `paths` 的第 `index` 首起播前，先请后端打开它，打开后才执行 `run`，正在播放的曲目在此之前不受影响。
 * fb2k 打不开一首时会自己弹窗，宿主没有关闭弹窗的接口，因此不把打不开的地址交给它
 *
 * 从第一首起播按播放整张列表处理：这一首自身无法播放时依次核对后面几首，`run` 收到实际起播的位置。
 * 点的是列表中间的一首时不换。连点同一首时并入先前那次
 *
 * 打不开时原因写进 `onlineRefusedAtom`，核对期间另有起播时放弃这一次，两种情况都答 true，调用方不再另报失败
 */
export function launchOnline(
  store: Store,
  paths: readonly string[],
  index: number,
  run: (index: number) => Promise<boolean>,
): Promise<boolean> {
  const path = paths[index];
  const pending = store.get(launchAtom);
  if (pending && pending.path === path) return pending.done;
  supersedeLaunch(store);
  store.set(onlineRefusedAtom, null);
  if (path === undefined || !checkedRef(store, path)) return run(index);
  const stop = new AbortController();
  const done = attempt(store, paths, index, run, stop.signal);
  store.set(launchAtom, { path, stop, done });
  return done;
}
