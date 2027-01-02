import type { LyricLine } from '@applemusic-like-lyrics/core';
import { describe, expect, it } from 'vitest';
import { withoutCredits } from '../../../src/lyrics/lyricsCredits.ts';
import type { LyricsContent } from '../../../src/lyrics/lyricsText.ts';

const names = { titles: ['触不可及', 'Untouchable'], artists: ['周深'] };
const plain = (...lines: string[]): LyricsContent => ({ kind: 'plain', lines });
/** 隐藏后剩下的行 */
const left = (...lines: string[]) => withoutCredits(plain(...lines), names).lines;
const SONG = ['第一句', '第二句', '第三句', '第四句', '第五句'];

describe('隐藏制作名单', () => {
  it.each([
    ['曲名与歌手、作词作曲', ['触不可及 - 别的歌手', '词：某人', '曲：某人']],
    ['曲名是另一种写法', ['Untouchable (Live) - Zhou Shen']],
    ['歌手在前或连字符两边没有空格', ['周深 - 触不可及', '触不可及-周深']],
    ['繁体与日文写法', ['作詞：某人', '編曲：某人', 'Rap詞：某人']],
    ['英文名目', ['Lyrics by：A/B', 'Mixing Engineer: C', 'OP：D']],
    ['声明', ['作词 : 某人', '未经著作权人许可，不得翻唱或使用']],
    [
      '认不出的名目、曲名与作品名夹在名单中间',
      ['词：甲', '秀导：乙', '触不可及', '电影《某》推广曲', '曲：丙'],
    ],
  ])('去掉开头的%s', (_, credits) => {
    expect(left(...credits, '', ...SONG)).toEqual(SONG);
  });

  it('结尾连着的名单也去掉', () => {
    expect(left(...SONG, '混音：某人', '母带：某人')).toEqual(SONG);
  });

  it.each([
    ['对唱标记', ['男：一眼之念', '女：一念执着', ...SONG]],
    ['带冒号的歌词', ['她唱：别走', '说声：再见了老板', ...SONG]],
    ['带连字符的歌词', ['H-A-R-M-O-N-Y', '不要 - 再见', ...SONG]],
    ['与曲名相同的第一句', ['触不可及', ...SONG]],
    ['正文中间写着名目的行', [...SONG, '作曲：某人', ...SONG]],
  ])('保留%s', (_, lines) => {
    expect(left(...lines)).toEqual(lines);
  });

  it('全是名单时原样返回，不留下空白', () => {
    const content = plain('触不可及 - 周深', '作曲：某人');
    expect(withoutCredits(content, names)).toBe(content);
  });

  it('带时间轴的歌词按行去掉，留下的行不变', () => {
    const line = (startTime: number, text: string): LyricLine => ({
      words: [{ startTime, endTime: startTime + 500, word: text }],
      translatedLyric: '',
      romanLyric: '',
      startTime,
      endTime: startTime + 500,
      isBG: false,
      isDuet: false,
    });
    const sung = line(14_000, '第一句');
    const shown = withoutCredits(
      { kind: 'synced', lines: [line(0, '触不可及 - 周深'), line(900, '词：某人'), sung] },
      names,
    );
    expect(shown).toEqual({ kind: 'synced', lines: [sung] });
    expect(shown.lines[0]).toBe(sung);
  });
});
