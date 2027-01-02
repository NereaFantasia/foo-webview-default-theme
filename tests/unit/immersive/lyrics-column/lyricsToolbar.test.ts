import { describe, expect, it } from 'vitest';
import {
  stepScale,
  toolbarSubjectsOf,
} from '../../../../src/immersive/lyrics-column/lyricsToolbar.ts';
import type { LyricsContent } from '../../../../src/lyrics/lyricsText.ts';

const line = (translatedLyric = '', romanLyric = '') => ({
  words: [{ word: 'a', startTime: 0, endTime: 1, obscene: false, romanWord: '' }],
  translatedLyric,
  romanLyric,
  startTime: 0,
  endTime: 1,
  isBG: false,
  isDuet: false,
});

describe('缩放步进', () => {
  it('每次 5 个百分点，夹在 50% 到 225% 之间', () => {
    expect(stepScale(100, 1)).toBe(105);
    expect(stepScale(100, -1)).toBe(95);
    expect(stepScale(50, -1)).toBe(50);
    expect(stepScale(225, 1)).toBe(225);
    expect(stepScale(222, 1)).toBe(225);
  });

  it('给了范围就按它的步长走、夹在它的上下限里', () => {
    const range = { min: 60, max: 140, step: 5 };
    expect(stepScale(138, 1, range)).toBe(140);
    expect(stepScale(60, -1, range)).toBe(60);
  });

  it('一次几格（滚轮）按格数算，夹在范围内', () => {
    expect(stepScale(100, 3)).toBe(115);
    expect(stepScale(100, -2)).toBe(90);
    expect(stepScale(215, 5)).toBe(225);
    expect(stepScale(60, -5)).toBe(50);
  });
});

describe('控件的对象', () => {
  it('没有歌词：都不可用', () => {
    expect(toolbarSubjectsOf(null)).toEqual({
      font: false,
      align: false,
      timing: false,
      translation: false,
      romanization: false,
    });
  });

  it('纯文本：只有字号与对齐可用', () => {
    const content: LyricsContent = { kind: 'plain', lines: ['第一行'] };
    expect(toolbarSubjectsOf(content)).toEqual({
      font: true,
      align: true,
      timing: false,
      translation: false,
      romanization: false,
    });
  });

  it('带时间轴：字号与校正可用，译文、音译看有没有内容', () => {
    const plain: LyricsContent = { kind: 'synced', lines: [line(), line('  ')] };
    expect(toolbarSubjectsOf(plain)).toMatchObject({
      font: true,
      align: true,
      timing: true,
      translation: false,
      romanization: false,
    });
    const both: LyricsContent = { kind: 'synced', lines: [line(), line('译', 'yi')] };
    expect(toolbarSubjectsOf(both)).toMatchObject({ translation: true, romanization: true });
  });
});
