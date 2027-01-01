import type { LyricLine } from '@applemusic-like-lyrics/core';
import { describe, expect, it } from 'vitest';
import type { LyricsContent } from '../../../../src/lyrics/lyricsText.ts';
import {
  borrowTranslation,
  lacksTranslation,
} from '../../../../src/lyrics/online/lyricsTranslation.ts';

const line = (startTime: number, word: string, translatedLyric = ''): LyricLine => ({
  words: [{ startTime, endTime: startTime + 100, word }],
  translatedLyric,
  romanLyric: '',
  startTime,
  endTime: startTime + 100,
  isBG: false,
  isDuet: false,
});
const synced = (...lines: LyricLine[]): LyricsContent => ({ kind: 'synced', lines });

describe('需不需要译文', () => {
  it('外文歌词没有译文时需要，已有译文、中文歌词与纯文本不需要', () => {
    expect(lacksTranslation(synced(line(0, '無敵の笑顔で荒らすメディア')))).toBe(true);
    expect(lacksTranslation(synced(line(0, 'Is this the real life')))).toBe(true);
    expect(lacksTranslation(synced(line(0, '사랑해')))).toBe(true);
    expect(lacksTranslation(synced(line(0, 'Is this the real life', '这是真实人生吗')))).toBe(
      false,
    );
    expect(lacksTranslation(synced(line(0, '故事的小黄花 从出生那年就飘着 oh')))).toBe(false);
    expect(lacksTranslation({ kind: 'plain', lines: ['Is this the real life'] })).toBe(false);
  });
});

describe('配上别家的译文', () => {
  const own = synced(line(1000, 'Hello, World'), line(3000, 'Again'), line(9000, 'Again'));

  it('原文相同、时间相差 1 秒内的行配上，标点与大小写不计；重复的句子各配各的', () => {
    const other = synced(
      line(1200, 'hello world', '你好'),
      line(3100, 'Again', '又一次'),
      line(9100, 'Again', '再一次'),
    );
    expect(borrowTranslation(own, other)).toMatchObject({
      lines: [
        { translatedLyric: '你好' },
        { translatedLyric: '又一次' },
        { translatedLyric: '再一次' },
      ],
    });
    // 原来的一份不改
    expect(lacksTranslation(own)).toBe(true);
  });

  it('时间轴错开或文字不同，配得上的不到八成时答 null', () => {
    const shifted = synced(
      line(4000, 'Hello World', '你好'),
      line(6000, 'Again', '又一次'),
      line(12_000, 'Again', '再一次'),
    );
    expect(borrowTranslation(own, shifted)).toBeNull();
    const half = synced(line(1000, 'Hello World', '你好'), line(3000, 'Other', '别的'));
    expect(borrowTranslation(own, half)).toBeNull();
    expect(borrowTranslation(own, synced(line(1000, 'Hello World')))).toBeNull();
  });
});
