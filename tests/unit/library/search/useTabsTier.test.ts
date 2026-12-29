import { describe, expect, it } from 'vitest';
import { tabsRowTier } from '../../../../src/library/search/useTabsTier.ts';

const NEEDS = { labelled: 200, icons: 80 };

describe('页签与命令同一行时的档位', () => {
  it('按页签实际占的宽度定：放得下带文字的键、只放得下图标键、都放不下', () => {
    expect(tabsRowTier(700, 480, NEEDS)).toBe('wide');
    expect(tabsRowTier(695, 480, NEEDS)).toBe('medium');
    expect(tabsRowTier(576, 480, NEEDS)).toBe('medium');
    expect(tabsRowTier(575, 480, NEEDS)).toBe('narrow');
  });

  it('同样的行宽，页签因语言或个数变宽时先收命令的文字', () => {
    expect(tabsRowTier(700, 520, NEEDS)).toBe('medium');
  });

  it('还没量到宽度时按宽档画', () => {
    expect(tabsRowTier(null, null, NEEDS)).toBe('wide');
    expect(tabsRowTier(300, null, NEEDS)).toBe('wide');
  });
});
