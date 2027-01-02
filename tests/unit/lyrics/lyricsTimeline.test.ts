import type { LyricLine } from '@applemusic-like-lyrics/core';
import { describe, expect, it } from 'vitest';
import { DEFAULT_LYRICS_DISPLAY } from '../../../src/lyrics/lyricsDisplay.ts';
import { createLyricsTimeline } from '../../../src/lyrics/lyricsTimeline.ts';

const line = (startTime: number, endTime: number, word: string): LyricLine => ({
  words: [{ startTime, endTime, word, romanWord: '', obscene: false }],
  translatedLyric: '',
  romanLyric: '',
  startTime,
  endTime,
  isBG: false,
  isDuet: false,
});

const textAt = (lines: readonly LyricLine[], time: number) =>
  createLyricsTimeline(lines, DEFAULT_LYRICS_DISPLAY, 60_000).at(time)?.text ?? null;

describe('createLyricsTimeline', () => {
  const song = [
    line(5000, 8000, '第一句'),
    line(9000, 12_000, '第二句'),
    line(20_000, 23_000, '第三句'),
  ];

  it('两句之间的短空隙仍是上一句，下一句开始才换', () => {
    expect(textAt(song, 7999)).toBe('第一句');
    expect(textAt(song, 8500)).toBe('第一句');
    expect(textAt(song, 9000)).toBe('第二句');
  });

  it('前奏、满 7 秒的间奏与末句之后没有歌词', () => {
    expect(textAt(song, 4000)).toBeNull();
    expect(textAt(song, 12_000)).toBeNull();
    expect(textAt(song, 19_999)).toBeNull();
    expect(textAt(song, 23_000)).toBeNull();
  });

  it('空行标着上一句唱完的时刻：离下一句近时留着上一句，远时算间奏', () => {
    const rows = [
      line(1000, 4000, '第一句'),
      line(4000, 6000, ''),
      line(6000, 9000, '第二句'),
      line(9000, 18_000, ''),
      line(18_000, 20_000, '第三句'),
    ];
    expect(textAt(rows, 5000)).toBe('第一句');
    expect(textAt(rows, 10_000)).toBeNull();
  });
});
