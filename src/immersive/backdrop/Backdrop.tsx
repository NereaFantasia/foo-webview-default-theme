import { fb } from 'foo-webview-sdk/bridge';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { atom } from 'jotai/vanilla';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { immersiveCoverAtom, immersiveCoverKey } from '../../covers/immersiveCover.ts';
import { reducedMotionAtom } from '../../motion/reducedMotion.ts';
import { currentTrackAtom, playbackAtom } from '../../playback/playback.ts';
import { trackKeyOf } from '../../playback/playbackContract.ts';
import { trackSwapAtom } from '../../playback/now-playing/trackSwap.ts';
import { backgroundCoverAtom } from '../../theme/background/windowBackground.ts';
import { useLease } from '../lease/useLease.ts';
import type { BackdropRegion } from '../scene/backdropRegion.ts';
import { glitterGround, glitterPaints } from './glitter/glitterPalette.ts';
import type { BeatFeed } from '../scene/beatFeed.ts';
import styles from './Backdrop.module.css';
import {
  backdropCover,
  createBackdrop,
  type Backdrop as BackdropController,
} from './backdropAdapter.ts';
import { createLowFreqDrive } from './backdropAudio.ts';
import { resolveBackdrop } from './backdropChoice.ts';
import { resolveBackdropOptions } from './backdropOptions.ts';
import { backdropSource, heldCover } from './coverHold.ts';
import { BACKDROP_RENDERERS } from './backdropRegistry.ts';
import {
  backdropChoiceAtom,
  backdropOptionsAtom,
  backdropDegradedAtom,
  backdropUnavailableAtom,
  clearBackdropDegraded,
  markBackdropDegraded,
  markBackdropUnavailable,
} from './backdropState.ts';

const playingAtom = atom((get) => get(playbackAtom).state === 'playing');
const glitterStartedAtom = atom(false);
/** 实际运行的渲染器：选中的不可用时是回退后的那个，不画时为 `null` */
const rendererAtom = atom((get) => {
  const unavailable = get(backdropUnavailableAtom);
  return resolveBackdrop(
    get(backdropChoiceAtom),
    (id) => BACKDROP_RENDERERS[id].supported() && !unavailable.has(id),
  );
});
/** 按实际运行的渲染器解析的选项。因不支持而回退时，用户的选项保持不变，生效的是回退后渲染器的选项 */
const optionsAtom = atom((get) =>
  resolveBackdropOptions(get(rendererAtom), get(backdropOptionsAtom)),
);
/** 当前背景要不要拍点与鼓点；为假时使用方不必分析曲目 */
export const backdropBeatsAtom = atom((get) => get(optionsAtom).beats);
/** 亮片首次创建上下文和绘制时会与整窗过渡争用显卡。后续进场时可提前翻亮 */
export const backdropEagerAtom = atom(
  (get) => get(rendererAtom) === 'glitter' && get(glitterStartedAtom),
);
/** 当前背景要不要界面元素的位置；为假时使用方不必读取 */
export const backdropRegionsAtom = atom((get) => {
  const renderer = get(rendererAtom);
  return renderer === 'glitter' || renderer === 'titanium';
});

export interface BackdropProps {
  /** 沉浸页仍是当前记录且窗口可见。退场时为假，背景仍可见 */
  readonly active: boolean;
  /** 背景是否可见。为假时释放渲染器与 canvas */
  readonly visible: boolean;
  /** 用户设置的帧率上限，null 表示不设上限 */
  readonly fpsCap: number | null;
  /** 当前曲目的歌词是否就绪 */
  readonly hasLyric?: boolean;
  /** 当前曲目的拍与鼓点，没有时为 `null` */
  readonly beats?: BeatFeed | null;
  /** 压在背景上方的封面、文字与按键的位置 */
  readonly regions?: readonly BackdropRegion[];
}

/**
 * 沉浸视图的动态背景，切换预设场景时沿用同一个渲染器实例
 *
 * 封面来自沉浸封面服务（`immersiveCoverKey`）。渲染器出错或不可用时回退到其他候选渲染器，都不可用时显示纯色底
 */
export function Backdrop({ active, visible, fpsCap, hasLyric, beats, regions }: BackdropProps) {
  const store = useStore();
  const degraded = useAtomValueRawSync(backdropDegradedAtom);
  const reducedMotion = useAtomValueRawSync(reducedMotionAtom);
  useLease(immersiveCoverKey);
  const coverState = useAtomValueRawSync(immersiveCoverAtom);
  const playingCover = useAtomValueRawSync(backgroundCoverAtom);
  const trackKey = trackKeyOf(useAtomValueRawSync(currentTrackAtom));
  // 换曲后新地址尚未取得时沿用上一张封面，背景不先淡出到中性色再淡入。
  // 只在视图可见期间沿用，再次进入视图时不使用上一次留下的封面
  const lastCover = useRef<string | null>(null);
  const cover = backdropSource(
    coverState,
    playingCover,
    trackKey,
    heldCover(coverState, lastCover.current, backdropCover(coverState)),
  );
  useLayoutEffect(() => {
    lastCover.current = visible ? cover : null;
  }, [cover, visible]);
  const renderer = useAtomValueRawSync(rendererAtom);
  const options = useAtomValueRawSync(optionsAtom);
  const playing = useAtomValueRawSync(playingAtom);
  const swap = useAtomValueRawSync(trackSwapAtom);
  // 渲染器晚于视图出现，此前以封面主色的暗调铺底
  const base = useMemo(() => {
    if (!renderer) return null;
    const [r, g, b] = glitterGround(glitterPaints(playingCover.profile));
    return `color(srgb-linear ${r} ${g} ${b})`;
  }, [renderer, playingCover]);
  const host = useRef<HTMLDivElement>(null);
  const controller = useRef<BackdropController | null>(null);
  const entryStart = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    // 退场中前进会复用同一视图。只补本轮等待亮片挂载的时间，不计上一次入场和退场
    if (!active || renderer !== 'glitter') entryStart.current = undefined;
    else if (!visible) entryStart.current ??= performance.now();
  }, [active, renderer, visible]);

  useLayoutEffect(() => {
    const element = host.current;
    if (!element) return;
    const backdrop = createBackdrop(element, {
      create: (id) => {
        const first = id === 'glitter' && !store.get(glitterStartedAtom);
        const renderer = BACKDROP_RENDERERS[id].create(first ? entryStart.current : undefined);
        if (first) store.set(glitterStartedAtom, true);
        return renderer;
      },
      onUnavailable: (id) => markBackdropUnavailable(store, id),
      onDegrade: () => markBackdropDegraded(store),
      onRecover: () => clearBackdropDegraded(store),
      openLowFreq: (lowFreq) => createLowFreqDrive({ host: fb.audio, ...lowFreq }),
    });
    controller.current = backdrop;
    return () => {
      backdrop.dispose();
      controller.current = null;
    };
  }, [store]);

  // 进入视图或窗口重新可见时清除降级状态，上一段可见期内的帧率降级不延续到这一段
  useEffect(() => {
    if (visible) clearBackdropDegraded(store);
  }, [visible, store]);

  useEffect(() => {
    controller.current?.update({
      renderer,
      cover,
      hasLyric,
      reducedMotion,
      degraded,
      visible,
      fpsCap,
      options,
      playing,
      beats,
      regions,
      swap,
    });
  }, [
    renderer,
    cover,
    hasLyric,
    reducedMotion,
    degraded,
    visible,
    fpsCap,
    options,
    playing,
    beats,
    regions,
    swap,
  ]);

  return (
    <div
      ref={host}
      className={styles.backdrop}
      style={base ? { backgroundColor: base } : undefined}
      data-backdrop={renderer ?? 'off'}
      aria-hidden
    />
  );
}
