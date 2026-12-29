import { describe, expect, it } from 'vitest';
import { minRatingOf, withRating } from '../../../../src/track/filter-pane/ratingFilter.ts';
import { EMPTY_TRACK_FILTER, trackQueryOf } from '../../../../src/track/trackFilter.ts';

const queryOf = (filter: typeof EMPTY_TRACK_FILTER) => trackQueryOf(filter, 'all').query;

describe('筛选栏的评分', () => {
  it('星级按最低评分筛，换一颗整份替换，0 是不筛', () => {
    const four = withRating(EMPTY_TRACK_FILTER, 4);
    expect(queryOf(four)).toBe('%rating% GREATER 3');
    const two = withRating(four, 2);
    expect(minRatingOf(two)).toBe(2);
    expect(queryOf(two)).toBe('%rating% GREATER 1');
    expect(queryOf(withRating(two, 0))).toBe('ALL');
  });

  it('与「未评分」互斥，别的条件不动', () => {
    const year = { field: 'year', operator: 'is', value: '1994', end: '' } as const;
    const unrated = withRating(
      withRating({ ...EMPTY_TRACK_FILTER, conditions: [year] }, 5),
      'unrated',
    );
    expect(minRatingOf(unrated)).toBe(0);
    expect([...unrated.presets]).toEqual(['unrated']);
    expect(unrated.conditions).toEqual([year]);
    expect([...withRating(unrated, 3).presets]).toEqual([]);
  });

  it('旧快照里的「高评分」显示成四星，取消时一并去掉', () => {
    const saved = { ...EMPTY_TRACK_FILTER, presets: new Set(['highRated'] as const) };
    expect(minRatingOf(saved)).toBe(4);
    expect(queryOf(withRating(saved, 0))).toBe('ALL');
  });
});
