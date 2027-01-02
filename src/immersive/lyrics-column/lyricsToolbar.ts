import { LYRICS_SCALE_RANGE } from '../../lyrics/lyricsDisplay.ts';
import type { LyricsContent } from '../../lyrics/lyricsText.ts';

/** 字号滑块的范围与步长，百分比 */
export interface ScaleRange {
  readonly min: number;
  readonly max: number;
  readonly step: number;
}

/** 按步长增减百分比，结果限制在 `range` 内，缺省是滚动歌词的缩放范围 */
export function stepScale(
  percent: number,
  steps: number,
  { min, max, step }: ScaleRange = LYRICS_SCALE_RANGE,
): number {
  return Math.min(max, Math.max(min, percent + steps * step));
}

/**
 * 工具条各控件是否可用，按当前歌词的形态及是否有译文、音译计算。
 * 不可用的控件禁用但保留占位，布局保持稳定
 */
export interface ToolbarSubjects {
  readonly font: boolean;
  readonly align: boolean;
  readonly timing: boolean;
  readonly translation: boolean;
  readonly romanization: boolean;
}

export function toolbarSubjectsOf(content: LyricsContent | null): ToolbarSubjects {
  if (!content)
    return { font: false, align: false, timing: false, translation: false, romanization: false };
  if (content.kind === 'plain')
    return { font: true, align: true, timing: false, translation: false, romanization: false };
  const lines = content.lines;
  return {
    font: true,
    align: true,
    timing: true,
    translation: lines.some((line) => line.translatedLyric.trim() !== ''),
    romanization: lines.some((line) => line.romanLyric.trim() !== ''),
  };
}
