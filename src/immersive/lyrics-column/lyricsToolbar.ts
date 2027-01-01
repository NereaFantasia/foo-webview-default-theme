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

/** 时间校正值的上下限（秒），与存储允许的范围一致 */
const OFFSET_LIMIT = 600;

/** 步进调整时间校正值。结果四舍五入到 0.1 秒以免浮点误差累积，并限制在 `OFFSET_LIMIT` 内 */
export function stepOffset(offset: number, delta: number): number {
  const next = Math.round((offset + delta) * 10) / 10;
  return Math.min(OFFSET_LIMIT, Math.max(-OFFSET_LIMIT, next));
}

/** 时间校正值的显示文字：非零值带正负号，单位为秒，最多两位小数 */
export function formatOffset(offset: number): string {
  const sign = offset > 0 ? '+' : offset < 0 ? '−' : '';
  return `${sign}${Number(Math.abs(offset).toFixed(2))} s`;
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
