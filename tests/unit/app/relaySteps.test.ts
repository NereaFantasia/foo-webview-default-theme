import { describe, expect, it } from 'vitest';
import { relayFraction, relaySteps } from '../../../src/app/relaySteps.ts';
import { createTranslate } from '../../../src/i18n/translate.ts';
import { zhCN } from '../../../src/i18n/zhCN.ts';
import type { PluginUpdateStatus } from '../../../src/update/pluginUpdater.ts';
import type { RelayStage } from '../../../src/update/updateRelay.ts';
import type { UpdateStatus } from '../../../src/update/updater.ts';

const t = createTranslate(zhCN, {});
const IDLE: UpdateStatus = { phase: 'checking' };
const OFF: PluginUpdateStatus = { phase: 'off' };

function look(
  stage: RelayStage,
  theme: UpdateStatus = IDLE,
  component: PluginUpdateStatus = OFF,
  confirmed = false,
) {
  const relay = { phase: 'running', stage, target: '0.6.0', confirmed, done: [] } as const;
  const steps = relaySteps(t, relay, theme, component);
  return {
    labels: steps.map((step) => step.label),
    active: steps.find((step) => step.state === 'active')?.label,
    progress: steps.find((step) => step.progress)?.progress,
    fraction: relayFraction(steps),
  };
}

describe('遮罩里的更新步骤', () => {
  it('更新主题：依次检查、下载、安装、准备本地服务、重启，总进度只增不减', () => {
    const version = '0.6.0';
    const stages = [
      look('theme'),
      look('theme', { phase: 'downloading', version }),
      look('theme', { phase: 'downloading', version, progress: { done: 50, total: 100 } }),
      look('theme', { phase: 'installing', version, progress: { done: 1, total: 4 } }),
      look('theme', { phase: 'installing', version, backend: true }),
      look('theme', {
        phase: 'installing',
        version,
        backend: true,
        progress: { done: 11, total: 22 },
      }),
      look('restart', IDLE),
    ];
    expect(stages.map((item) => item.active)).toEqual([
      '检查更新',
      '下载主题 0.6.0',
      '下载主题 0.6.0',
      '安装主题文件',
      '准备本地服务',
      '准备本地服务',
      '重启 foobar2000',
    ]);
    const fractions = stages.map((item) => item.fraction);
    expect(fractions).toEqual([0, 0.2, 0.3, 0.45, 0.6, 0.7, 0.8]);
    expect(stages[2]?.progress).toEqual({ done: 50, total: 100 });
  });

  it('更新组件：下载、准备安装，退出时停在重启这一步', () => {
    const version = '2.5.0';
    expect(look('component').labels).toEqual([
      '检查更新',
      '下载组件',
      '准备安装组件',
      '重启 foobar2000',
    ]);
    expect(look('component', IDLE, { phase: 'downloading', version }).active).toBe(
      '下载组件 2.5.0',
    );
    expect(look('install', IDLE, { phase: 'preparing', version }).active).toBe('准备安装组件');
    expect(look('install', IDLE, { phase: 'restarting', version }).active).toBe('重启 foobar2000');
  });

  it('组件刚换完时先确认，确认后这一步仍列在最前面', () => {
    expect(look('confirm').active).toBe('确认新组件');
    const after = look('theme', { phase: 'downloading', version: '0.6.0' }, OFF, true);
    expect(after.labels[0]).toBe('确认新组件');
    expect(after.active).toBe('下载主题 0.6.0');
  });
});
