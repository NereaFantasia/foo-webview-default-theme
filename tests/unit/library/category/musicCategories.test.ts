import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { startMusicCategories } from '../../../../src/library/category/musicCategories.ts';
import type { MusicStatusRead } from '../../../../src/playback/musicStatus.ts';
import { PREFERRED_PLATFORM } from '../../../../src/playback/preferredPlatform.ts';
import { startSearchOnlinePref } from '../../../../src/playback/searchOnlinePref.ts';
import type { MusicCategory, MusicCategoryPage } from '../../../../src/server/musicCategory.ts';
import type { MusicPlatform, MusicRef } from '../../../../src/server/musicObjects.ts';
import { musicStatusRead, musicStatusSources } from '../../../fixtures/music.ts';
import { createMemoryConfigWriter } from '../../../fixtures/dataWriter.ts';
import { installFakeHost } from '../../../fixtures/unitHost.ts';

const LIST: readonly MusicCategory[] = [
  { ref: { platform: 'am', id: '1' }, title: '国语流行', image: null },
];
const EMPTY: MusicCategoryPage = { banners: [], groups: [] };
const POP: MusicRef = { platform: 'am', id: '1' };
/** Apple Music 列类别，网易云不列 */
const STATUS = musicStatusRead([
  ...musicStatusSources(['wy']),
  ...musicStatusSources(['am']).map((source) => ({
    ...source,
    capabilities: { ...source.capabilities, categories: true as const },
  })),
]);

function setup() {
  const host = installFakeHost();
  const store = createStore();
  const included = startSearchOnlinePref(store, createMemoryConfigWriter(host.fb), host.fb);
  const platform = atom<MusicPlatform>('am');
  const state = atom<MusicStatusRead>(STATUS);
  const client = {
    categories: vi.fn(async () => [...LIST]),
    category: vi.fn<(ref: MusicRef) => Promise<MusicCategoryPage>>(async () => EMPTY),
  };
  const clock = { now: 0 };
  const service = startMusicCategories(store, {
    client,
    status: { state },
    platform,
    now: () => clock.now,
  });
  onTestFinished(() => {
    service.dispose();
    included.dispose();
  });
  return { store, platform, state, client, clock, service, included };
}

describe('平台搜索页的类别', () => {
  it('只在搜索来源能列类别、搜索时包含在线音乐时给出，其余时候不取', async () => {
    const { store, platform, state, client, service, included } = setup();
    expect(store.get(service.list)).toEqual({ status: 'loading' });
    service.load();
    await vi.waitFor(() =>
      expect(store.get(service.list)).toEqual({ status: 'ready', items: LIST }),
    );

    store.set(platform, 'wy');
    expect(store.get(service.list)).toBeNull();
    store.set(platform, 'am');
    await included.set(false);
    expect(store.get(service.list)).toBeNull();
    await included.set(true);
    expect(store.get(service.list)?.status).toBe('ready');
    store.set(state, { status: 'unknown' });
    expect(store.get(service.list)).toBeNull();
    service.load();
    expect(client.categories).toHaveBeenCalledOnce();
  });

  it('搜索来源不能列类别时取首选平台的；首选平台也不能列或不可用时不出', async () => {
    const { store, platform, state, client, service } = setup();
    store.set(platform, 'wy');
    PREFERRED_PLATFORM.set(store, 'am');
    service.load();
    await vi.waitFor(() =>
      expect(store.get(service.list)).toEqual({ status: 'ready', items: LIST }),
    );
    expect(client.categories).toHaveBeenCalledExactlyOnceWith('am', expect.anything());
    PREFERRED_PLATFORM.set(store, 'wy');
    expect(store.get(service.list)).toBeNull();
    PREFERRED_PLATFORM.set(store, 'am');
    store.set(state, musicStatusRead(musicStatusSources(['wy'])));
    expect(store.get(service.list)).toBeNull();
  });

  it('取到后半小时内不重取，过了再取时失败仍留着上次的', async () => {
    const { store, client, clock, service } = setup();
    service.load();
    await vi.waitFor(() => expect(store.get(service.list)?.status).toBe('ready'));
    service.load();
    expect(client.categories).toHaveBeenCalledOnce();
    clock.now = 31 * 60_000;
    client.categories.mockRejectedValueOnce(new Error('连不上'));
    service.load();
    await vi.waitFor(() => expect(client.categories).toHaveBeenCalledTimes(2));
    await Promise.resolve();
    expect(store.get(service.list)).toEqual({ status: 'ready', items: LIST });
  });

  it('类别页取不到时写失败，重取先回到读取中；取到过的几页留着，后退回来不重取', async () => {
    const { store, client, service } = setup();
    const page = service.page(POP);
    client.category.mockRejectedValueOnce(new Error('连不上'));
    service.loadPage(POP);
    await vi.waitFor(() => expect(store.get(page).status).toBe('failed'));
    service.loadPage(POP);
    expect(store.get(page).status).toBe('loading');
    await vi.waitFor(() => expect(store.get(page)).toEqual({ status: 'ready', items: EMPTY }));

    service.loadPage({ platform: 'am', id: '2' });
    service.loadPage(POP);
    expect(service.page(POP)).toBe(page);
    expect(client.category.mock.calls.map(([ref]) => ref.id)).toEqual(['1', '1', '2']);
  });
});
