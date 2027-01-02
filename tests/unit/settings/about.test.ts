import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { countCover, resetCoverStats } from '../../../src/diagnostics/coverStats.ts';
import { log, resetEventLog } from '../../../src/diagnostics/eventLog.ts';
import { countMusicFailure, resetMusicStats } from '../../../src/diagnostics/musicStats.ts';
import {
  guideUrl,
  LICENSE_URL,
  musicServiceReport,
  runtimeLogReport,
  THEME_VERSION,
  uninstallChoices,
  versionReport,
  windowStateText,
} from '../../../src/settings/about.ts';
import { settingsEn } from '../../../src/i18n/settingsEn.ts';
import { settingsZhCN } from '../../../src/i18n/settingsZhCN.ts';
import { onlineEn } from '../../../src/i18n/onlineEn.ts';
import { onlineZhCN } from '../../../src/i18n/onlineZhCN.ts';
import type { UninstallStep } from '../../../src/playback/musicUninstall.ts';
import type { MusicStatus, MusicStreamFailure } from '../../../src/server/musicProtocol.ts';
import { musicStatusSources } from '../../fixtures/music.ts';
import { MUSIC_UNINSTALL_STEPS } from '../../../src/server/musicUninstall.ts';
import { isRecord } from '../../fixtures/hostAnswers.ts';

describe('about', () => {
  it('主题版本号与 package.json 的 version 是同一个数', () => {
    const manifest: unknown = JSON.parse(readFileSync('package.json', 'utf8'));
    expect(isRecord(manifest) ? manifest['version'] : undefined).toBe(THEME_VERSION);
  });

  it('智能过渡的说明链接对得上教程里的小节，每日构建打开自己那一版', () => {
    for (const [language, file, pack] of [
      ['zh-CN', 'GUIDE.zh-CN.md', settingsZhCN],
      ['en', 'GUIDE.md', settingsEn],
    ] as const) {
      const heading = pack['songTransitions.guideHeading'];
      expect(readFileSync(file, 'utf8').split(/\r?\n/)).toContain(`### ${heading}`);
      const anchor = encodeURIComponent(heading.toLowerCase());
      expect(guideUrl(language, heading, '0.5.2')).toMatch(`/blob/main/${file}#${anchor}`);
      expect(guideUrl(language, heading, '0.5.2027010201')).toMatch(`/blob/nightly/${file}#`);
    }
  });

  it('升级后的显示和复制信息使用新版本号', async () => {
    vi.resetModules();
    vi.doMock('../../../package.json', () => ({ default: { version: '0.1.1' } }));
    try {
      const next = await import('../../../src/settings/about.ts');
      expect(next.THEME_VERSION).toBe('0.1.1');
      expect(
        next.versionReport({
          foobar2000: 'foobar2000 v2.25',
          is64bit: false,
          isPortable: false,
          pluginName: 'foo_ui_webview2',
          pluginVersion: '2.4.0',
        }),
      ).toMatch(/^foo-webview-default-theme 0\.1\.1\n/);
    } finally {
      vi.doUnmock('../../../package.json');
      vi.resetModules();
    }
  });

  it('运行日志报告：读到宿主版本时头是版本信息，没读到时是主题版本与浏览器标识', () => {
    resetEventLog();
    log.error('error', 'start', { name: 'TypeError' });
    const diagnostics = {
      foobar2000: 'foobar2000 v2.25',
      is64bit: true,
      isPortable: false,
      pluginName: 'foo_ui_webview2',
      pluginVersion: '2.4.0',
    };
    const full = runtimeLogReport(diagnostics);
    expect(full.startsWith(versionReport(diagnostics))).toBe(true);
    expect(full).toContain('error   start name=TypeError');
    const bare = runtimeLogReport(null);
    expect(bare).toMatch(new RegExp(`^foo-webview-default-theme ${THEME_VERSION}\nuser agent: `));
    expect(bare).toContain('error   start name=TypeError');
    resetEventLog();
  });

  it('窗口现状一行：视口、取整的像素比、深浅、语言与 Edge 内核主版本', () => {
    const snapshot = {
      width: 1280,
      height: 720,
      ratio: 1.2500000298,
      scheme: 'dark',
      locale: 'zh-CN',
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.2849.80',
    };
    expect(windowStateText(snapshot)).toBe(
      '[state] viewport=1280x720@1.25 scheme=dark locale=zh-CN runtime=Edge 130',
    );
    expect(windowStateText({ ...snapshot, ratio: 2, userAgent: 'Mozilla/5.0 Firefox/130.0' })).toBe(
      '[state] viewport=1280x720@2 scheme=dark locale=zh-CN',
    );
  });

  it('运行日志报告带现状行时，它紧跟在头的后面、日志的前面', () => {
    resetEventLog();
    const state = '[state] viewport=1x1@1 scheme=light locale=en';
    const text = runtimeLogReport(null, state);
    const lines = text.split('\n');
    expect(lines[0]).toBe(`foo-webview-default-theme ${THEME_VERSION}`);
    expect(lines[2]).toBe(state);
    expect(lines[3]).toBe('');
    expect(lines[4]).toMatch(/^\[log\] 0 entries/);
    resetEventLog();
  });

  it('加载过封面时，封面计数一行跟在现状行后面，装配给的各行再在它后面', () => {
    resetEventLog();
    resetCoverStats();
    countCover('denied');
    const lines = runtimeLogReport(null, '[state] viewport=1x1@1', [
      '[library] a',
      '[backend log] b',
    ]).split('\n');
    expect(lines[3]).toMatch(/^\[covers\] loaded=0 error=0 missing=0 denied=1 /);
    expect(lines.slice(4, 7)).toEqual(['[library] a', '[backend log] b', '']);
    resetCoverStats();
  });

  it('许可全文的网址是 https', () => {
    expect(new URL(LICENSE_URL).protocol).toBe('https:');
  });

  it('复制的文字：第一行是主题版本，后面是 foobar2000 与组件的诊断信息', () => {
    const report = versionReport({
      foobar2000: 'foobar2000 v2.25',
      is64bit: false,
      isPortable: false,
      pluginName: 'foo_ui_webview2',
      pluginVersion: '2.4.0',
    });
    expect(report.split('\n')).toEqual([
      `foo-webview-default-theme ${THEME_VERSION}`,
      'foobar2000 v2.25 (32-bit)',
      'foo_ui_webview2 2.4.0',
    ]);
  });

  it('在线音乐服务复制的文字：后端、网易云、配了才有的 lxserver 与最近一次失败，不含地址、昵称与令牌', () => {
    const music: MusicStatus = {
      platforms: ['wy', 'tx', 'kw'],
      sources: musicStatusSources(['wy', 'tx', 'kw'], { nickname: '某人', vip: true }),
      ncm: 'loaded',
      lx: 'ready',
      lxServer: { url: 'http://192.168.1.2:9527', username: 'lxuser', hasToken: true },
      lxHosted: false,
      unblock: false,
    };
    const report = musicServiceReport({
      port: 52817,
      health: { version: '0.3.0', runtime: '24.21.0' },
      music,
      versions: { ncm: '4.41.1' },
      lastFailure: {
        seq: 1,
        ref: { platform: 'wy', id: '64317' },
        code: 'membership-required',
        at: Date.UTC(2026, 9, 18, 12),
      },
    });
    expect(report.split('\n')).toEqual([
      'backend: connected 127.0.0.1:52817, 0.3.0, Node 24.21.0',
      'netease: loaded 4.41.1, signed in, unblock off',
      'lxserver: ready, platforms tx kw',
      'last failure: wy:64317 membership-required 2026-10-18T12:00:00.000Z',
    ]);
    expect(report).not.toMatch(/192\.168|某人|lxuser/);
    // 来源包提供的平台各占一行，写包名、平台与登录与否，不写昵称
    const [netease, qq] = musicStatusSources(['wy', 'tx'], { nickname: '某人', vip: true });
    const packaged = musicServiceReport({
      port: 52817,
      health: null,
      music: {
        ...music,
        platforms: ['wy', 'tx'],
        sources: [netease, { ...qq, module: 'qq', account: { nickname: '某人', vip: false } }],
        lx: 'unconfigured',
        lxServer: null,
      },
      versions: {},
      lastFailure: null,
    });
    expect(packaged.split('\n').slice(1)).toEqual([
      'netease: loaded, signed in, unblock off',
      'qq: tx, signed in',
    ]);
    expect(packaged).not.toMatch(/某人/);
    expect(
      musicServiceReport({
        port: null,
        health: null,
        music: null,
        versions: {},
        lastFailure: null,
      }),
    ).toBe('backend: not connected');
    expect(
      musicServiceReport({
        port: 52817,
        health: null,
        music: {
          ...music,
          lx: 'unconfigured',
          lxServer: null,
          sources: musicStatusSources(['wy']),
          ncm: 'missing',
        },
        versions: {},
        lastFailure: null,
      }).split('\n'),
    ).toEqual(['backend: connected 127.0.0.1:52817', 'netease: missing, signed out, unblock off']);
  });

  it('在线音乐服务的复制文本按平台与错误码统计播放失败，再写页面请求的失败次数', () => {
    resetMusicStats();
    countMusicFailure('search', 'wy', 'timeout');
    type Platform = MusicStreamFailure['ref']['platform'];
    const failure = (platform: Platform, code: MusicStreamFailure['code'], seq: number) => ({
      seq,
      ref: { platform, id: String(seq) },
      code,
      at: 0,
    });
    const lines = musicServiceReport({
      port: null,
      health: null,
      music: null,
      versions: {},
      lastFailure: null,
      failures: [
        failure('wy', 'unplayable', 1),
        failure('kg', 'track-missing', 2),
        failure('wy', 'unplayable', 3),
      ],
    }).split('\n');
    expect(lines.slice(1)).toEqual([
      'stream failures: wy:unplayable=2 kg:track-missing=1',
      'request failures: search:wy:timeout=1',
    ]);
    resetMusicStats();
  });
});

describe('卸载对话框', () => {
  it('包提供的平台上有收藏时才问要不要删收藏，lxserver 有导入的音源时才问要不要删音源', () => {
    expect(uninstallChoices('ncm', 3, 2)).toEqual({ favorites: true, sources: false });
    expect(uninstallChoices('qq', 0, 2)).toEqual({ favorites: false, sources: false });
    expect(uninstallChoices('lxserver', 3, 2)).toEqual({ favorites: true, sources: true });
    expect(uninstallChoices('lxserver', 0, 0)).toEqual({ favorites: false, sources: false });
  });

  it('停在哪一步就写哪一步的原因，各步的原因互不相同', () => {
    const steps: readonly UninstallStep[] = ['queue', ...MUSIC_UNINSTALL_STEPS, 'restart'];
    for (const pack of [onlineZhCN, onlineEn]) {
      const texts = steps.map((step) => pack[`online.uninstallFailed.${step}`]);
      expect(new Set(texts).size).toBe(steps.length);
    }
  });
});
