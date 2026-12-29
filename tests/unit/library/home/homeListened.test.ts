import { describe, expect, it } from 'vitest';
import { mergeListened, orderRecent } from '../../../../src/library/home/homeListened.ts';
import type { MusicPlatform } from '../../../../src/server/musicObjects.ts';

const entry = (name: string, playedAt: number | null) => ({ name, playedAt });
const list = (platform: MusicPlatform, id: string, playedAt: number | null) => ({
  kind: 'list' as const,
  list: { kind: 'album' as const, ref: { platform, id }, title: id },
  item: null,
  cover: null,
  playedAt,
});

describe('不知道时刻的最近播放与别的条目合排', () => {
  it.each([
    [
      '后面有知道时刻的，紧跟着排在它前面',
      [entry('a', 90), entry('b', 50), entry('c', 10)],
      [entry('x', null), entry('y', 40), entry('z', null)],
      'a b x y c z',
    ],
    [
      '都不知道时刻，与别的条目隔一项一排',
      [entry('a', 90), entry('b', 50), entry('c', 10)],
      [entry('x', null), entry('y', null)],
      'a x b y c',
    ],
    ['只有这一份时照它的次序', [], [entry('x', null), entry('y', null)], 'x y'],
    ['没有这一份时照时刻的次序', [entry('a', 90), entry('b', 50)], [], 'a b'],
  ])('%s', (_name, timed, sequence, expected) => {
    expect(
      orderRecent(timed, sequence)
        .map(({ name }) => name)
        .join(' '),
    ).toBe(expected);
  });

  it('收听记录里也有的取那边的时刻，同一张只出一次', () => {
    const merged = mergeListened([
      [list('wy', '1', 100), list('am', '8', 60)],
      [list('am', '9', null), list('am', '8', null), list('am', '7', null)],
    ]);
    expect(merged.map((item) => [item.kind === 'list' && item.list.ref.id, item.playedAt])).toEqual(
      [
        ['1', 100],
        ['9', null],
        ['8', 60],
        ['7', null],
      ],
    );
  });
});
