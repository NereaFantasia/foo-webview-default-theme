import { atom, type Atom } from 'jotai/vanilla';
import { serviceKey } from '../kit/serviceKey.ts';
import type { Store } from '../kit/store.ts';
import { onlineRefOf } from './onlineTracks.ts';
import { currentTrackAtom, playbackAtom } from './playback.ts';
import { trackKeyOf } from './playbackContract.ts';
import type { PositionClockService } from './positionClock.ts';

/** 画面晚到比早到容易察觉，提前这么多秒通知，抵掉画一帧到上屏的延迟 */
const LEAD_SECONDS = 0.04;
/** 核对播放位置的最长间隔，毫秒 */
const CHECK_MS = 250;
/** 两次核对之间位置多走了这么多秒，算跳转，略过其间的拍点 */
const JUMP_SECONDS = 0.5;
/** 需要从头解码整首的曲目先等播放稳定，避免连续切歌时反复取数。单位为毫秒 */
const SETTLE_MS = 2500;

/** time 为曲目内的秒数。主光完整扩散，补光只按起音力度（0 到 1）提亮底边 */
export type LitBeat =
  | { readonly time: number; readonly kind: 'main' }
  | { readonly time: number; readonly kind: 'fill'; readonly strength: number };

/** 播到该亮起的拍点时通知使用方 */
export interface LitBeatsService {
  /** 返回注销函数。没有使用方时不分析 */
  watch(beat: (event: LitBeat) => void): () => void;
  dispose(): void;
}

export const litBeatsKey = serviceKey<LitBeatsService>('litBeats');

export interface LitBeatsDeps {
  /** 当前曲目按时刻递增的发光序列，没有时为 `null` */
  readonly times: Atom<readonly LitBeat[] | null>;
  /** 画面是否看得见、允许动 */
  readonly visible: Atom<boolean>;
  readonly clock: Pick<PositionClockService, 'position'>;
  /** 登记对整轨分析的需要：`wanted` 为真时分析当前曲目 */
  analyse(wanted: Atom<boolean>): { dispose(): void };
}

export function startLitBeats(store: Store, deps: LitBeatsDeps): LitBeatsService {
  const watchers = new Set<(event: LitBeat) => void>();
  const running = atom((get) => get(deps.visible) && get(playbackAtom).state === 'playing');
  const trackKey = atom((get) => {
    const track = get(currentTrackAtom);
    return track ? trackKeyOf(track) : '';
  });
  const settled = atom('');
  const immediate = atom(
    (get) => onlineRefOf(get(currentTrackAtom)?.path ?? '')?.platform === 'am',
  );
  const wanted = atom((get) => get(running) && (get(immediate) || get(settled) === get(trackKey)));
  let request: { dispose(): void } | null = null;
  let settling: ReturnType<typeof setTimeout> | undefined;
  let checking: ReturnType<typeof setTimeout> | undefined;
  let last = Infinity;

  function check(): void {
    const times = store.get(deps.times);
    if (!times) return;
    const now = deps.clock.position() + LEAD_SECONDS;
    let low = 0;
    let high = times.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (times[middle].time <= now) low = middle + 1;
      else high = middle;
    }
    const passed = times[low - 1];
    if (passed && passed.time > last && now - last < JUMP_SECONDS) {
      for (const beat of watchers) beat(passed);
    }
    last = now;
    const wait = ((times[low]?.time ?? Infinity) - now) * 1000;
    checking = setTimeout(check, Math.min(CHECK_MS, Math.max(1, wait)));
  }

  function sync(): void {
    clearTimeout(settling);
    clearTimeout(checking);
    if (!watchers.size || !store.get(running)) return;
    const key = store.get(trackKey);
    if (key && !store.get(immediate) && store.get(settled) !== key) {
      settling = setTimeout(() => store.set(settled, key), SETTLE_MS);
    }
    last = Infinity;
    check();
  }

  const stops = [running, trackKey].map((source) => store.sub(source, sync));
  // 补入新一段鼓点时沿用上次检查的位置，否则新时间线生效前的最后一拍会被跳过
  stops.push(
    store.sub(deps.times, () => {
      clearTimeout(checking);
      if (watchers.size && store.get(running)) check();
    }),
  );

  return {
    watch(beat) {
      watchers.add(beat);
      request ??= deps.analyse(wanted);
      sync();
      return () => {
        watchers.delete(beat);
        if (watchers.size) return;
        request?.dispose();
        request = null;
        sync();
      };
    },
    dispose() {
      for (const stop of stops) stop();
      watchers.clear();
      request?.dispose();
      request = null;
      sync();
    },
  };
}
