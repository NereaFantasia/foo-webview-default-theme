import { expect, it } from 'vitest';
import { isNightlyPlugin, isNightlyVersion } from '../../../src/kit/nightlyVersion.ts';

it('只有第三段是日期加序号的才算每日构建', () => {
  expect(isNightlyVersion('0.5.2026123001')).toBe(true);
  for (const version of ['0.5.1', '0.5.20261230', '0.5.2026123001-rc.1', '0.5', ''])
    expect(isNightlyVersion(version)).toBe(false);
});

it('组件的每日构建带 -nightly 后缀，与主题的写法互不相认', () => {
  expect(isNightlyPlugin('2.5.0-nightly.2026123101')).toBe(true);
  expect(isNightlyVersion('2.5.0-nightly.2026123101')).toBe(false);
  for (const version of [
    '2.5.0',
    '2.5.2026123101',
    '2.5.0-nightly',
    '2.5.0-nightly.1',
    '2.5.0-rc.1',
  ])
    expect(isNightlyPlugin(version)).toBe(false);
});
