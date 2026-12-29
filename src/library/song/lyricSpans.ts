import type { LyricLine } from '@applemusic-like-lyrics/core';

/** 相邻两句的间隔短于它时并为一段，秒 */
const JOIN_GAP = 4;
/** 逐行歌词的一句默认持续到下一句开始；后面是间奏时，时长以它为上限，秒 */
const LONGEST_LINE = 10;

export interface LyricSpan {
  /** 秒 */
  readonly start: number;
  readonly end: number;
}

/** 有歌词的时段：相隔很近的几句并成一段。`duration` 是曲目时长，秒 */
export function lyricSpans(lines: readonly LyricLine[], duration: number): readonly LyricSpan[] {
  if (!(duration > 0)) return [];
  const spans: { start: number; end: number }[] = [];
  for (const line of lines) {
    if (!line.words.some(({ word }) => word.trim())) continue;
    const start = line.startTime / 1000;
    const end = Math.min(duration, line.endTime / 1000, start + LONGEST_LINE);
    if (!(end > start)) continue;
    const last = spans.at(-1);
    if (last && start - last.end < JOIN_GAP) last.end = Math.max(last.end, end);
    else spans.push({ start, end });
  }
  return spans;
}
