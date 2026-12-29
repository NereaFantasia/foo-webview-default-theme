import { describe, expect, it } from 'vitest';
import { identitiesOf, rekeyShift } from '../../../../src/immersive/jewel-case/rekey.ts';
import type { CoverflowItem } from '../../../../src/immersive/scene/coverflowItems.ts';
import { makeTrack } from '../../../fixtures/tracks.ts';

const track = (name: string) => makeTrack({ path: `file://E:/Music/${name}.flac`, title: name });
const played = (name: string, at: number): CoverflowItem => ({
  kind: 'played',
  key: `played:${at}`,
  track: track(name),
});
const current = (name: string): CoverflowItem => ({
  kind: 'current',
  key: `current:${name}`,
  track: track(name),
});

describe('rekeyShift：换表后整串平移几只', () => {
  it('选中的那只还在、前面多读进来两首时，整串往后挪两只', () => {
    expect(rekeyShift(['c', 'd', 'e'], ['a', 'b', 'c', 'd', 'e'], 0, 3)).toBe(2);
  });

  it('切歌后上一首不在新表里时，按新选中的那首在旧表里的位置对位', () => {
    // 旧表选中 a（正在播放），切换到 b 后新表中尚无 a，因此 b 从旧位置 1 滑到 0
    expect(rekeyShift(['a', 'b', 'c'], ['b', 'c'], 0, 0)).toBe(-1);
  });

  it('切歌后上一首还在表里时不平移，由滚动走到新的一首', () => {
    expect(rekeyShift(['a', 'b', 'c'], ['a', 'b', 'c'], 0, 1)).toBe(0);
  });

  it('新旧两张表对不上时为 null', () => {
    expect(rekeyShift(['a', 'b'], ['x', 'y'], 0, 1)).toBeNull();
  });
});

describe('identitiesOf：键变了仍认得同一首', () => {
  it('随机顺序切歌：刚播完的那首从正在播放变成已播放，键对不上、身份对得上，不平移', () => {
    const before = [played('a', 1), played('b', 2), current('x')];
    const after = [played('a', 1), played('b', 2), played('x', 3), current('y')];
    const keys = (items: CoverflowItem[]) => items.map((item) => item.key);
    expect(rekeyShift(keys(before), keys(after), 2, 3)).toBeNull();
    expect(rekeyShift(identitiesOf(before), identitiesOf(after), 2, 3)).toBe(0);
  });

  it('播放记录丢掉最早一首时，整串往前挪一只', () => {
    const before = [played('a', 1), played('b', 2), current('x')];
    const after = [played('b', 2), played('x', 3), current('y')];
    expect(rekeyShift(identitiesOf(before), identitiesOf(after), 2, 2)).toBe(-1);
  });

  it('同一首排了两次时各算一只', () => {
    const ids = identitiesOf([played('a', 1), played('b', 2), current('a')]);
    expect(new Set(ids).size).toBe(3);
  });
});
