import { describe, expect, it } from 'vitest';
import { readMusicUninstallResult } from '../../../src/server/musicUninstall.ts';

describe('readMusicUninstallResult', () => {
  it('收下做完与停在某一步两种结果', () => {
    expect(readMusicUninstallResult({ failed: null, restart: true })).toEqual({
      failed: null,
      restart: true,
    });
    expect(readMusicUninstallResult({ failed: 'files', restart: false })).toEqual({
      failed: 'files',
      restart: false,
    });
  });

  it('认不出的步骤或缺字段时不收', () => {
    for (const value of [
      { failed: 'queue', restart: false },
      { failed: null },
      { restart: false },
      null,
      'ok',
    ])
      expect(readMusicUninstallResult(value)).toBeNull();
  });
});
