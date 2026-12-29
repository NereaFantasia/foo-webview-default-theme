import { describe, expect, it } from 'vitest';
import {
  RELEASE_VIEW_CODEC,
  type ReleaseView,
} from '../../../../src/library/online/useArtistReleases.ts';

describe('RELEASE_VIEW_CODEC', () => {
  it('查找、排序与筛选写成 JSON 后能读回，认不出的排序字段作废', () => {
    const view: ReleaseView = {
      query: 'live',
      sort: { field: 'name', descending: false },
      kinds: new Set(['ep']),
      versions: new Set(['live', 'demo']),
    };
    const saved = JSON.parse(JSON.stringify(RELEASE_VIEW_CODEC.encode(view)));
    expect(RELEASE_VIEW_CODEC.decode(saved)).toEqual(view);
    expect(
      RELEASE_VIEW_CODEC.decode({ ...saved, sort: { field: 'retired', descending: true } }),
    ).toBeUndefined();
    expect(RELEASE_VIEW_CODEC.decode(undefined)).toBeUndefined();
  });
});
