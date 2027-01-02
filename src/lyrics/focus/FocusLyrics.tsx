import { useEffect, useRef } from 'react';
import type { LyricsClockFace } from '../lyricsDriver.ts';
import { startFocusStage, type FocusSettings, type FocusStage } from './focusStage.ts';
import styles from './FocusLyrics.module.css';

export interface FocusLyricsProps extends FocusSettings {
  readonly clock: LyricsClockFace;
  /** 看得见时为真；看不见时停掉动画与计时 */
  readonly active: boolean;
}

/** 一次只显示当前一句的大号逐字歌词，铺满最近的定位祖先。对读屏软件隐藏，文字由使用方另给 */
export function FocusLyrics({
  clock,
  active,
  cues,
  motion,
  reduced,
  scale,
  overlay,
  advance,
  offset,
  fontFamily,
  fontWeight,
  unsung,
  translationSize,
  speed,
  interlude,
}: FocusLyricsProps) {
  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<FocusStage | null>(null);
  useEffect(() => {
    if (!host.current) return;
    const started = startFocusStage(host.current, clock);
    stage.current = started;
    return () => {
      stage.current = null;
      started.dispose();
    };
  }, [clock]);
  useEffect(() => {
    stage.current?.update({
      cues,
      motion,
      reduced,
      scale,
      overlay,
      advance,
      offset,
      fontFamily,
      fontWeight,
      unsung,
      translationSize,
      speed,
      interlude,
    });
  }, [
    clock,
    cues,
    motion,
    reduced,
    scale,
    overlay,
    advance,
    offset,
    fontFamily,
    fontWeight,
    unsung,
    translationSize,
    speed,
    interlude,
  ]);
  useEffect(() => stage.current?.setActive(active), [clock, active]);
  return <div ref={host} className={styles.stage} aria-hidden data-focus-stage />;
}
