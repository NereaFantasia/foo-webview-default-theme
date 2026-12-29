import { describe, expect, it } from 'vitest';
import {
  ONLINE_FILTER_CODEC,
  type OnlineFilterView,
} from '../../../../../src/library/search/online/useOnlineFilter.ts';

describe('ONLINE_FILTER_CODEC', () => {
  it('字段与筛选条件写成 JSON 后能读回，认不出的取值去掉', () => {
    const view: OnlineFilterView = {
      scope: 'artist',
      filter: {
        presets: new Set(['lossless']),
        facets: { artist: new Set(['Massive Attack']), album: new Set(), quality: new Set() },
      },
    };
    const saved = JSON.parse(JSON.stringify(ONLINE_FILTER_CODEC.encode(view)));
    expect(ONLINE_FILTER_CODEC.decode(saved)).toEqual(view);
    expect(ONLINE_FILTER_CODEC.decode({ ...saved, presets: ['lossless', 'retired'] })).toEqual(
      view,
    );
    expect(ONLINE_FILTER_CODEC.decode({ ...saved, scope: 'retired' })).toBeUndefined();
    expect(ONLINE_FILTER_CODEC.decode(null)).toBeUndefined();
  });
});
