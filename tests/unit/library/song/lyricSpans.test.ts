import { expect, test } from 'vitest';
import { lyricSpans } from '../../../../src/library/song/lyricSpans.ts';
import { parseLyricsText } from '../../../../src/lyrics/lyricsText.ts';

function linesOf(text: string) {
  const content = parseLyricsText(text);
  if (content?.kind !== 'synced') throw new Error('不是带时间的歌词');
  return content.lines;
}

test('相隔很近的几句并成一段，间奏处断开；最后一句不拖到曲末', () => {
  const lines = linesOf('[00:10.00]一\n[00:14.00]二\n[00:18.00]\n[00:40.00]三\n[00:45.00]四');
  expect(lyricSpans(lines, 200)).toEqual([
    { start: 10, end: 18 },
    { start: 40, end: 55 },
  ]);
});

test('时长不知道时没有段落；写在曲末之后的时间不越界', () => {
  const lines = linesOf('[00:10.00]一\n[00:14.00]二');
  expect(lyricSpans(lines, 0)).toEqual([]);
  expect(lyricSpans(lines, 16)).toEqual([{ start: 10, end: 16 }]);
  expect(lyricSpans(lines, 5)).toEqual([]);
});
