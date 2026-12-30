import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkNodeRuntime } from '../../../src/server/runtimeCheck.ts';
import { installTemplateHost, TEMPLATE_DIRECTORY } from '../../fixtures/templateHost.ts';

const target = {
  directory: TEMPLATE_DIRECTORY,
  executable: 'node.exe',
  version: '24.16.0',
  arch: 'x64',
  sha256: 'a'.repeat(64),
};

afterEach(() => {
  vi.useRealTimers();
});

describe('Node 自检', () => {
  it.each([false, true])('环境污染为 %s 时按自检结果决定是否可用', async (environment) => {
    const env = installTemplateHost();
    env.host.answer('shell.spawn', (params) => {
      const args = params['args'];
      if (!Array.isArray(args) || typeof args[2] !== 'string') throw new Error('缺少结果路径');
      env.write(
        args[2].slice(TEMPLATE_DIRECTORY.length + 1).replaceAll('\\', '/'),
        JSON.stringify({
          ...target,
          platform: 'win32',
          environment,
        }),
      );
      return { success: true, processId: 345 };
    });
    const pending = checkNodeRuntime(env.host.fb, target, () => {});
    if (environment) await expect(pending).rejects.toThrow('NODE_OPTIONS 或 NODE_PATH');
    else await expect(pending).resolves.toBeUndefined();
  });

  it.each([
    ['宿主拉不起进程', false, '主题自带的 Node 未能启动'],
    ['进程没有写出自检结果', true, '主题自带的 Node 自检超时'],
  ])('%s时写明是主题自带的 Node，并提示检查安全软件', async (_scene, success, reason) => {
    vi.useFakeTimers();
    const env = installTemplateHost();
    env.host.answer('shell.spawn', () =>
      success
        ? { success, processId: 345 }
        : { success, error: 'CreateProcess failed', code: 'OPERATION_FAILED' },
    );
    const rejected = expect(checkNodeRuntime(env.host.fb, target, () => {})).rejects.toThrow(
      `${reason}，请检查安全软件的拦截记录`,
    );
    await vi.advanceTimersByTimeAsync(16000);
    await rejected;
  });
});
