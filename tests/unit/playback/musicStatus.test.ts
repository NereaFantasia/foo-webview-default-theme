import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it } from 'vitest';
import type { PrefStorage } from '../../../src/kit/localPref.ts';
import {
  downloadablePlatformsAtom,
  favorablePlatformsAtom,
  MUSIC_SOURCES_KEY,
  musicSourcesAtom,
  startMusicStatus,
} from '../../../src/playback/musicStatus.ts';
import type { MusicStatus } from '../../../src/server/musicProtocol.ts';
import { musicStatusSources } from '../../fixtures/music.ts';

const READY: MusicStatus = {
  platforms: ['wy'],
  sources: musicStatusSources(['wy']),
  ncm: 'loaded',
  lx: 'unconfigured',
  lxServer: null,
  lxHosted: false,
  unblock: false,
};

const NONE: MusicStatus = { ...READY, platforms: [], sources: [], ncm: 'missing' };

/** 每次 `status` 调用交出一个由测试决定何时答回的应答。偏好只记在 `saved` 里 */
function setup(reconnect: () => Promise<void> = async () => {}, saved = new Map<string, string>()) {
  const store = createStore();
  const port = atom<number | null>(null);
  const storage: PrefStorage = {
    getItem: (key) => saved.get(key) ?? null,
    setItem: (key, value) => void saved.set(key, value),
  };
  const replies: { resolve(value: MusicStatus): void; reject(error: Error): void }[] = [];
  const service = startMusicStatus(
    store,
    {
      status: () =>
        new Promise<MusicStatus>((resolve, reject) => {
          replies.push({ resolve, reject });
        }),
    },
    port,
    reconnect,
    storage,
  );
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  return { store, service, replies, flush, port, saved };
}

describe('musicStatus', () => {
  it('第一次读还没答回时是 unknown，从没读到过就失败时是 failed', async () => {
    const { store, service, replies, flush } = setup();
    expect(store.get(service.state)).toEqual({ status: 'unknown' });
    service.refresh();
    replies[0]?.reject(new Error('本地后端尚未连接'));
    await flush();
    expect(store.get(service.state)).toEqual({ status: 'failed' });
  });

  it('读到过之后再失败保留上一次的值', async () => {
    const { store, service, replies, flush } = setup();
    service.refresh();
    replies[0]?.resolve(READY);
    await flush();
    service.refresh();
    replies[1]?.reject(new Error('超时'));
    await flush();
    expect(store.get(service.state)).toEqual({ status: 'ready', music: READY });
  });

  it('写操作答回的状态盖过在途的读', async () => {
    const { store, service, replies, flush } = setup();
    service.refresh();
    service.apply({ ...READY, unblock: true });
    replies[0]?.resolve(READY);
    await flush();
    expect(store.get(service.state)).toEqual({
      status: 'ready',
      music: { ...READY, unblock: true },
    });
  });

  it('后端连上就读一次，读到没有来源时在线入口收起，下次启动一开始就是收起的', async () => {
    const { store, replies, flush, port, saved } = setup();
    // 没记过时按有来源：老用户升级后，在线入口不会等后端答复才出现
    expect(store.get(musicSourcesAtom)).toBe(true);
    expect(replies).toHaveLength(0);
    store.set(port, 4000);
    replies[0]?.resolve(NONE);
    await flush();
    expect(store.get(musicSourcesAtom)).toBe(false);
    expect(saved.get(MUSIC_SOURCES_KEY)).toBe('off');

    const next = setup(undefined, saved);
    expect(next.store.get(musicSourcesAtom)).toBe(false);
  });

  it('能收藏的是声明能重取曲目的平台；读到状态之前只认网易云', () => {
    const { store, service } = setup();
    expect([...store.get(favorablePlatformsAtom)]).toEqual(['wy']);
    const [lx] = musicStatusSources(['kw']);
    const qq = {
      ...lx,
      platform: 'tx' as const,
      module: 'qq',
      capabilities: { ...lx.capabilities, tracks: true },
    };
    service.apply({ ...NONE, platforms: ['tx', 'kw'], sources: [qq, lx] });
    expect([...store.get(favorablePlatformsAtom)]).toEqual(['tx']);
  });

  it('可下载的是可用且声明了 download 能力的平台', () => {
    const { store, service } = setup();
    expect([...store.get(downloadablePlatformsAtom)]).toEqual([]);
    const [wy, kw] = musicStatusSources(['wy', 'kw']);
    const apple = {
      ...kw!,
      platform: 'am' as const,
      module: 'apple',
      capabilities: { ...kw!.capabilities, download: true as const },
    };
    const broken = {
      ...kw!,
      platform: 'tx' as const,
      module: 'qq',
      unavailable: 'not-configured' as const,
      capabilities: { ...kw!.capabilities, download: true as const },
    };
    service.apply({ ...NONE, platforms: ['wy', 'am', 'kw'], sources: [wy!, apple, kw!, broken] });
    expect([...store.get(downloadablePlatformsAtom)]).toEqual(['wy', 'am']);
  });

  it('只装了来源包、没有网易云与 lxserver 时也算有来源', () => {
    const { store, service } = setup(undefined, new Map([[MUSIC_SOURCES_KEY, 'off']]));
    service.apply({ ...NONE, platforms: ['tx'] });
    expect(store.get(musicSourcesAtom)).toBe(true);
  });

  it('装了网易云组件或配了 lxserver 都算有来源；读失败不改记下的值', async () => {
    const saved = new Map([[MUSIC_SOURCES_KEY, 'off']]);
    const { store, service, replies, flush } = setup(undefined, saved);
    service.apply({ ...NONE, lx: 'catalog-unavailable', lxHosted: true });
    expect(store.get(musicSourcesAtom)).toBe(true);
    service.apply(NONE);
    service.refresh();
    replies[0]?.reject(new Error('超时'));
    await flush();
    expect(store.get(musicSourcesAtom)).toBe(false);
    service.apply({ ...NONE, ncm: 'installed', platforms: ['wy'] });
    expect(store.get(musicSourcesAtom)).toBe(true);
  });

  it('重试先等重连，再重读；重连失败也照样重读', async () => {
    const order: string[] = [];
    const { service, replies } = setup(async () => {
      order.push('reconnect');
      throw new Error('引导失败');
    });
    await service.reconnect();
    order.push(`status ${replies.length}`);
    expect(order).toEqual(['reconnect', 'status 1']);
  });
});
