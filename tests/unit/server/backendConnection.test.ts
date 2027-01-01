import { randomUUID } from 'node:crypto';
import { createStore } from 'jotai/vanilla';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { startBackendConnection } from '../../../src/server/backendConnection.ts';
import type { BackendDescriptor } from '../../../src/server/backendProtocol.ts';
import { startDownloadDetails } from '../../../src/server/downloadDetails.ts';
import { readMusicAbout } from '../../../src/server/musicFacts.ts';
import { installTemplateHost, TEMPLATE_DIRECTORY } from '../../fixtures/templateHost.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function setup() {
  const env = installTemplateHost();
  const store = createStore();
  const target = {
    directory: TEMPLATE_DIRECTORY,
    executable: `${TEMPLATE_DIRECTORY}\\rt\\node.exe`,
    entry: `${TEMPLATE_DIRECTORY}\\be\\server.cjs`,
    version: '0.1.5',
    installId: randomUUID(),
    sessionId: randomUUID(),
    runtimeVersion: '24.16.0',
    runtimeArch: 'x64',
  };
  let descriptor: BackendDescriptor & typeof target = {
    protocol: 1,
    ...target,
    launchId: randomUUID(),
    pid: 123,
    port: 12345,
    token: 'a'.repeat(64),
  };
  const path = `state/backend-${target.sessionId}.json`;
  const write = () => env.write(path, JSON.stringify(descriptor));
  env.host.answer('shell.spawn', (params) => {
    const args = params['args'];
    if (!Array.isArray(args)) throw new Error('缺少启动参数');
    descriptor = { ...descriptor, launchId: String(args[args.indexOf('--launch-id') + 1]) };
    write();
    env.write(`state/backend-run-${descriptor.launchId}.json`, JSON.stringify(descriptor));
    return { success: true, processId: 123 };
  });
  const fetcher = vi.fn<typeof fetch>(async () =>
    Response.json({
      ...descriptor,
      runtime: target.runtimeVersion,
      arch: target.runtimeArch,
    }),
  );
  vi.stubGlobal('fetch', fetcher);
  const service = startBackendConnection(store, env.host.fb);
  onTestFinished(() => service.dispose());
  return { ...env, store, target, service, write, fetcher, descriptor: () => descriptor };
}

/** 健康检查等满时限没有应答：进程还在，只是忙 */
const silent = () => new DOMException('等待超时', 'TimeoutError');
/** 端口连不上：进程已经不在 */
const refused = () => new TypeError('Failed to fetch');

describe('本地后端连接', () => {
  it('后端写出连接信息后几十毫秒内连上', async () => {
    vi.useFakeTimers();
    const env = setup();
    env.host.answer('shell.spawn', (params) => {
      const args = params['args'];
      if (!Array.isArray(args)) throw new Error('缺少启动参数');
      const launchId = String(args[args.indexOf('--launch-id') + 1]);
      const descriptor = { ...env.descriptor(), launchId };
      env.fetcher.mockImplementation(async () =>
        Response.json({
          ...descriptor,
          runtime: env.target.runtimeVersion,
          arch: env.target.runtimeArch,
        }),
      );
      const published = new TextEncoder().encode(JSON.stringify(descriptor));
      setTimeout(() => env.files.set(`state/backend-run-${launchId}.json`, published), 160);
      return { success: true, processId: 123 };
    });
    const pending = env.service.connect(env.target);
    await vi.advanceTimersByTimeAsync(200);
    expect(env.store.get(env.service.port)).toBe(env.descriptor().port);
    await pending;
  });

  it('取消一条请求不影响同连接上的其他请求，已取消信号不发送请求', async () => {
    const env = setup();
    await env.service.connect(env.target);
    const controller = new AbortController();
    env.fetcher.mockImplementation(async (url, options) => {
      if (String(url).endsWith('/plugin/status')) return Response.json({ available: true });
      const signal = options?.signal;
      if (!signal) throw new Error('缺少请求信号');
      return new Promise<Response>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    });
    const pending = env.service.request('/music/search', {}, { signal: controller.signal });
    const cancelled = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    controller.abort();
    await cancelled;
    await expect(env.service.request('/plugin/status')).resolves.toEqual({ available: true });
    const before = env.fetcher.mock.calls.length;
    await expect(
      env.service.request('/music/search', {}, { signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(env.fetcher.mock.calls).toHaveLength(before);
    expect(env.store.get(env.service.failed)).toBe(false);
  });

  it('单请求超时终止等待，不把整条连接标记为失败', async () => {
    const env = setup();
    await env.service.connect(env.target);
    env.fetcher.mockImplementationOnce(async (_url, options) => {
      const signal = options?.signal;
      if (!signal) throw new Error('缺少请求信号');
      return new Promise<Response>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    });
    await expect(env.service.request('/music/status', {}, { timeoutMs: 10 })).rejects.toMatchObject(
      { name: 'TimeoutError' },
    );
    expect(env.store.get(env.service.failed)).toBe(false);
    env.fetcher.mockResolvedValueOnce(Response.json({ available: true }));
    await expect(env.service.request('/plugin/status')).resolves.toEqual({ available: true });
  });

  it('HTTP 失败保留状态与结构化载荷，旧的字符串错误仍可读取', async () => {
    const env = setup();
    await env.service.connect(env.target);
    const body = {
      protocol: 1,
      success: false,
      error: { code: 'authentication', message: '音源服务需要认证' },
    };
    env.fetcher.mockResolvedValueOnce(Response.json(body, { status: 503 }));
    await expect(env.service.request('/music/search')).rejects.toMatchObject({
      status: 503,
      body,
      message: '本地后端请求失败',
    });
    env.fetcher.mockResolvedValueOnce(new Response(null, { status: 403 }));
    await expect(env.service.request('/music/status')).rejects.toMatchObject({
      status: 403,
      body: null,
    });
  });

  it('单次取消后丢弃已经进入正文读取的晚答', async () => {
    const env = setup();
    await env.service.connect(env.target);
    const controller = new AbortController();
    let release: (value: unknown) => void = () => {};
    const response = Response.json({});
    const reading = vi.spyOn(response, 'json').mockReturnValue(
      new Promise<unknown>((resolve) => {
        release = resolve;
      }),
    );
    env.fetcher.mockResolvedValueOnce(response);
    const pending = env.service.request('/music/status', {}, { signal: controller.signal });
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(reading).toHaveBeenCalled());
    controller.abort();
    release({ success: true });
    await rejected;
    expect(env.store.get(env.service.failed)).toBe(false);
  });

  it('手动后端经健康检查学到身份后照常收发；目标无效或探不到时答 false', async () => {
    const env = setup();
    const target = { port: env.descriptor().port, token: 'b'.repeat(64) };
    expect(await env.service.connectManual(target)).toBe(true);
    expect(env.store.get(env.service.port)).toBe(target.port);
    expect(env.store.get(env.service.health)).toMatchObject({
      version: '0.1.5',
      runtime: '24.16.0',
    });
    await expect(env.service.request('/plugin/status')).resolves.toBeDefined();
    expect(env.fetcher).toHaveBeenLastCalledWith(
      `http://127.0.0.1:${target.port}/plugin/status`,
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: `Bearer ${target.token}` }),
      }),
    );
    expect(await env.service.connectManual({ port: 0, token: target.token })).toBe(false);
    env.fetcher.mockRejectedValueOnce(new Error('连接失败'));
    expect(await env.service.connectManual({ port: target.port + 1, token: target.token })).toBe(
      false,
    );
    expect(env.store.get(env.service.port)).toBe(target.port);
  });

  it('有限请求使用当前连接令牌，失败应答不会冒充成功', async () => {
    const env = setup();
    await expect(env.service.request('/plugin/status')).rejects.toThrow('尚未连接');
    await env.service.connect(env.target);
    env.fetcher.mockResolvedValueOnce(Response.json({ success: true }));
    expect(await env.service.request('/plugin/cancel', { id: 'transaction' })).toEqual({
      success: true,
    });
    expect(env.fetcher).toHaveBeenLastCalledWith(
      `http://127.0.0.1:${env.descriptor().port}/plugin/cancel`,
      expect.objectContaining({
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.descriptor().token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ id: 'transaction' }),
      }),
    );
    env.fetcher.mockResolvedValueOnce(Response.json({ error: '执行器已结束' }, { status: 400 }));
    await expect(env.service.request('/plugin/authorize')).rejects.toThrow('执行器已结束');
    await expect(env.service.request('//untrusted')).rejects.toThrow('请求路径');
    env.service.dispose();
    await expect(env.service.request('/plugin/status')).rejects.toThrow('已释放');
  });

  it('已下载曲目能经本地连接保存和读回单曲页的附带资料', async () => {
    const env = setup();
    await env.service.connect(env.target);
    const client = startDownloadDetails(env.service);
    const base = `http://127.0.0.1:${env.descriptor().port}/download-details`;
    const ref = { platform: 'am', id: '10' } as const;
    const details = { about: readMusicAbout({ bpm: 120, locale: 'en' }), facts: null };
    let saved: typeof details | null = null;
    env.fetcher.mockImplementation(async (url, options) => {
      expect(options?.method).toBe('POST');
      const body: unknown = JSON.parse(String(options?.body));
      if (String(url) === `${base}/put`) {
        expect(body).toEqual({ ref, details });
        saved = details;
        return Response.json({ success: true });
      }
      expect(String(url)).toBe(`${base}/get`);
      expect(body).toEqual({ ref });
      return Response.json({ details: saved });
    });
    await client.put(ref, details);
    await expect(client.get(ref)).resolves.toEqual(details);
  });

  it.each([
    '/-download-details/get',
    '/download--details/get',
    '/download-details//put',
    '/download-details/../music/status',
    '/download-details/get?ref=am',
    '/download-details%2Fget',
  ])('服务名允许连字符时仍拒绝畸形路径 %s', async (path) => {
    const env = setup();
    await env.service.connect(env.target);
    await expect(env.service.request(path)).rejects.toThrow('请求路径');
  });

  it('Apple Music 双重认证能将会话标识和带前导零的验证码发给后端', async () => {
    const env = setup();
    await env.service.connect(env.target);
    const path = '/music/apple-login-2fa';
    const input = { loginId: 'login-1', code: '012345' };
    const reply = {
      protocol: 1,
      success: true,
      data: { status: 'signed-in', profile: { storefront: 'us' } },
    };
    env.fetcher.mockResolvedValueOnce(Response.json(reply));
    await expect(env.service.request(path, input)).resolves.toEqual(reply);
    expect(env.fetcher).toHaveBeenCalledWith(
      `http://127.0.0.1:${env.descriptor().port}${path}`,
      expect.objectContaining({ method: 'POST', body: JSON.stringify(input) }),
    );
  });

  it.each([
    '/music/2fa',
    `/music/${'a'.repeat(40)}2`,
    '/music/apple-login-2fa?extra=1',
    '/music/apple-login-2fa#extra',
    '/music/../apple-login-2fa',
    '/music/apple-login-2fa/extra',
    '/plugin/login-2fa',
  ])('路径含数字且不符合音乐来源包的路由规则时拒绝发送请求 %s', async (path) => {
    const env = setup();
    await env.service.connect(env.target);
    await expect(env.service.request(path)).rejects.toThrow('请求路径');
  });

  it.each(['释放', '重连'])('读取应答期间%s后不交回旧连接结果', async (action) => {
    const env = setup();
    await env.service.connect(env.target);
    let release: (value: unknown) => void = () => {};
    const body = new Promise<unknown>((resolve) => {
      release = resolve;
    });
    const response = Response.json({});
    const reading = vi.spyOn(response, 'json').mockReturnValue(body);
    env.fetcher.mockResolvedValueOnce(response);
    const pending = env.service.request('/plugin/status');
    const rejected = expect(pending).rejects.toThrow(action === '释放' ? '已释放' : '已改变');
    await vi.waitFor(() => expect(reading).toHaveBeenCalled());
    if (action === '释放') env.service.dispose();
    else await env.service.connect(env.target);
    release({ success: true });
    await rejected;
  });

  it('同一目标并发连接共用启动，身份一致才就绪，释放写本进程停止标记；连着时记下健康应答', async () => {
    const env = setup();
    const [first, second] = await Promise.all([
      env.service.connect(env.target),
      env.service.connect(env.target),
    ]);
    expect(first).toEqual(second);
    expect(first).toMatchObject({ version: '0.1.5', pid: 123 });
    expect(first).not.toHaveProperty('token');
    expect(env.host.callsTo('shell.spawn')).toHaveLength(1);
    expect(env.store.get(env.service.port)).toBe(12345);
    expect(env.store.get(env.service.health)).toEqual(first);
    env.service.dispose();
    await vi.waitFor(() =>
      expect(env.text(`state/backend-stop-${first.launchId}.json`)).toBe('{}'),
    );
    await vi.waitFor(() => expect(env.store.get(env.service.port)).toBeNull());
    expect(env.store.get(env.service.health)).toBeNull();
  });

  it('复用健康的同一运行目录，不重复启动', async () => {
    const env = setup();
    env.write();
    const answer = await env.service.connect(env.target);
    expect(answer.launchId).toBe(env.descriptor().launchId);
    expect(env.host.callsTo('shell.spawn')).toHaveLength(0);
  });

  it('迟到的旧定位记录不会盖掉已经握手的启动身份', async () => {
    const env = setup();
    const first = await env.service.connect(env.target);
    env.files.set(
      `state/backend-${env.target.sessionId}.json`,
      new TextEncoder().encode(
        JSON.stringify({
          ...env.descriptor(),
          launchId: randomUUID(),
        }),
      ),
    );
    const again = await env.service.connect(env.target);
    expect(again.launchId).toBe(first.launchId);
    expect(env.host.callsTo('shell.spawn')).toHaveLength(1);
  });

  it('释放时启动尚未应答，迟到进程仍有自己的停止标记', async () => {
    const env = setup();
    const held = env.host.hold('shell.spawn');
    const pending = env.service.connect(env.target);
    const rejected = expect(pending).rejects.toThrow('释放');
    await vi.waitFor(() => expect(held.pending.length).toBe(1));
    env.service.dispose();
    held.release();
    await rejected;
    expect(env.text(`state/backend-stop-${env.descriptor().launchId}.json`)).toBe('{}');
    expect(env.store.get(env.service.failed)).toBe(false);
  });

  it('健康检查连续三次没答才算停了，中间答上一次就重新计数；重连后清除失败状态', async () => {
    vi.useFakeTimers();
    const env = setup();
    await env.service.connect(env.target);
    const miss = (times: number) => {
      for (let at = 0; at < times; at += 1) env.fetcher.mockRejectedValueOnce(silent());
    };
    miss(2);
    await vi.advanceTimersByTimeAsync(30000);
    expect(env.store.get(env.service.failed)).toBe(false);
    miss(3);
    await vi.advanceTimersByTimeAsync(20000);
    expect(env.store.get(env.service.failed)).toBe(false);
    await vi.advanceTimersByTimeAsync(10000);
    expect(env.store.get(env.service.failed)).toBe(true);
    await env.service.connect(env.target);
    expect(env.store.get(env.service.failed)).toBe(false);
  });

  it('判定中断后同一次启动的后端巡检又答上：撤销中断，请求照常发出', async () => {
    vi.useFakeTimers();
    const env = setup();
    await env.service.connect(env.target);
    for (let at = 0; at < 3; at += 1) env.fetcher.mockRejectedValueOnce(silent());
    await vi.advanceTimersByTimeAsync(30000);
    expect(env.store.get(env.service.failed)).toBe(true);
    await expect(env.service.request('/ping')).rejects.toThrow('本地后端尚未连接');
    await vi.advanceTimersByTimeAsync(10000);
    expect(env.store.get(env.service.failed)).toBe(false);
    await expect(env.service.request('/ping')).resolves.toMatchObject({ port: 12345 });
  });

  /** 宿主拉起过几次进程；`alive` 是现在活着的那一个的序号，更早的进程连不上 */
  function processes(env: ReturnType<typeof setup>) {
    const spawns = () => env.host.callsTo('shell.spawn').length;
    const state = { alive: spawns() };
    env.fetcher.mockImplementation(async () => {
      if (spawns() < state.alive) throw refused();
      return Response.json({
        ...env.descriptor(),
        runtime: env.target.runtimeVersion,
        arch: env.target.runtimeArch,
      });
    });
    return { spawns, exit: () => (state.alive = spawns() + 1) };
  }

  it('连续三次连不上才算进程不在了，自动再拉起一个；只是没应答时不拉起', async () => {
    vi.useFakeTimers();
    const env = setup();
    await env.service.connect(env.target);
    const { spawns, exit } = processes(env);
    for (let at = 0; at < 3; at += 1) env.fetcher.mockRejectedValueOnce(silent());
    await vi.advanceTimersByTimeAsync(30000);
    expect(env.store.get(env.service.failed)).toBe(true);
    expect(spawns()).toBe(1);
    await vi.advanceTimersByTimeAsync(10000);
    expect(env.store.get(env.service.failed)).toBe(false);
    exit();
    await vi.advanceTimersByTimeAsync(31000);
    expect(spawns()).toBe(2);
    expect(env.store.get(env.service.failed)).toBe(false);
    await expect(env.service.request('/ping')).resolves.toMatchObject({ port: 12345 });
  });

  it('进程反复退出时最多自动拉起三次，之后等用户重试', async () => {
    vi.useFakeTimers();
    const env = setup();
    await env.service.connect(env.target);
    const { spawns, exit } = processes(env);
    for (let round = 0; round < 4; round += 1) {
      exit();
      await vi.advanceTimersByTimeAsync(31000);
    }
    expect(spawns()).toBe(4);
    expect(env.store.get(env.service.failed)).toBe(true);
    await env.service.connect(env.target);
    expect(spawns()).toBe(5);
    expect(env.store.get(env.service.failed)).toBe(false);
  });

  it.each([
    ['什么都没写', '进程已创建，但没有写出启动标记，请检查安全软件的拦截记录'],
    ['只写了启动标记', '进程启动未完成'],
    ['写了连接信息但健康检查不通', '进程已启动，健康检查没有应答'],
  ] as const)('启动等满 15 秒仍连不上，报错写明后端停在哪一步：%s', async (scene, reason) => {
    vi.useFakeTimers();
    const env = setup();
    const put = (path: string, text: string) => env.files.set(path, new TextEncoder().encode(text));
    env.host.answer('shell.spawn', (params) => {
      const args = params['args'];
      if (!Array.isArray(args)) throw new Error('缺少启动参数');
      const launchId = String(args[args.indexOf('--launch-id') + 1]);
      if (scene === '只写了启动标记') put(`state/backend-start-${launchId}.json`, '{}');
      if (scene === '写了连接信息但健康检查不通')
        put(
          `state/backend-run-${launchId}.json`,
          JSON.stringify({ ...env.descriptor(), launchId }),
        );
      return { success: true, processId: 123 };
    });
    env.fetcher.mockRejectedValue(new Error('连接被拒绝'));
    const rejected = expect(env.service.connect(env.target)).rejects.toThrow(
      `本地后端连接超时：${reason}`,
    );
    await vi.advanceTimersByTimeAsync(16000);
    await rejected;
    expect(env.store.get(env.service.failed)).toBe(true);
  });
});
