import type { TrackCondition } from '../trackConditions.ts';
import type { TrackFilter } from '../trackFilter.ts';

// 筛选栏的星级与「未评分」。最低评分存成「评分不少于 N」的条件，与添加条件里写出来的是同一种；
// 「未评分」是预设。两者互斥，换选时整份替换

const STARS = /^[1-5]$/;
/** 预设「高评分」的查询是四星以上，与最低评分 4 相同 */
const HIGH_RATED = 4;

const isMinRating = (condition: TrackCondition) =>
  condition.field === 'rating' && condition.operator === 'atLeast' && STARS.test(condition.value);

/** 占用星级的那一条条件；它在星级里显示，不再列进其他条件 */
export function minRatingCondition(filter: TrackFilter): TrackCondition | undefined {
  return filter.conditions.find(isMinRating);
}

/** 此刻的最低评分，0 是没有设 */
export function minRatingOf(filter: TrackFilter): number {
  const condition = minRatingCondition(filter);
  if (condition) return Number(condition.value);
  return filter.presets.has('highRated') ? HIGH_RATED : 0;
}

/** 换一种评分筛选：1 到 5 是最低评分，0 是不按评分筛 */
export function withRating(filter: TrackFilter, rating: number | 'unrated'): TrackFilter {
  const presets = new Set(filter.presets);
  presets.delete('highRated');
  presets.delete('unrated');
  if (rating === 'unrated') presets.add('unrated');
  const conditions = filter.conditions.filter((condition) => !isMinRating(condition));
  if (typeof rating === 'number' && rating > 0)
    conditions.push({ field: 'rating', operator: 'atLeast', value: String(rating), end: '' });
  return { ...filter, presets, conditions };
}
