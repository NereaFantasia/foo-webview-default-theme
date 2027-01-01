import { describe, expect, it } from 'vitest';
import {
  componentAfterRestart,
  componentPart,
  modulePart,
  moduleUpdates,
  overviewHead,
  themePart,
  type ModuleUpdate,
  type OverviewInput,
} from '../../../src/app/updateOverview.ts';
import { createTranslate } from '../../../src/i18n/translate.ts';
import { zhCN } from '../../../src/i18n/zhCN.ts';
import type { NcmComponentState } from '../../../src/server/ncmComponent.ts';
import type { PluginTransactionStatus } from '../../../src/server/pluginProtocol.ts';
import type { PluginUpdateStatus } from '../../../src/update/pluginUpdater.ts';
import type { UpdateStatus } from '../../../src/update/updater.ts';

const IDLE: UpdateStatus = { phase: 'idle', checkedAt: Date.now(), failure: null, gaveUp: false };
const OFFERED = { version: '0.6.0', latest: '0.6.0', limit: null, pluginRange: null } as const;
const AVAILABLE: UpdateStatus = { ...OFFERED, phase: 'available' };
const READY: UpdateStatus = { ...OFFERED, phase: 'ready', notes: {} };
const NEEDS_COMPONENT: UpdateStatus = {
  phase: 'blocked',
  latest: '0.6.0',
  limit: 'plugin',
  pluginRange: '>=2.5.0',
};
const CURRENT: PluginUpdateStatus = { phase: 'current' };
const COMPONENT: PluginUpdateStatus = { phase: 'available', version: '2.5.0', sha256: 'a' };

const input = (
  theme: UpdateStatus,
  component: PluginUpdateStatus,
  modules: readonly ModuleUpdate[] = [],
): OverviewInput => ({
  t: createTranslate(zhCN, {}),
  locale: 'zh-CN',
  theme,
  component,
  block: null,
  modules,
});
const headOf = (...args: Parameters<typeof input>) => overviewHead(input(...args));
const transaction = (phase: PluginTransactionStatus['phase']): PluginUpdateStatus => ({
  phase: 'transaction',
  transaction: {
    id: 'a',
    nonce: 'b',
    sha256: 'c',
    directory: 'D:\\',
    version: '2.5.0',
    phase,
    releaseSha256: 'd',
    error: '启动确认超时',
    running: false,
    attempt: null,
  },
});

const PACKAGE = { version: '1.2.0', size: 4_000_000, unpackedSize: 9_000_000, licenses: ['MIT'] };
/** 网易云模块从 1.1.0 换到 1.2.0 时的状态 */
const moduleOf = (
  fields: Partial<NcmComponentState> = {},
  revert?: true,
): readonly ModuleUpdate[] => {
  const base = { package: PACKAGE, phase: 'missing', received: 0, failure: null } as const;
  const entry = { ...base, phase: 'installed', name: 'ncm', installed: '1.1.0' } as const;
  return moduleUpdates({
    status: 'ready',
    components: [
      { ...entry, update: { ...base, ...fields }, ...(revert && { revert }) },
      { ...entry, name: 'qq', update: null },
    ],
  });
};

describe('更新页顶部的状态', () => {
  it('主题与组件都有新版本时一次更新两项，只有一项时只更新那一项', () => {
    expect(headOf(AVAILABLE, COMPONENT)).toMatchObject({ title: '有 2 项更新', primary: 'all' });
    expect(headOf(NEEDS_COMPONENT, COMPONENT)).toMatchObject({ primary: 'all' });
    expect(headOf(AVAILABLE, CURRENT)).toMatchObject({ title: '有可用更新', primary: 'install' });
    expect(headOf(IDLE, COMPONENT)).toMatchObject({ title: '有可用更新', primary: 'component' });
  });

  it('主题要求的组件没有可装的版本时，去组件下载页', () => {
    expect(headOf(NEEDS_COMPONENT, CURRENT)).toMatchObject({
      line: '0.6.0 需要 foo_ui_webview2 2.5.0 或更高',
      primary: 'pluginPage',
    });
  });

  it('主题下好之后，还要更新组件时写明重启两次', () => {
    for (const component of [
      COMPONENT,
      { phase: 'blocked', reason: 'pending', version: '2.5.0' } as const,
    ]) {
      expect(componentAfterRestart(component)).toBe(true);
      expect(headOf(READY, component)).toMatchObject({
        line: 'foobar2000 将重启 2 次，更新完成前无法播放',
        primary: 'restart',
      });
      expect(componentPart(input(READY, component))).toEqual({ to: '2.5.0', state: '待重启' });
    }
    const settled = { phase: 'blocked', reason: 'pending' } as const;
    expect(componentAfterRestart(settled)).toBe(false);
    expect(headOf(READY, settled).line).toBe('0.6.0 已下载，重启 foobar2000 后生效');
  });

  it('正在用每日构建时可以换回正式版，不写成有更新；组件还没有可换回的版本时先等', () => {
    const waiting: UpdateStatus = {
      phase: 'blocked',
      latest: '0.5.2',
      limit: 'plugin',
      pluginRange: null,
      rollback: true,
    };
    const component: PluginUpdateStatus = { ...COMPONENT, version: '2.4.0', rollback: true };
    expect(headOf(waiting, component)).toMatchObject({
      title: '正在使用每日构建',
      line: '可换回正式版 0.5.2',
      primary: 'rollback',
    });
    expect(componentAfterRestart(component)).toBe(false);
    const alone = headOf(waiting, CURRENT);
    expect(alone.line).toBe('安装正式版 0.5.2 前，请先安装正式版组件');
    expect(alone.primary).toBeUndefined();
  });

  it('组件退回旧版后不提供重装同一版，留着恢复文件的入口', () => {
    const head = headOf(IDLE, transaction('rolledBack'));
    expect(head).toMatchObject({ tone: 'error', title: '组件未能更新' });
    expect(head.primary).toBeUndefined();
    expect(head.others).toEqual(['recovery', 'check']);
    expect(componentPart(input(IDLE, transaction('rolledBack')))).toMatchObject({
      error: true,
      detail: '启动确认超时',
    });
    expect(headOf(IDLE, transaction('needsRepair'))).toMatchObject({ others: ['recovery'] });
    expect(headOf(IDLE, transaction('committed')).title).toBe('已是最新版本');
  });

  it('组件没装成但还可以再试时给出「重启安装」；主题有新版本时先更新主题', () => {
    const failed: PluginUpdateStatus = { ...COMPONENT, failure: '执行器尚未确认本次安装' };
    expect(headOf(IDLE, failed)).toMatchObject({ tone: 'error', primary: 'component' });
    expect(headOf(AVAILABLE, failed)).toMatchObject({ title: '有可用更新', primary: 'install' });
    expect(componentAfterRestart(failed)).toBe(false);
  });

  it('检查失败写出原因，没有检查过时不写成最新', () => {
    expect(headOf({ ...IDLE, failure: 'offline' }, { phase: 'off' })).toMatchObject({
      tone: 'error',
      line: '无法连接更新服务器',
      others: ['check'],
    });
    const never: UpdateStatus = { ...IDLE, checkedAt: null };
    expect(headOf(never, { phase: 'off' }).title).toBe('尚未检查更新');
    expect(themePart(input(never, { phase: 'off' }))).toEqual({});
  });

  it('在线音乐模块有新版本时算进更新的项数，只有它时只下载模块', () => {
    const modules = moduleOf();
    expect(modules.map(({ name, from }) => [name, from])).toEqual([['ncm', '1.1.0']]);
    expect(headOf(IDLE, CURRENT, modules)).toMatchObject({
      title: '有可用更新',
      primary: 'modules',
    });
    expect(headOf(AVAILABLE, COMPONENT, modules)).toMatchObject({
      title: '有 3 项更新',
      primary: 'all',
    });
    expect(modules.map((module) => modulePart(input(IDLE, CURRENT), module))).toEqual([
      { to: '1.2.0', state: '可更新' },
    ]);
  });

  it('模块下载时给出进度，下好后提醒重启，没下成时写出原因并可以再下', () => {
    const head = headOf(IDLE, CURRENT, moduleOf({ phase: 'downloading', received: 1_000_000 }));
    expect(head).toMatchObject({ busy: true, progress: { done: 1_000_000, total: 4_000_000 } });
    expect(headOf(IDLE, CURRENT, moduleOf({ phase: 'installed' }))).toMatchObject({
      line: '在线音乐模块已下载，重启 foobar2000 后生效',
      primary: 'restart',
    });
    const failed = moduleOf({ failure: 'download' });
    expect(headOf(IDLE, CURRENT, failed).primary).toBe('modules');
    expect(failed.map((module) => modulePart(input(IDLE, CURRENT), module).error)).toEqual([true]);
  });

  it('只剩模块还是每日构建时可以换回，不算有更新', () => {
    expect(headOf(IDLE, CURRENT, moduleOf({}, true))).toMatchObject({
      title: '正在使用每日构建',
      line: '可换回正式版模块',
      primary: 'rollback',
    });
  });

  it('下载时给出进度，期间不出按键', () => {
    const progress = { done: 1_500_000, total: 3_000_000 };
    const head = headOf({ phase: 'downloading', version: '0.6.0', progress }, COMPONENT);
    expect(head).toMatchObject({ title: '正在下载更新', busy: true, progress });
    expect(head.primary ?? head.others).toBeUndefined();
  });
});
