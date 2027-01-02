import type { LyricLine } from '@applemusic-like-lyrics/core';
import { describe, expect, it } from 'vitest';
import {
  focusCuesOf,
  focusSegmentAt,
  focusSegmentsOf,
  type FocusCue,
} from '../../../../src/lyrics/focus/focusCues.ts';
import {
  DEFAULT_LYRICS_DISPLAY,
  type LyricsDisplay,
} from '../../../../src/lyrics/lyricsDisplay.ts';

/** 一行歌词，`parts` 均分 `start` 到 `end`（秒） */
function line(
  start: number,
  end: number,
  parts: readonly string[],
  more: Partial<LyricLine> = {},
): LyricLine {
  const each = ((end - start) * 1000) / parts.length;
  return {
    words: parts.map((word, index) => ({
      word,
      startTime: start * 1000 + index * each,
      endTime: start * 1000 + (index + 1) * each,
      romanWord: '',
      obscene: false,
    })),
    translatedLyric: '',
    romanLyric: '',
    startTime: start * 1000,
    endTime: end * 1000,
    isBG: false,
    isDuet: false,
    ...more,
  };
}
const cues = (...lines: LyricLine[]) => focusCuesOf(lines, DEFAULT_LYRICS_DISPLAY);
const gaps = (...parts: string[]) => cues(line(1, 2, parts))[0]?.words.map(({ gap }) => gap);

describe('focusCuesOf：把歌词整理成一句一句', () => {
  it('空格在词尾、词首或单独成词都算隔开，音节之间紧挨着、不可折行', () => {
    expect(gaps('lit', 'tle ', 'word', ' is', ' ', 'here')).toEqual([
      'row',
      'glued',
      'space',
      'space',
      'space',
    ]);
    expect(cues(line(1, 2, ['lit', 'tle ', 'word']))[0]?.text).toBe('little word');
  });

  it('汉字之间可以折行，句读不落到行首，开括号不留在行尾', () => {
    expect(gaps('海', '岸', '，', '（', '线', '）')).toEqual([
      'row',
      'soft',
      'glued',
      'soft',
      'glued',
      'glued',
    ]);
  });

  it('逐行歌词、从右向左书写的歌词没有逐字的词，整句点亮', () => {
    const plain = cues(line(1, 2, ['第一句']), line(3, 4, ['第二句']));
    expect(plain.map(({ text, words }) => [text, words.length])).toEqual([
      ['第一句', 0],
      ['第二句', 0],
    ]);
    expect(cues(line(1, 2, ['שלום ', 'עולם']))[0]).toMatchObject({ text: 'שלום עולם', words: [] });
  });

  it('逐字歌词里只有一个词的一句仍逐字扫亮', () => {
    expect(cues(line(1, 2, ['a ', 'b']), line(3, 4, ['啊']))[1]?.words).toHaveLength(1);
  });

  it('同时开始的两行合成一句、各排一行；重叠的和声单独一段，译文只取主唱的', () => {
    const [cue, ...rest] = cues(
      line(1, 3, ['我', '唱'], { translatedLyric: 'I sing' }),
      line(1, 4, ['你', '和'], { isDuet: true, translatedLyric: 'you answer' }),
      line(2, 5, ['(ooh ', 'ooh)'], { isBG: true, translatedLyric: '噢' }),
    );
    expect(rest).toEqual([]);
    expect(cue).toMatchObject({
      text: '我唱\n你和',
      backing: { text: '(ooh ooh)', words: [{ start: 2 }, { start: 3.5 }] },
      subs: ['I sing / you answer'],
      quiet: false,
      start: 1,
      end: 5,
    });
  });

  it('先后开始但大部分重叠的两行合成一句；只有尾音重叠的仍是两句', () => {
    const texts = (...lines: LyricLine[]) => cues(...lines).map(({ text }) => text);
    expect(texts(line(1, 4, ['a', 'b']), line(2, 4.5, ['c', 'd']))).toEqual(['ab\ncd']);
    expect(texts(line(1, 4, ['a', 'b']), line(3.5, 7, ['c', 'd']))).toEqual(['ab', 'cd']);
    // 一起唱的最多排两行
    const three = [line(1, 5, ['a', 'b']), line(1.5, 5, ['c', 'd']), line(2, 5, ['e', 'f'])];
    expect(texts(...three)).toEqual(['ab\ncd', 'ef']);
  });

  it('逐字歌词的短句与紧挨着的一句合成一屏，最多两行；隔开、太宽或只有逐行时间时不合', () => {
    const texts = (...lines: LyricLine[]) => cues(...lines).map(({ text }) => text);
    const short = (start: number, word: string) => line(start, start + 0.8, [word, '唱']);
    expect(texts(short(1, '一'), short(1.8, '二'), short(2.6, '三'), short(3.4, '四'))).toEqual([
      '一唱\n二唱',
      '三唱\n四唱',
    ]);
    expect(texts(short(1, '一'), short(2.5, '二'))).toEqual(['一唱', '二唱']);
    const wide = '这一行长到两行排不下了';
    expect(texts(short(1, '一'), line(1.8, 4, [wide, '唱']))).toEqual(['一唱', `${wide}唱`]);
    expect(texts(line(1, 1.8, ['一']), line(1.8, 2.6, ['二']))).toEqual(['一', '二']);
  });

  it('主唱停下后才唱的和声各自成句，不堆在主唱下面', () => {
    const list = cues(
      line(1, 3, ['主', '唱'], { translatedLyric: 'lead' }),
      line(3, 4.5, ['oh ', 'oh'], { isBG: true, translatedLyric: '噢' }),
      line(4.5, 6.5, ['ah ', 'ah'], { isBG: true }),
    );
    expect(list.map(({ text, quiet, backing }) => [text, quiet, backing])).toEqual([
      ['主唱', false, null],
      ['oh oh', true, null],
      ['ah ah', true, null],
    ]);
    expect(list[1]?.subs).toEqual(['噢']);
  });

  it('一句的起止按首尾两个词算：行尾写到下一行开头时，中间照样是间奏', () => {
    const early = line(1, 3, ['唱', '完']);
    const list = cues({ ...early, startTime: 0, endTime: 20_000 }, line(20, 22, ['再', '唱']));
    expect(list[0]).toMatchObject({ start: 1, end: 3 });
    expect(focusSegmentAt(focusSegmentsOf(list), 10)?.show).toBe('interlude');
  });

  it('译文排在画面底部时不在歌词下面，音译仍在', () => {
    const lines = [line(1, 2, ['a', 'b'], { translatedLyric: '译', romanLyric: '音' })];
    expect(focusCuesOf(lines, DEFAULT_LYRICS_DISPLAY, true)[0]).toMatchObject({
      subs: ['音'],
      foot: '译',
    });
  });

  it('关掉译文与音译后不带小字；空行不成句', () => {
    const lines = [
      line(1, 2, ['a ', 'b'], { translatedLyric: '译', romanLyric: '音' }),
      line(2, 3, ['']),
    ];
    const display = { ...DEFAULT_LYRICS_DISPLAY, showTranslation: false, showRomanization: false };
    expect(focusCuesOf(lines, display).map(({ subs }) => subs)).toEqual([[]]);
    expect(focusCuesOf(lines, DEFAULT_LYRICS_DISPLAY)[0]?.subs).toEqual(['译', '音']);
  });
});

describe('「歌词整理」的开关', () => {
  /** 只关掉这一项，其余照缺省 */
  const without = (name: keyof LyricsDisplay['optimize'], ...lines: LyricLine[]) =>
    focusCuesOf(lines, {
      ...DEFAULT_LYRICS_DISPLAY,
      optimize: { ...DEFAULT_LYRICS_DISPLAY.optimize, [name]: false },
    });

  it('合并连续空格：关掉后词内、词尾与单独成词的空格都照原样多出来', () => {
    const lines = [line(1, 2, ['a  b', 'c   ', 'd', '  ', ' e'])];
    expect(cues(...lines)[0]?.text).toBe('a bc d e');
    const [kept] = without('normalizeSpaces', ...lines);
    expect(kept?.text.replaceAll('\u00a0', ' ')).toBe('a  bc   d   e');
    expect(kept?.words).toHaveLength(4);
  });

  it('行时间对齐逐字时间：关掉后按歌词写的行首行尾', () => {
    const early = { ...line(1, 3, ['唱', '完']), startTime: 0, endTime: 20_000 };
    expect(cues(early)[0]).toMatchObject({ start: 1, end: 3 });
    expect(without('resetLineTimestamps', early)[0]).toMatchObject({ start: 0, end: 20 });
  });

  it('同步主唱与背景人声时间：打开时这一句从先开口的到后唱完的，关掉后只按主唱', () => {
    const lines = [line(2, 4, ['主', '唱']), line(1.5, 5, ['和', '声'], { isBG: true })];
    expect(cues(...lines)[0]).toMatchObject({ start: 1.5, end: 5 });
    const [cue] = without('syncMainAndBackgroundLines', ...lines);
    expect(cue).toMatchObject({ start: 2, end: 4, backing: { text: '和声' } });
  });

  it('清理短暂的时间重叠：关掉后稍有重叠的两行一起显示', () => {
    const lines = [line(1, 4, ['a', 'b']), line(3.9, 7, ['c', 'd'])];
    expect(cues(...lines).map(({ text }) => text)).toEqual(['ab', 'cd']);
    expect(without('cleanUnintentionalOverlaps', ...lines).map(({ text }) => text)).toEqual([
      'ab\ncd',
    ]);
    const apart = [line(1, 3, ['a', 'b']), line(3, 7, ['c', 'd'])];
    expect(without('cleanUnintentionalOverlaps', ...apart)).toHaveLength(2);
  });

  it('提前显示下一句：关掉后开始唱才换过去', () => {
    const list = cues(line(1, 3, ['a', 'b']), line(5, 7, ['c', 'd']));
    const shown = (advance: boolean, position: number) => {
      const show = focusSegmentAt(focusSegmentsOf(list, advance), position)?.show;
      return show && show !== 'interlude' ? show.text : null;
    };
    expect([shown(true, 4.5), shown(false, 4.5), shown(false, 5)]).toEqual(['cd', 'ab', 'cd']);
  });
});

const cue = (start: number, end: number): FocusCue => ({
  text: `${start}`,
  words: [],
  backing: null,
  subs: [],
  foot: '',
  quiet: false,
  start,
  end,
});
/** 某一刻显示的是哪一句（以开始时间代表）、圆点，还是什么都没有 */
function shownAt(list: readonly FocusCue[], position: number) {
  const show = focusSegmentAt(focusSegmentsOf(list), position)?.show ?? null;
  return show === null || show === 'interlude' ? show : show.start;
}

describe('focusSegmentsOf：何时换句', () => {
  it('短句只提前一点进场，上一句不被截掉一截', () => {
    const [first, second] = focusSegmentsOf([cue(1, 1.5), cue(1.5, 4), cue(4, 6)]).filter(
      ({ show }) => typeof show === 'object' && show,
    );
    expect(first?.to).toBeCloseTo(1.44);
    expect(second?.to).toBeCloseTo(3.82);
  });

  it('上一句唱完后才换，前面有空时提前进场；中间的停顿里上一句留着，曲尾才清空', () => {
    const list = [cue(1, 3), cue(5, 7), cue(7.1, 8)];
    expect(shownAt(list, 0.1)).toBeNull();
    expect(shownAt(list, 0.5)).toBe(1);
    expect(shownAt(list, 3.4)).toBe(1);
    expect(shownAt(list, 4.1)).toBe(1);
    expect(shownAt(list, 4.5)).toBe(5);
    expect(shownAt(list, 6.75)).toBe(5);
    expect(shownAt(list, 6.95)).toBe(7.1);
    expect(shownAt(list, 9)).toBeNull();
  });

  it('两句重叠时，后一句开始就换过去', () => {
    const list = [cue(1, 6), cue(4, 8)];
    expect(shownAt(list, 3.8)).toBe(1);
    expect(shownAt(list, 4)).toBe(4);
    expect(shownAt(list, 7)).toBe(4);
  });

  it('唱完到下一句进场满七秒才显示间奏圆点，曲首也算；不到时上一句留着', () => {
    const list = [cue(8, 10), cue(20, 22), cue(29, 31)];
    expect(shownAt(list, 0)).toBe('interlude');
    expect(shownAt(list, 7)).toBe('interlude');
    expect(shownAt(list, 7.6)).toBe(8);
    expect(shownAt(list, 10.3)).toBe(8);
    expect(shownAt(list, 15)).toBe('interlude');
    expect(shownAt(list, 28)).toBe(20);
    expect(shownAt([cue(7, 9)], 1)).toBeNull();
    expect(shownAt([], 5)).toBeNull();
  });

  it('各段首尾相接，盖住整条时间轴', () => {
    const segments = focusSegmentsOf([cue(1, 6), cue(4, 8), cue(4.02, 5), cue(30, 31)]);
    expect(segments[0]?.from).toBe(-Infinity);
    expect(segments.at(-1)?.to).toBe(Infinity);
    segments.slice(1).forEach((one, index) => expect(one.from).toBe(segments[index]?.to));
  });
});
