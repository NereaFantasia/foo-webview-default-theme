import type { LyricLine } from '@applemusic-like-lyrics/core';
import type { LyricsDisplay } from '../lyricsDisplay.ts';
import { lyricWordText } from '../lyricsTimeline.ts';

/** 一句歌词里的一个词，时间为播放位置，单位秒 */
export interface FocusWord {
  readonly text: string;
  readonly start: number;
  readonly end: number;
  /** 与前一个词的关系：`row` 另起一行，`space` 隔一个空格，`soft` 紧挨着、可以折行，`glued` 紧挨着、不可折行 */
  readonly gap: 'row' | 'space' | 'soft' | 'glued';
}

/** 一段文字与它逐字扫亮的词。没有逐字时间时 `words` 为空，整段直接点亮 */
export interface FocusText {
  readonly text: string;
  readonly words: readonly FocusWord[];
}

/** 一次只显示一句的歌词，时间单位秒 */
export interface FocusCue extends FocusText {
  /** 与主唱同时唱的和声，排在正文下面 */
  readonly backing: FocusText | null;
  /** 排在正文与和声下面的小字，依次是译文、音译 */
  readonly subs: readonly string[];
  /** 单独排在画面底部的译文，没有时为空 */
  readonly foot: string;
  /** 主唱停下后单独唱的和声，字号比主唱小 */
  readonly quiet: boolean;
  readonly start: number;
  readonly end: number;
}

/** 词与词之间不写空格、处处可以折行的文字，含全角标点 */
const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\u3000-\u303f\uff00-\uffef]/u;
/** 不能排在行首的标点与小假名，以及不能排在行尾的开括号 */
const NOT_FIRST = /^[\p{Pe}\p{Pf}\p{Po}ー々ぁぃぅぇぉっゃゅょァィゥェォッャュョ]/u;
const NOT_LAST = /[\p{Ps}\p{Pi}]$/u;
/** 从右向左书写的文字。扫亮只有从左到右一种，这类歌词整句点亮 */
const RIGHT_TO_LEFT =
  /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;

function gapBetween(before: string, after: string): FocusWord['gap'] {
  if (NOT_FIRST.test(after) || NOT_LAST.test(before)) return 'glued';
  return UNSPACED.test(before.at(-1) ?? '') || UNSPACED.test(after) ? 'soft' : 'glued';
}

/** 连着的空格显示时会收成一个，不合并时把多出来的换成不换行空格 */
const extraSpaces = (count: number): string => '\u00a0'.repeat(Math.max(0, count - 1));

/** 一行里有字的词。空格可能在词尾、词首，也可能单独成词，都归到词与词的关系里 */
function wordsOf(line: LyricLine, display: LyricsDisplay): FocusWord[] {
  const merge = display.optimize.normalizeSpaces;
  const words: FocusWord[] = [];
  /** 前一个词之后已有几个空格 */
  let spaces = 0;
  for (const word of line.words) {
    const raw = lyricWordText(word, display);
    const text = raw.trim();
    if (!text) {
      spaces += raw.length;
      continue;
    }
    spaces += raw.length - raw.trimStart().length;
    const before = words.at(-1);
    words.push({
      text:
        (before && !merge ? extraSpaces(spaces) : '') +
        text.replace(/\s+/gu, (run) => (merge ? ' ' : `${extraSpaces(run.length)} `)),
      start: word.startTime / 1000,
      end: word.endTime / 1000,
      gap: !before ? 'row' : spaces > 0 ? 'space' : gapBetween(before.text, text),
    });
    spaces = raw.length - raw.trimEnd().length;
  }
  return words;
}

/** 几行合成一段文字；`timed` 为假或从右向左书写时整段点亮 */
function textOf(lines: readonly LyricLine[], display: LyricsDisplay, timed: boolean): FocusText {
  const words = lines.flatMap((line) => wordsOf(line, display));
  const text = words
    .map(({ text: word, gap }, index) =>
      index === 0 ? word : `${gap === 'row' ? '\n' : gap === 'space' ? ' ' : ''}${word}`,
    )
    .join('');
  return { text, words: timed && !RIGHT_TO_LEFT.test(text) ? words : [] };
}

/** 开始时间相差不到这么多的两行算同时开始，毫秒 */
const TOGETHER_MS = 50;
/** 重叠超过这么久、又超过较短一行的一半时算同时唱，毫秒。更短的重叠是前一行的尾音 */
const OVERLAP_MS = 300;
/** 和声在主唱停下后才开始，容许这么多误差，毫秒 */
const AFTER_MS = 100;
/** 读不出结束时间的末行显示多久，秒 */
const LAST_LINE = 5;

interface Group {
  readonly mains: LyricLine[];
  readonly backing: LyricLine[];
  readonly quiet: boolean;
}

/** 起止改用首尾两个有字的词的时间。有的来源把行尾写到下一行开头，照它算就看不出间奏 */
function trimmed(line: LyricLine): LyricLine {
  const words = line.words.filter(({ word }) => word.trim());
  const startTime = words[0]?.startTime ?? 0;
  const endTime = words.at(-1)?.endTime ?? 0;
  return endTime > startTime ? { ...line, startTime, endTime } : line;
}

const startOf = ({ mains }: Group): number => Math.min(...mains.map((line) => line.startTime));
const endOf = ({ mains }: Group): number => Math.max(...mains.map((line) => line.endTime));

/** 两组是不是同时唱的，要排在一起。最多两行。`clean` 为假时短暂的重叠也算同时唱 */
function together(a: Group, b: Group, clean: boolean): boolean {
  if (a.quiet || b.quiet || a.mains.length + b.mains.length > 2) return false;
  if (startOf(b) - startOf(a) < TOGETHER_MS) return true;
  const overlap = Math.min(endOf(a), endOf(b)) - startOf(b);
  const shorter = Math.min(endOf(a) - startOf(a), endOf(b) - startOf(b));
  return overlap > (clean ? Math.max(OVERLAP_MS, shorter / 2) : 0);
}

/** 停留不到这么久的算短句，毫秒 */
const SHORT_MS = 1300;
/** 合成一屏的两句最多相隔这么久，加起来不超过 `PAIR_SPAN_MS`，毫秒 */
const PAIR_GAP_MS = 350;
const PAIR_SPAN_MS = 4500;
/** 合成一屏时每行最宽多少，em；再宽就要缩小字号 */
const PAIR_WIDTH = 11;
/** 不是全角的字按这个宽度估算，em */
const NARROW = 0.56;

const widthOf = ({ words }: LyricLine): number =>
  Array.from(
    words
      .map(({ word }) => word)
      .join('')
      .trim(),
  ).reduce((width, letter) => width + (UNSPACED.test(letter) ? 1 : NARROW), 0);

function canPair(a: Group, b: Group): boolean {
  const lines = [...a.mains, ...b.mains];
  return (
    a.quiet === b.quiet &&
    lines.length === 2 &&
    a.backing.length + b.backing.length === 0 &&
    startOf(b) - endOf(a) < PAIR_GAP_MS &&
    endOf(b) - startOf(a) < PAIR_SPAN_MS &&
    lines.every((line) => widthOf(line) <= PAIR_WIDTH)
  );
}

/** 短句与紧挨着的一句合成一屏，上下两行依次唱亮，免得画面换得太勤 */
function pairShort(groups: readonly Group[]): Group[] {
  const stays = groups.map((group, index) => {
    const next = groups[index + 1];
    const gone = endOf(group) + HOLD * 1000;
    return (next ? Math.min(gone, startOf(next)) : gone) - startOf(group);
  });
  const screens: Group[] = [];
  for (const [index, group] of groups.entries()) {
    const last = screens.at(-1);
    const short = Math.min(stays[index - 1] ?? Infinity, stays[index] ?? Infinity) < SHORT_MS;
    if (last && short && canPair(last, group)) last.mains.push(...group.mains);
    else screens.push(group);
  }
  return screens;
}

/**
 * 把歌词整理成依次显示的一句一句。同时唱的两行（对唱）合成一句，各排一行。和声与主唱重叠时跟着那一句，
 * 主唱停下后才唱的和声单独成句。逐字歌词的短句两两合成一屏。`source` 的时间须已经过 `prepareLyricsLines` 修正。
 * `translationAtFoot` 为真时译文排在画面底部，音译仍在正文下面；`pairs` 为假时短句不合并，各句都看得见时用。
 * 「歌词整理」的开关在 `display.optimize` 里，其中提前显示下一句由 `focusSegmentsOf` 处理
 */
export function focusCuesOf(
  source: readonly LyricLine[],
  display: LyricsDisplay,
  translationAtFoot = false,
  pairs = true,
): FocusCue[] {
  const { resetLineTimestamps, syncMainAndBackgroundLines, cleanUnintentionalOverlaps } =
    display.optimize;
  const groups: Group[] = [];
  for (const line of resetLineTimestamps ? source.map(trimmed) : source) {
    const group = groups.at(-1);
    if (line.isBG && group && line.startTime < endOf(group) - AFTER_MS) group.backing.push(line);
    else groups.push({ mains: [line], backing: [], quiet: line.isBG });
  }
  groups.sort((a, b) => startOf(a) - startOf(b));
  const merged: Group[] = [];
  for (const group of groups) {
    const last = merged.at(-1);
    if (last && together(last, group, cleanUnintentionalOverlaps)) {
      last.mains.push(...group.mains);
      last.backing.push(...group.backing);
    } else merged.push(group);
  }
  // 逐行歌词的每一行只有一个词，时间是整行的，不能当作逐字
  const timed = source.some((line) => line.words.filter(({ word }) => word.trim()).length > 1);
  const screens = timed && pairs ? pairShort(merged) : merged;
  return screens.flatMap((group, index): FocusCue[] => {
    const { mains, quiet } = group;
    const main = textOf(mains, display, timed);
    if (!main.text) return [];
    const backing = textOf(group.backing, display, timed);
    const joined = (parts: readonly string[]) =>
      parts
        .map((part) => part.trim())
        .filter(Boolean)
        .join(' / ');
    const translation = display.showTranslation
      ? joined(mains.map((line) => line.translatedLyric))
      : '';
    // 同步时间时，和声先开口就提前显示这一句，和声没唱完就不换句
    const synced = syncMainAndBackgroundLines ? group.backing : [];
    const start = Math.min(startOf(group), ...synced.map(({ startTime }) => startTime)) / 1000;
    const end = Math.max(endOf(group), ...synced.map(({ endTime }) => endTime)) / 1000;
    const next = screens[index + 1];
    return [
      {
        ...main,
        backing: backing.text ? backing : null,
        subs: [
          translationAtFoot ? '' : translation,
          display.showRomanization ? joined(mains.map((line) => line.romanLyric)) : '',
        ].filter(Boolean),
        foot: translationAtFoot ? translation : '',
        quiet,
        start,
        end: end > start ? end : next ? startOf(next) / 1000 : start + LAST_LINE,
      },
    ];
  });
}

/** 一段时间里显示什么：一句歌词、间奏的圆点，或什么都不显示。单位秒 */
export interface FocusSegment {
  readonly from: number;
  readonly to: number;
  readonly show: FocusCue | 'interlude' | null;
}

/**
 * 新的一句提前进场的时间，秒。上一句没唱完时最多提前 `TIGHT`，也不超过上一句时长的 `TIGHT_SHARE`，
 * 免得很短的句子被截掉一截
 */
const LEAD = 0.8;
const TIGHT = 0.18;
const TIGHT_SHARE = 0.12;
/** 后面是间奏或曲尾时，唱完后多停留的时间，秒 */
const HOLD = 0.6;
/** 从唱完到下一句进场至少这么久才算间奏，秒，与 AMLL 相同。不到时上一句留着，由下一句接替 */
const INTERLUDE = 7;

/** 整首歌从头到尾每段时间显示什么，各段首尾相接。`advance` 为假时下一句开始唱才换过去 */
export function focusSegmentsOf(cues: readonly FocusCue[], advance = true): FocusSegment[] {
  const segments: FocusSegment[] = [];
  let from = -Infinity;
  const add = (to: number, show: FocusSegment['show']): void => {
    if (to <= from) return;
    segments.push({ from, to, show });
    from = to;
  };
  let sung = 0;
  for (const [index, cue] of cues.entries()) {
    const before = cues[index - 1];
    const tight = before ? Math.min(TIGHT, TIGHT_SHARE * (cue.start - before.start)) : 0;
    const enter = advance
      ? Math.max(cue.start - LEAD, before ? Math.min(sung, cue.start) - tight : -Infinity)
      : cue.start;
    const last = segments.at(-1);
    if (last && last.show !== null && last.to > enter) {
      // 前一句还没到退场时间，后一句进场就换过去
      from = Math.max(last.from, enter);
      segments[segments.length - 1] = { ...last, to: from };
    }
    if (enter - sung >= INTERLUDE) {
      add(Math.max(from, 0), null);
      add(enter, 'interlude');
    } else if (last && enter > from) {
      from = enter;
      segments[segments.length - 1] = { ...last, to: from };
    }
    add(enter, null);
    add(cue.end + HOLD, cue);
    sung = Math.max(sung, cue.end);
  }
  add(Infinity, null);
  return segments.filter((segment) => segment.to > segment.from);
}

export function focusSegmentAt(
  segments: readonly FocusSegment[],
  position: number,
): FocusSegment | null {
  let low = 0;
  let high = segments.length - 1;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((segments[middle]?.to ?? Infinity) <= position) low = middle + 1;
    else high = middle;
  }
  return segments[low] ?? null;
}
