import { expect, it } from 'vitest';
import { isNightlyVersion } from '../../../src/kit/nightlyVersion.ts';

it('只有第三段是日期加序号的才算每日构建', () => {
  expect(isNightlyVersion('0.5.2026123001')).toBe(true);
  for (const version of ['0.5.1', '0.5.20261230', '0.5.2026123001-rc.1', '0.5', ''])
    expect(isNightlyVersion(version)).toBe(false);
});
