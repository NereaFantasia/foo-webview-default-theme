import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { readProxySetting, type ProxySetting } from '../../src/server/networkProxyProtocol.ts';
import { PROXY_SETTING_FILE, startProxyControl } from '../proxySetting.ts';

const CUSTOM: ProxySetting = { mode: 'custom', url: '127.0.0.1:7890' };

async function stateDirectory(text?: string): Promise<{ state: string; path: string }> {
  const state = await mkdtemp(join(tmpdir(), 'theme-proxy-'));
  onTestFinished(() => rm(state, { recursive: true, force: true }));
  const path = join(state, PROXY_SETTING_FILE);
  if (text !== undefined) await writeFile(path, text);
  return { state, path };
}

async function control(state: string) {
  const used: ProxySetting[] = [];
  const started = await startProxyControl(state, async (setting) => {
    used.push(setting);
    return { use: async (next) => void used.push(next) };
  });
  return { ...started, used };
}

describe('网络代理设置', () => {
  it('保存后立即生效，下次启动照用', async () => {
    const { state } = await stateDirectory();
    const first = await control(state);
    expect(first.current()).toEqual({ mode: 'system', url: '' });
    await first.save(CUSTOM);
    expect(first.used.at(-1)).toEqual(CUSTOM);
    expect((await control(state)).used).toEqual([CUSTOM]);
  });

  it.each([
    ['不是 JSON', '{'],
    ['选了自定义而没有地址', '{"mode":"custom","url":""}'],
  ])('文件内容%s时跟随系统，文件不动', async (_, text) => {
    const { state, path } = await stateDirectory(text);
    expect((await control(state)).current().mode).toBe('system');
    expect(await readFile(path, 'utf8')).toBe(text);
  });

  it('读不出时跟随系统；写不进去时报错，原来的设置照用', async () => {
    const { state, path } = await stateDirectory();
    await mkdir(path);
    const started = await control(state);
    expect(started.current().mode).toBe('system');
    await expect(started.save(CUSTOM)).rejects.toThrow();
    expect(started.current().mode).toBe('system');
    expect(started.used).toHaveLength(1);
  });

  it('只收 HTTP 代理地址，换成其他方式时保留地址', () => {
    expect(readProxySetting(CUSTOM)).toEqual(CUSTOM);
    expect(readProxySetting({ mode: 'direct', url: '127.0.0.1:7890' })?.url).toBe('127.0.0.1:7890');
    for (const url of ['socks5://127.0.0.1:1080', 'http://', ''])
      expect(readProxySetting({ mode: 'custom', url }), url).toBeNull();
    expect(readProxySetting({ mode: 'other', url: '' })).toBeNull();
  });
});
