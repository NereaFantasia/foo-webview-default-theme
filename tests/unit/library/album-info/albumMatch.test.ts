import { describe, expect, it } from 'vitest';
import {
  albumQueries,
  isOtherVersion,
  isSameRelease,
  matchSongs,
  type CatalogSong,
} from '../../../../src/library/album-info/albumMatch.ts';

const local = (...titles: string[]) => titles.map((title) => ({ title, seconds: 200 }));
const catalog = (...titles: string[]): CatalogSong[] =>
  titles.map((title, at) => ({ title, durationMs: 200_000, number: at + 1 }));

describe('逐首比对曲名', () => {
  it('全半角、括号里的原曲说明与写在前面的演唱者都不影响', () => {
    expect(
      matchSongs(
        local('Intertwined infinite（Introduction）', 'Feel The Flow', 'Sky Gate'),
        catalog(
          'NAGI☆ - Intertwined infinite(Introduction)',
          'Feel The Flow(东方红魔郷より “ルーネイトエルフ”)',
          'Sky Gate',
        ),
      ),
    ).toEqual([0, 1, 2]);
  });

  it('次序不同也找得到，没有的为 null，同名的几首各用一次', () => {
    expect(
      matchSongs(local('A', 'Newlove', 'B', 'Interlude', 'Interlude'), [
        ...catalog('A', 'B', 'Interlude', 'C', 'Interlude'),
      ]),
    ).toEqual([0, null, 1, 2, 4]);
  });

  it('伴奏不当成原曲', () => {
    expect(matchSongs(local('Sky Gate'), catalog('Sky Gate (Instrumental)'))).toEqual([null]);
  });
});

describe('是不是同一张专辑', () => {
  const same = (mine: string[], theirs: CatalogSong[]) => {
    const songs = local(...mine);
    return isSameRelease(songs, theirs, matchSongs(songs, theirs));
  };
  it('曲名对不上的同名专辑不算，目录里多出附加曲的算', () => {
    expect(same(['KISEKI', 'START', 'World of You'], catalog('START', 'X', 'Y'))).toBe(false);
    expect(same(['A', 'B', 'C'], catalog('A', 'B', 'C', 'D', 'E'))).toBe(true);
  });

  it('只有一两首时要全部对应，时长也要相近', () => {
    const [far] = catalog('START');
    expect(same(['START'], catalog('START'))).toBe(true);
    expect(same(['START'], [{ ...far!, durationMs: 260_000 }])).toBe(false);
    expect(same(['START', 'A'], catalog('START', 'B'))).toBe(false);
  });
});

it('目录里注明了版本、本地没有时，算另一个版本', () => {
  expect(isOtherVersion('縁', '縁 (配信版)')).toBe(true);
  expect(isOtherVersion('Nevermind', 'Nevermind [Deluxe Edition]')).toBe(true);
  expect(isOtherVersion('Nevermind (Remastered)', 'Nevermind (Remastered)')).toBe(false);
  expect(isOtherVersion('Rough Sea', 'Rough Sea (The Remixes)')).toBe(false);
});

it('搜索词去掉碟号，先带艺人再只用专辑名', () => {
  expect(albumQueries('Abyss nova (Disc 2)', 'FELT')).toEqual(['Abyss nova FELT', 'Abyss nova']);
  expect(albumQueries('Disc 2', '')).toEqual(['Disc 2']);
});
