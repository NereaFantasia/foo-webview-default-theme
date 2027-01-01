import type { LyricLine } from '@applemusic-like-lyrics/core';
import { lineText, type LyricsContent } from '../lyricsText.ts';

export const hasTranslation = (content: LyricsContent) =>
  content.kind === 'synced' && content.lines.some((line) => line.translatedLyric);

/** 中文歌词里汉字至少占这么多，假名与谚文至多占这么多 */
const CHINESE_HAN = 0.5;
const CHINESE_FOREIGN = 0.05;

/** 带时间轴的外文歌词没有译文。中文歌词与纯文本不需要，答 false */
export function lacksTranslation(content: LyricsContent): boolean {
  if (content.kind === 'plain' || hasTranslation(content)) return false;
  const text = content.lines.map(lineText).join('');
  const count = (pattern: RegExp) => text.match(pattern)?.length ?? 0;
  const letters = count(/\p{L}/gu);
  const foreign = count(/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu);
  return (
    letters > 0 &&
    (count(/\p{Script=Han}/gu) < letters * CHINESE_HAN || foreign > letters * CHINESE_FOREIGN)
  );
}

/** 两家同一行的开始时间最多相差这么多，毫秒 */
const SAME_LINE_MS = 1000;
/** 译文能配上的行低于这个比例时，两份多半不是同一个版本 */
const MATCHED_RATIO = 0.8;

const comparable = (line: LyricLine) =>
  lineText(line)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{S}\s]+/gu, '');

/** 把 `from` 的译文配到 `to` 里原文相同、时间相近的行上；配得上的太少时答 null */
export function borrowTranslation(to: LyricsContent, from: LyricsContent): LyricsContent | null {
  if (to.kind === 'plain' || from.kind === 'plain') return null;
  const lines = to.lines.map((line) => ({ ...line }));
  const texts = lines.map(comparable);
  let wanted = 0;
  let matched = 0;
  for (const line of from.lines) {
    const text = comparable(line);
    if (!line.translatedLyric || !text) continue;
    wanted += 1;
    const target = lines.find(
      (own, index) =>
        texts[index] === text &&
        !own.translatedLyric &&
        Math.abs(own.startTime - line.startTime) <= SAME_LINE_MS,
    );
    if (!target) continue;
    matched += 1;
    target.translatedLyric = line.translatedLyric;
  }
  return wanted > 0 && matched / wanted >= MATCHED_RATIO ? { kind: 'synced', lines } : null;
}
