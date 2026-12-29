import { describe, expect, it } from 'vitest';
import { albumRunsOf, runOf } from '../../../../src/immersive/jewel-case/albumRuns.ts';
import type { CoverflowItem } from '../../../../src/immersive/scene/coverflowItems.ts';
import { makeTrack } from '../../../fixtures/tracks.ts';

const item = (name: string, album: string, albumId?: string): CoverflowItem => ({
  kind: 'played',
  key: `r-${name}`,
  track: makeTrack({
    path: `file://E:/Music/${name}.flac`,
    title: name,
    album,
    albumArtist: 'Artist',
    ...(albumId ? { albumId } : {}),
  }),
});

describe('albumRunsOf：连着的同一张专辑分成一段', () => {
  it('相邻同专辑成一段，隔开的同专辑各成一段', () => {
    const runs = albumRunsOf([item('a1', 'A'), item('a2', 'A'), item('b1', 'B'), item('a3', 'A')]);
    expect(runs.map((run) => [run.first, run.count])).toEqual([
      [0, 2],
      [2, 1],
      [3, 1],
    ]);
  });

  it('有专辑标识时按标识认，同名不同标识的专辑不合并', () => {
    expect(albumRunsOf([item('x', 'Best', 'id-1'), item('y', 'Best', 'id-2')])).toHaveLength(2);
  });

  it('没有专辑名的曲目各成一段', () => {
    expect(albumRunsOf([item('s1', ''), item('s2', '')])).toHaveLength(2);
  });

  it('当前条目停止时也占一段', () => {
    const runs = albumRunsOf([item('a1', 'A'), { kind: 'current', key: 'current:', track: null }]);
    expect(runs.map((run) => run.count)).toEqual([1, 1]);
    expect(runs[1]?.track).toBeNull();
  });
});

describe('runOf：条目所在的那一段', () => {
  const runs = albumRunsOf([item('a1', 'A'), item('a2', 'A'), item('b1', 'B'), item('c1', 'C')]);

  it('段中间的条目落在这一段上', () => {
    expect([0, 1, 2, 3].map((index) => runOf(runs, index)?.first)).toEqual([0, 0, 2, 3]);
  });

  it('越界取最近的一端，没有条目时为 undefined', () => {
    expect(runOf(runs, 99)?.first).toBe(3);
    expect(runOf(runs, -1)?.first).toBe(0);
    expect(runOf([], 0)).toBeUndefined();
  });
});
