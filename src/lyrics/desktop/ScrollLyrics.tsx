import { useEffect, useRef } from 'react';
import type { LyricsClockFace } from '../lyricsDriver.ts';
import { startScrollStage, type ScrollSettings, type ScrollStage } from './scrollStage.ts';
import styles from './ScrollLyrics.module.css';

export interface ScrollLyricsProps extends ScrollSettings {
  readonly clock: LyricsClockFace;
  /** 看得见时为真；看不见时停掉动画与计时 */
  readonly active: boolean;
  /** 点一行时以它的开始时刻（歌词时间，秒）调用。缺省时不能点击，也不能滚动 */
  readonly onSeek?: ((seconds: number) => void) | undefined;
}

/** 逐行滚动的歌词，铺满最近的定位祖先。滚轮翻看，停手后回到当前行 */
export function ScrollLyrics({
  clock,
  active,
  onSeek,
  cues,
  fontSize,
  motion,
  reduced,
  offset,
  advance,
  overscan,
}: ScrollLyricsProps) {
  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<ScrollStage | null>(null);
  const seek = useRef(onSeek);
  useEffect(() => {
    seek.current = onSeek;
  }, [onSeek]);
  useEffect(() => {
    if (!host.current) return;
    const started = startScrollStage(host.current, clock, (seconds) => seek.current?.(seconds));
    stage.current = started;
    return () => {
      stage.current = null;
      started.dispose();
    };
  }, [clock]);
  useEffect(() => {
    stage.current?.update({ cues, fontSize, motion, reduced, offset, advance, overscan });
  }, [clock, cues, fontSize, motion, reduced, offset, advance, overscan]);
  useEffect(() => stage.current?.setActive(active), [clock, active]);
  return (
    <div
      ref={host}
      className={styles.stage}
      aria-hidden
      data-scroll-stage
      data-interactive={onSeek ? '' : undefined}
      onWheel={(event) => onSeek && stage.current?.wheel(event.deltaY)}
    />
  );
}
