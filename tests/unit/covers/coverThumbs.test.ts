import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { startCoverThumbs } from '../../../src/covers/coverThumbs.ts';

const READ = 'a'.repeat(32);
const url = (name: string) => `fb2k://artwork/?path=${name}&type=front&maxSize=384`;
/** 等后台队列做完手上的一张 */
const settled = () => new Promise((resolve) => setTimeout(resolve, 20));
const local = (id: number) => `http://127.0.0.1:4321/covers/thumb/${String(id)}?k=${READ}`;

type Host = (url: string, init?: RequestInit) => Response;

function setup(options: { connected?: boolean; failed?: boolean; host?: Host } = {}) {
  const store = createStore();
  const port = atom<number | null>(options.connected === false ? null : 4321);
  const failed = atom(options.failed ?? false);
  /** 后端里存着的：键 → 编号与 ETag */
  const stored = new Map<string, { id: number; etag: string }>();
  let nextId = 1;
  const request = vi.fn(async (path: string, body?: unknown) => {
    const field = (key: string): unknown =>
      typeof body === 'object' && body !== null ? Reflect.get(body, key) : undefined;
    switch (path) {
      case '/covers/lookup': {
        const keys = field('keys');
        const hits = Array.isArray(keys)
          ? keys.flatMap((key) => {
              const hit = typeof key === 'string' ? stored.get(key) : undefined;
              return hit ? [{ key, ...hit }] : [];
            })
          : [];
        return { read: READ, hits };
      }
      case '/covers/put':
        stored.set(String(field('key')), { id: nextId++, etag: String(field('etag')) });
        return { success: true };
      case '/covers/drop':
        stored.delete(String(field('key')));
        return { success: true };
      case '/covers/stats':
        return { count: stored.size, bytes: stored.size * 3 };
      case '/covers/clear':
        stored.clear();
        return { success: true };
    }
    throw new Error(`没有 ${path}`);
  });
  const fetched: { url: string; etag: string | null }[] = [];
  const host: Host =
    options.host ??
    (() =>
      new Response(new Uint8Array([1, 2, 3]), {
        headers: { 'Content-Type': 'image/jpeg', ETag: '"v1"' },
      }));
  const thumbs = startCoverThumbs(
    store,
    { port, failed, request },
    {
      idle: () => Promise.resolve(),
      request: (target, init) => {
        fetched.push({ url: target, etag: new Headers(init?.headers).get('If-None-Match') });
        return Promise.resolve(host(target, init));
      },
    },
  );
  onTestFinished(() => thumbs.dispose());
  const lookups = () => request.mock.calls.filter(([path]) => path === '/covers/lookup').length;
  return { store, port, thumbs, stored, request, fetched, lookups };
}

describe('本地封面缩略图', () => {
  it('存着的答回环上的缩略图地址，没存的答原地址；同一轮的查询合成一次请求', async () => {
    const env = setup();
    env.stored.set(url('a'), { id: 7, etag: '"e"' });
    const answers = await Promise.all([env.thumbs.local(url('a')), env.thumbs.local(url('b'))]);
    expect(answers).toEqual([local(7), url('b')]);
    expect(env.lookups()).toBe(1);
  });

  it('不是宿主封面地址的、后端连不上的都答原地址，不发查询', async () => {
    const env = setup({ connected: false, failed: true });
    await expect(env.thumbs.local(url('a'))).resolves.toBe(url('a'));
    await expect(env.thumbs.local('https://example.com/a.jpg')).resolves.toBe(
      'https://example.com/a.jpg',
    );
    expect(env.request).not.toHaveBeenCalled();
  });

  it('后端还没连上时先等它，连上后再查', async () => {
    const env = setup({ connected: false });
    env.stored.set(url('a'), { id: 3, etag: '"e"' });
    const answer = env.thumbs.local(url('a'));
    await settled();
    env.store.set(env.port, 4321);
    await expect(answer).resolves.toBe(local(3));
  });

  it('显示过的宿主地址空闲时取一份连同 ETag 存下，下次查询就有；同一地址只排一次', async () => {
    const env = setup();
    await env.thumbs.local(url('a'));
    env.thumbs.keep(url('a'));
    env.thumbs.keep(url('a'));
    await vi.waitFor(() => expect(env.stored.has(url('a'))).toBe(true));
    expect(env.stored.get(url('a'))?.etag).toBe('"v1"');
    expect(env.fetched).toEqual([{ url: url('a'), etag: null }]);
    const put = env.request.mock.calls.find(([path]) => path === '/covers/put');
    expect(put?.[1]).toMatchObject({ type: 'image/jpeg', data: btoa('\x01\x02\x03') });
  });

  it('宿主答的不是图片或没有 ETag 时不存', async () => {
    const env = setup({
      host: (target) =>
        target === url('a')
          ? new Response('x', { headers: { 'Content-Type': 'text/plain', ETag: '"v"' } })
          : new Response(new Uint8Array([1]), { headers: { 'Content-Type': 'image/png' } }),
    });
    env.thumbs.keep(url('a'));
    env.thumbs.keep(url('b'));
    await vi.waitFor(() => expect(env.fetched).toHaveLength(2));
    await settled();
    expect(env.request.mock.calls.some(([path]) => path === '/covers/put')).toBe(false);
  });

  it('用到缓存后带 ETag 问一次宿主：没变不动，同一地址本次启动不再问', async () => {
    const env = setup({ host: () => new Response(null, { status: 304 }) });
    env.stored.set(url('a'), { id: 1, etag: '"e"' });
    await env.thumbs.local(url('a'));
    await vi.waitFor(() => expect(env.fetched).toEqual([{ url: url('a'), etag: '"e"' }]));
    await env.thumbs.local(url('a'));
    await settled();
    expect(env.fetched).toHaveLength(1);
    expect(env.stored.get(url('a'))?.id).toBe(1);
  });

  it('宿主那边的图换了：存新的、通知订阅方，再查答新编号', async () => {
    const env = setup({
      host: () =>
        new Response(new Uint8Array([9]), {
          headers: { 'Content-Type': 'image/jpeg', ETag: '"v2"' },
        }),
    });
    env.stored.set(url('a'), { id: 50, etag: '"v1"' });
    const changed = vi.fn();
    env.thumbs.subscribe(changed);
    await env.thumbs.local(url('a'));
    await vi.waitFor(() => expect(changed).toHaveBeenCalledWith(url('a')));
    expect(env.stored.get(url('a'))?.etag).toBe('"v2"');
    await expect(env.thumbs.local(url('a'))).resolves.toBe(local(1));
  });

  it('宿主那边的图没了：删掉并通知，再查答原地址', async () => {
    const env = setup({ host: () => new Response(null, { status: 404 }) });
    env.stored.set(url('a'), { id: 5, etag: '"v1"' });
    const changed = vi.fn();
    env.thumbs.subscribe(changed);
    await env.thumbs.local(url('a'));
    await vi.waitFor(() => expect(changed).toHaveBeenCalledWith(url('a')));
    expect(env.stored.has(url('a'))).toBe(false);
    await expect(env.thumbs.local(url('a'))).resolves.toBe(url('a'));
  });

  it('缩略图读不出时丢掉记下的这一条，再问时重新查询', async () => {
    const env = setup({ host: () => new Response(null, { status: 304 }) });
    env.stored.set(url('a'), { id: 2, etag: '"e"' });
    await env.thumbs.local(url('a'));
    env.thumbs.forget(url('a'));
    env.stored.delete(url('a'));
    await expect(env.thumbs.local(url('a'))).resolves.toBe(url('a'));
    expect(env.lookups()).toBe(2);
  });

  it('清空后答过缩略图的各张都通知订阅方，再查答原地址；显示过的照常再存一份', async () => {
    const env = setup({ host: () => new Response(null, { status: 304 }) });
    env.stored.set(url('a'), { id: 4, etag: '"e"' });
    await expect(env.thumbs.usage()).resolves.toEqual({ count: 1, bytes: 3 });
    await env.thumbs.local(url('a'));
    await vi.waitFor(() => expect(env.fetched).toHaveLength(1));
    const changed = vi.fn();
    env.thumbs.subscribe(changed);
    await env.thumbs.clear();
    expect(changed).toHaveBeenCalledWith(url('a'));
    await expect(env.thumbs.usage()).resolves.toEqual({ count: 0, bytes: 0 });
    await expect(env.thumbs.local(url('a'))).resolves.toBe(url('a'));
    env.thumbs.keep(url('a'));
    await vi.waitFor(() => expect(env.fetched).toHaveLength(2));
    expect(env.fetched[1]).toEqual({ url: url('a'), etag: null });
  });
});
