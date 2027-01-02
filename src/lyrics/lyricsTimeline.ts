import type { LyricLine, LyricWord } from '@applemusic-like-lyrics/core';
import type { LyricsDisplay } from './lyricsDisplay.ts';

export interface LyricsCue {
  readonly id: string;
  readonly start: number;
  readonly text: string;
  readonly sub: string;
}

interface TimedLine extends LyricsCue {
  readonly end: number;
  readonly background: boolean;
}

/** 一个词显示出来的文字：按设置屏蔽不雅词 */
export function lyricWordText(
  word: LyricWord,
  display: Pick<LyricsDisplay, 'maskMode' | 'maskChar'>,
): string {
  if (!word.obscene || !display.maskMode) return word.word;
  const letters = Array.from(word.word);
  const ink = letters.flatMap((letter, index) => (/\S/u.test(letter) ? [index] : []));
  const partial = display.maskMode === 'partial-mask' && ink.length > 2;
  return letters
    .map((letter, index) =>
      /\s/u.test(letter) || (partial && (index === ink[0] || index === ink.at(-1)))
        ? letter
        : display.maskChar,
    )
    .join('');
}

/** 从唱完到下一句开始至少这么久才算间奏，毫秒，与 `focusCues.ts` 的 `INTERLUDE` 同值 */
const INTERLUDE_MS = 7000;

/**
 * 按歌词时间轴查询，毫秒；endTime也须先扣除播放校正。前奏、间奏与末句之后答 null，
 * 比间奏短的空隙仍答上一句，不提前显示下一句
 */
export function createLyricsTimeline(
  source: readonly LyricLine[],
  display: LyricsDisplay,
  endTime: number,
) {
  const sorted = source
    .map((line, index) => ({ line, index }))
    .sort((a, b) => a.line.startTime - b.line.startTime);
  // 行尾在去掉空行之前定：空行标着上一句唱完的时刻
  const all: TimedLine[] = sorted.map(({ line, index }, at) => {
    const next = sorted.slice(at + 1).find((item) => item.line.startTime > line.startTime);
    const raw = line.words.map((word) => lyricWordText(word, display)).join('');
    return {
      id: String(index),
      start: line.startTime,
      end: line.endTime > line.startTime ? line.endTime : (next?.line.startTime ?? endTime),
      background: line.isBG,
      text: (display.optimize.normalizeSpaces ? raw.replace(/[ \t]+/g, ' ') : raw).trim(),
      sub:
        (display.showTranslation && line.translatedLyric.trim()) ||
        (display.showRomanization && line.romanLyric.trim()) ||
        '',
    };
  });
  const rows = all.filter((row) => row.text);
  let end = -Infinity;
  const ends = rows.map((row) => (end = Math.max(end, row.end)));
  const at = (time: number): LyricsCue | null => {
    let low = 0;
    let high = rows.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if ((rows[middle]?.start ?? Infinity) <= time) low = middle + 1;
      else high = middle;
    }
    const active: TimedLine[] = [];
    for (let index = low - 1; index >= 0 && (ends[index] ?? -Infinity) > time; index--) {
      const row = rows[index];
      if (row && time < row.end) active.push(row);
    }
    const main = active.filter((row) => !row.background);
    const pool = main.length ? main : active;
    const first = pool[0];
    if (!first) {
      const sung = ends[low - 1];
      const next = rows[low];
      return sung !== undefined && next && next.start - sung < INTERLUDE_MS ? at(sung - 1) : null;
    }
    const group = pool.filter((row) => row.start === first.start).reverse();
    return {
      id: group.map((row) => row.id).join(':'),
      start: first.start,
      text: group.map((row) => row.text).join(' / '),
      sub: group
        .map((row) => row.sub)
        .filter(Boolean)
        .join(' / '),
    };
  };
  return { hasSub: rows.some((row) => row.sub !== ''), at };
}
