import { describe, expect, it } from 'vitest';
import {
  EMPTY_TRACK_FILTER,
  TRACK_FILTER_CODEC,
  type TrackFilter,
} from '../../../src/track/trackFilter.ts';

const FILTER: TrackFilter = {
  ...EMPTY_TRACK_FILTER,
  text: 'blue',
  presets: new Set(['lossless', 'highRated']),
  facets: { ...EMPTY_TRACK_FILTER.facets, genre: new Set(['Jazz']), decade: new Set(['1950s']) },
  conditions: [{ field: 'year', operator: 'between', value: '1950', end: '1959' }],
};

describe('筛选条件随刷新记录写出与读回', () => {
  it('集合写成数组，读回后与原来相同', () => {
    const text = JSON.stringify(TRACK_FILTER_CODEC.encode(FILTER));
    expect(TRACK_FILTER_CODEC.decode(JSON.parse(text))).toEqual(FILTER);
  });

  it('认不出的预设、分面值与条件逐项丢掉；搜索框输入认不出时整份不要', () => {
    const saved = JSON.parse(JSON.stringify(TRACK_FILTER_CODEC.encode(FILTER)));
    const decoded = TRACK_FILTER_CODEC.decode({
      ...saved,
      presets: ['lossless', 'retired'],
      facets: { ...saved.facets, artist: [1, 'Miles'] },
      conditions: [
        ...saved.conditions,
        { field: 'year', operator: 'contains', value: '1', end: '' },
        { field: 'mood', operator: 'is', value: 'x', end: '' },
      ],
    });
    expect(decoded?.presets).toEqual(new Set(['lossless']));
    expect(decoded?.facets.artist).toEqual(new Set(['Miles']));
    expect(decoded?.conditions).toEqual(FILTER.conditions);
    expect(TRACK_FILTER_CODEC.decode({ ...saved, mode: 'regex' })).toBeUndefined();
    expect(TRACK_FILTER_CODEC.decode(null)).toBeUndefined();
  });
});
