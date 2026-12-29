import { beforeEach, describe, expect, it } from 'vitest';
import {
  countCover,
  coverStatsText,
  resetCoverStats,
  sampleCoverLoad,
} from '../../../src/diagnostics/coverStats.ts';

beforeEach(resetCoverStats);

describe('coverStatsText', () => {
  it('什么都没记时没有这一行，报告里不出空的计数', () => {
    expect(coverStatsText()).toBeNull();
  });

  it('各类结果按固定次序写出，没出现的写 0；首次加载耗时给中位数与 90 分位', () => {
    countCover('denied');
    countCover('loaded');
    countCover('loaded');
    for (let ms = 1; ms <= 10; ms += 1) sampleCoverLoad(ms * 100);
    expect(coverStatsText()).toBe(
      '[covers] loaded=2 error=0 missing=0 denied=1 transient=0 gaveUp=0 thumbHit=0 ' +
        'firstLoad p50=500ms p90=900ms n=10',
    );
  });

  it('耗时只留最近的 500 个样本', () => {
    for (let at = 0; at < 600; at += 1) sampleCoverLoad(at < 100 ? 100000 : 1);
    expect(coverStatsText()).toMatch(/p90=1ms n=500$/);
  });
});
