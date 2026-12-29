import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  diagnosticsOf,
  diagnosticText,
  REQUIRED_HOST_VERSION,
  versionAtLeast,
} from '../../../src/host/hostInfo.ts';
import { isRecord } from '../../fixtures/hostAnswers.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

describe('diagnosticText', () => {
  it('两行：fb2k 的版本与构建，组件的版本；组件低于下限时带上要求；不带 profile 路径', async () => {
    const host = installFakeHost();
    host.answer('config.getVersionInfo', {
      success: true,
      version: 'foobar2000 v2.24.1',
      foobar2000: 'foobar2000 v2.24.1',
      versionFull: 'foobar2000',
      is64bit: false,
      isPortable: false,
      profilePath: 'C:/Users/someone/AppData/Roaming/foobar2000-v2',
      plugin: { name: 'foo_ui_webview2', version: '1.12.3' },
    });
    const answer = await host.fb.config.getVersionInfo();
    if (answer.success === false) throw new Error('替身应答错了');
    const text = diagnosticText(diagnosticsOf(answer));
    expect(text).toBe(
      [
        'foobar2000 v2.24.1 (32-bit)',
        `foo_ui_webview2 1.12.3 (requires ${REQUIRED_HOST_VERSION} or later)`,
      ].join('\n'),
    );
    expect(text).not.toContain('AppData');
  });

  it('组件版本刚好达标或更高时不写下限', () => {
    const base = {
      foobar2000: 'foobar2000 v2.25',
      is64bit: true,
      isPortable: false,
      pluginName: 'foo_ui_webview2',
    };
    for (const pluginVersion of [REQUIRED_HOST_VERSION, '99.0.0'])
      expect(diagnosticText({ ...base, pluginVersion }).split('\n')[1]).toBe(
        `foo_ui_webview2 ${pluginVersion}`,
      );
    expect(diagnosticText({ ...base, pluginVersion: 'dev' }).split('\n')[1]).toBe(
      `foo_ui_webview2 dev (requires ${REQUIRED_HOST_VERSION} or later)`,
    );
  });
});

describe('versionAtLeast', () => {
  it('按点分的各段数字比，缺的段按 0，后缀不看', () => {
    expect(versionAtLeast('1.14.0', '1.14.0')).toBe(true);
    expect(versionAtLeast('1.14.1', '1.14.0')).toBe(true);
    expect(versionAtLeast('1.15', '1.14.9')).toBe(true);
    expect(versionAtLeast('2.0.0-beta', '1.14.0')).toBe(true);
    expect(versionAtLeast('1.13.9', '1.14.0')).toBe(false);
    expect(versionAtLeast('1.9.0', '1.14.0')).toBe(false);
  });

  it('读不出版本号的当作不满足', () => {
    expect(versionAtLeast('', '1.14.0')).toBe(false);
    expect(versionAtLeast('dev', '1.14.0')).toBe(false);
  });

  it('要求的下限与 package.json 的 hostRequirements 是同一个数', () => {
    const manifest: unknown = JSON.parse(readFileSync('package.json', 'utf8'));
    const requirements = isRecord(manifest) ? manifest['hostRequirements'] : undefined;
    const range = isRecord(requirements) ? requirements['foo_ui_webview2'] : undefined;
    expect(range).toBe(`>=${REQUIRED_HOST_VERSION}`);
  });
});
