import { atom, type Atom } from 'jotai/vanilla';
import { serviceKey } from '../kit/serviceKey.ts';
import type { Store } from '../kit/store.ts';
import { reducedMotionAtom } from '../motion/reducedMotion.ts';
import {
  onlineListKey,
  type OnlineList,
  type OnlineListsService,
} from '../playback/onlineLists.ts';
import { onlineInfoOf, onlineTracksAtom } from '../playback/onlineTracks.ts';
import { currentTrackAtom } from '../playback/playback.ts';
import { trackKeyOf } from '../playback/playbackContract.ts';
import type { MusicMotion, MusicRef } from '../server/musicObjects.ts';
import { ANIMATED_COVER_PREF } from './animatedCover.ts';
import { resolveAppleMotionVideo, type MotionVideoResult } from './appleMotionVideo.ts';

/**
 * 选档用的画面宽度。详情页头、信息页与沉浸视图里不铺满窗口的封面取 `page`，几处共用一份缓存；
 * `tile` 是图块，另取小的一档；`full` 是铺满窗口高的封面
 */
export type MotionSize = 'page' | 'tile' | 'full';
/** 设备像素 */
const PAGE_WIDTH = 900;
/** 设备像素，取到 1080 那一档 */
const FULL_WIDTH = 1350;
/** CSS 像素，取图时乘设备像素比 */
const TILE_WIDTH = 320;
/** 记住的地址数，放得下首页一屏的图块。拼出来的短片占内存，超出时丢掉最久没用的 */
const KEEP = 48;
/** 换曲后等这么久再取专辑，毫秒：连续切歌时中间几首不发请求 */
const SETTLE_MS = 600;

/** 动态封面此刻能不能播放：开关开着，也没有要求减弱动效 */
export const motionCoverOnAtom: Atom<boolean> = atom(
  (get) => get(ANIMATED_COVER_PREF.atom) && !get(reducedMotionAtom),
);

const playingAtom = atom<string | null>(null);
/** 正在播放的在线曲目所属专辑的动态封面，能直接交给 `<video>`；没有或还没取到时为 null */
export const playingMotionAtom: Atom<string | null> = atom((get) => get(playingAtom));

const clipAtom = atom<MusicMotion | null>(null);
/** 同一段动态封面本身，要另取大小的界面拿它去解析 */
export const playingClipAtom: Atom<MusicMotion | null> = atom((get) => get(clipAtom));

const wantedAtom = atom(0);
/** 界面要播放当前曲目的动态封面时登记，卸载时调返回的函数撤销 */
export function wantPlayingMotion(store: Store): () => void {
  store.set(wantedAtom, (count) => count + 1);
  return () => store.set(wantedAtom, (count) => count - 1);
}

export interface MotionCoversService {
  /** 能直接交给 `<video>` 的地址，解析不出时答 null。同一段短片每种大小只解析一次；大小缺省为 `page` */
  videoOf(motion: MusicMotion, size?: MotionSize): Promise<string | null>;
  dispose(): void;
}

export const motionCoversKey = serviceKey<MotionCoversService>('motionCovers');

/** 把初始段与各分片依次拼成一个 mp4，交出 blob 地址 */
async function joinParts(parts: readonly string[], request: typeof fetch): Promise<string | null> {
  try {
    const files = await Promise.all(
      parts.map(async (url) => {
        const response = await request(url);
        if (!response.ok) throw new Error(`${response.status}`);
        return response.arrayBuffer();
      }),
    );
    return URL.createObjectURL(new Blob(files, { type: 'video/mp4' }));
  } catch {
    return null;
  }
}

export interface MotionCoversOptions {
  readonly lists: Pick<OnlineListsService, 'lists' | 'want'>;
  readonly request?: typeof fetch;
  readonly resolve?: (
    video: string,
    width: number,
    join: (parts: readonly string[]) => Promise<string | null>,
  ) => Promise<MotionVideoResult>;
}

/**
 * 在线专辑与歌单的动态封面：把来源包给的 HLS 地址解析成能播放的短片，并跟随当前曲目取所属专辑的那一段
 *
 * 当前曲目的只在界面登记了要播放（`wantPlayingMotion`）时才取
 */
export function startMotionCovers(store: Store, options: MotionCoversOptions): MotionCoversService {
  const { lists } = options;
  const request = options.request ?? ((...args) => fetch(...args));
  const resolve =
    options.resolve ??
    ((video, width, join) => resolveAppleMotionVideo(video, width, undefined, undefined, join));
  const known = new Map<string, Promise<MotionVideoResult>>();
  let disposed = false;
  let generation = 0;
  let followed = '';
  let stopWaiting = () => {};
  // 连续切歌的防抖从换曲时刻起算：界面挂上时这首已经放了一阵的，立即去取
  let current = '';
  let changedAt = 0;

  const forget = (found: Promise<MotionVideoResult>) =>
    void found.then((result) => {
      if (result.ok && result.url.startsWith('blob:')) URL.revokeObjectURL(result.url);
    });

  async function videoOf(
    { video }: MusicMotion,
    size: MotionSize = 'page',
  ): Promise<string | null> {
    const key = `${size}:${video}`;
    const kept = known.get(key);
    const last = await kept;
    if (disposed) return null;
    if (last?.ok) {
      // 重新放到末尾，丢弃时从最久没用的开始
      if (known.delete(key) && kept) known.set(key, kept);
      return last.url;
    }
    if (last && last.retryAt > Date.now()) return null;
    let found = known.get(key);
    if (!found || found === kept) {
      const widths = {
        page: PAGE_WIDTH,
        tile: TILE_WIDTH * (globalThis.devicePixelRatio || 1),
        full: FULL_WIDTH,
      };
      found = resolve(video, widths[size], (parts) => joinParts(parts, request));
      known.set(key, found);
      for (const [oldest, old] of [...known].slice(0, -KEEP)) {
        known.delete(oldest);
        forget(old);
      }
    }
    const result = await found;
    return result.ok && !disposed ? result.url : null;
  }

  function load(album: MusicRef, mine: number): void {
    const list: OnlineList = { kind: 'album', ref: album };
    const key = onlineListKey(list);
    let release: (() => void) | undefined;
    let unsubscribe: (() => void) | undefined;
    const stop = () => {
      clearTimeout(timer);
      unsubscribe?.();
      release?.();
    };
    const read = () => {
      const owner = store.get(lists.lists).get(key)?.owner;
      if (!owner || mine !== generation) return;
      stopWaiting();
      stopWaiting = () => {};
      if (!('motion' in owner) || !owner.motion) return;
      store.set(clipAtom, owner.motion);
      void videoOf(owner.motion).then((url) => {
        if (url && mine === generation) store.set(playingAtom, url);
      });
    };
    const timer = setTimeout(
      () => {
        unsubscribe = store.sub(lists.lists, read);
        release = lists.want(list);
        read();
      },
      Math.max(0, changedAt + SETTLE_MS - Date.now()),
    );
    stopWaiting = stop;
  }

  function follow(): void {
    const track = store.get(currentTrackAtom);
    const key = trackKeyOf(track);
    if (key !== current) {
      current = key;
      changedAt = Date.now();
    }
    const wanted = store.get(wantedAtom) > 0 && store.get(motionCoverOnAtom);
    const album =
      wanted && track ? onlineInfoOf(track.path, store.get(onlineTracksAtom))?.album?.ref : null;
    // 只有 Apple 给动态封面，别家不为此多取一次专辑
    const id = album?.platform === 'am' ? album.id : '';
    if (id === followed) return;
    followed = id;
    generation += 1;
    stopWaiting();
    stopWaiting = () => {};
    store.set(playingAtom, null);
    store.set(clipAtom, null);
    if (album && id) load(album, generation);
  }

  const stops = [currentTrackAtom, onlineTracksAtom, wantedAtom, motionCoverOnAtom].map((source) =>
    store.sub(source, follow),
  );
  follow();
  return {
    videoOf,
    dispose() {
      disposed = true;
      generation += 1;
      stops.forEach((stop) => stop());
      stopWaiting();
      store.set(playingAtom, null);
      store.set(clipAtom, null);
      known.forEach(forget);
      known.clear();
    },
  };
}
