import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  appleImageUrl,
  appleLyricsStorefront,
  readAppleDeviceSlots,
  startAppleMusic,
} from '../../../src/playback/appleMusic.ts';
import { addFavoriteToLibrary, appleLibraryKindOf } from '../../../src/playback/appleLibrary.ts';
import {
  MusicClientError,
  type MusicClient,
  type MusicClientFailureCode,
} from '../../../src/playback/musicClient.ts';
import type { MusicComponentsState } from '../../../src/playback/musicComponents.ts';
import type { FavoriteKind } from '../../../src/server/musicFavorites.ts';
import type { MusicPlatform } from '../../../src/server/musicObjects.ts';
import { appleStatusSources, startTestAccountFavorites } from '../../fixtures/music.ts';
import { flush } from '../../fixtures/playingTrack.ts';

const SIGNED_IN = {
  state: 'signed-in',
  profile: { storefront: 'cn', name: '小明', avatar: null, subscribed: true },
};
const PROFILE = { storefront: 'cn', name: '小明', avatar: null, subscribed: true };
const SLOTS = {
  total: 2,
  limit: 10,
  removableCount: 1,
  lockedCount: 1,
  atLimit: false,
  slots: [
    {
      guid: 'GUID-CURRENT',
      deviceName: '本机',
      productName: 'Windows',
      registerDate: '2026-12-26',
      removable: false,
      daysRemaining: '89',
      isCurrentDevice: true,
    },
    {
      guid: 'GUID-OLD',
      deviceName: '旧设备',
      productName: 'Windows',
      registerDate: '2025-01-01',
      removable: true,
      daysRemaining: '',
      isCurrentDevice: false,
    },
  ],
};
const never = new AbortController().signal;

const withModule = (phase: 'installed' | 'missing'): MusicComponentsState => ({
  status: 'ready',
  components: [
    {
      name: 'apple',
      package: null,
      phase,
      received: 0,
      failure: null,
      installed: null,
      update: null,
    },
  ],
});

type Answers = Record<string, (input: object) => unknown>;

function setup(answers: Answers, components: MusicComponentsState = withModule('installed')) {
  const store = createStore();
  const state = atom(components);
  const port = atom<number | null>(1);
  const calls: [string, object, number | undefined][] = [];
  let refreshed = 0;
  const apple: MusicClient['apple'] = async (operation, input, read, options) => {
    calls.push([operation, input, options?.timeoutMs]);
    const value = read(await answers[operation]?.(input));
    if (value === null) throw new MusicClientError('invalid-response');
    return value;
  };
  const service = startAppleMusic(store, {
    client: { apple },
    components: { state, refresh: () => (refreshed += 1) },
    port,
  });
  onTestFinished(() => service.dispose());
  return {
    service,
    store,
    calls,
    state,
    port,
    refreshed: () => refreshed,
    account: () => store.get(service.account),
  };
}

const fails = (code: MusicClientFailureCode) => () => Promise.reject(new MusicClientError(code));

describe('Apple Music 模块的状态', () => {
  it('没装模块时不发请求；装上后读账号，卸载后清掉', async () => {
    const env = setup({ account: () => SIGNED_IN }, withModule('missing'));
    env.service.refresh();
    await flush();
    expect(env.calls).toEqual([]);
    env.store.set(env.state, withModule('installed'));
    await flush();
    expect(env.calls).toEqual([['account', {}, undefined]]);
    expect(env.account()).toEqual({ status: 'signed-in', profile: PROFILE });
    env.store.set(env.state, { status: 'failed', failure: 'timeout' });
    expect(env.account()).toEqual({ status: 'unknown' });
    env.store.set(env.state, withModule('missing'));
    env.store.set(env.state, withModule('installed'));
    env.store.set(env.state, withModule('missing'));
    expect(env.account()).toEqual({ status: 'signed-out' });
  });

  it('每次连上后端时重读装了哪些模块', () => {
    const env = setup({ account: () => ({ state: 'signed-out' }) });
    expect(env.refreshed()).toBe(1);
    env.store.set(env.port, null);
    env.store.set(env.port, 2);
    expect(env.refreshed()).toBe(2);
  });

  it('支持原生一步登录、双重认证与取消，登录失败不覆盖现有状态', async () => {
    const env = setup({
      account: () => ({ state: 'signed-out' }),
      'login-start': (input) => {
        const { password } = input as { password: string };
        if (password === 'bad') return { status: 'invalid-credentials' };
        if (password === '2fa') return { status: 'needs-2fa', loginId: 'login-1' };
        return { status: 'signed-in', profile: PROFILE };
      },
      'login-2fa': (input) => {
        const { code } = input as { code: string };
        if (code === '000000') return { status: 'invalid-2fa', loginId: 'login-1' };
        return { status: 'signed-in', profile: PROFILE };
      },
      'login-cancel': () => ({ cancelled: true }),
      logout: () => ({ state: 'signed-out' }),
    });
    await flush();

    await expect(env.service.loginStart('user@example.com', 'bad', never)).resolves.toEqual({
      status: 'invalid-credentials',
    });
    expect(env.account()).toEqual({ status: 'signed-out' });

    await expect(env.service.loginStart('user@example.com', '2fa', never)).resolves.toEqual({
      status: 'needs-2fa',
      loginId: 'login-1',
    });
    expect(env.calls.at(-1)?.[2]).toBe(70_000);
    expect(env.account()).toEqual({ status: 'signed-out' });

    await expect(env.service.login2FA('login-1', '000000', never)).resolves.toEqual({
      status: 'invalid-2fa',
      loginId: 'login-1',
    });
    await env.service.loginCancel('login-1');

    await expect(env.service.login2FA('login-1', '123456', never)).resolves.toEqual({
      status: 'signed-in',
      profile: PROFILE,
    });
    expect(env.account()).toEqual({ status: 'signed-in', profile: PROFILE });

    await env.service.logout();
    expect(env.account()).toEqual({ status: 'signed-out' });
  });

  it('登录途中重读过状态，也以登录的结果为准', async () => {
    let finish: (answer: unknown) => void = () => {};
    const env = setup({
      account: () => ({ state: 'expired' }),
      'login-start': () => new Promise((resolve) => (finish = resolve)),
    });
    const done = env.service.loginStart('user@example.com', 'ok', never);
    env.service.refresh();
    await flush();
    finish({ status: 'signed-in', profile: PROFILE });
    await done;
    expect(env.account()).toMatchObject({ status: 'signed-in' });
  });

  it('支持读取与移除授权设备；请求途中登录失效时重读账号', async () => {
    let state: unknown = SIGNED_IN;
    const env = setup({
      account: () => state,
      slots: () => SLOTS,
      'slot-remove': () => ({ removed: true }),
      lyrics: fails('authentication'),
      candidates: fails('timeout'),
    });
    await flush();

    await expect(env.service.deviceSlots(never)).resolves.toEqual(SLOTS);
    await expect(env.service.removeDeviceSlot('GUID-OLD', never)).resolves.toBeUndefined();

    state = { state: 'expired' };
    await expect(env.service.ask('candidates', {}, () => 1)).rejects.toThrow();
    await flush();
    expect(env.account()).toMatchObject({ status: 'signed-in' });
    await expect(env.service.ask('lyrics', {}, () => 1)).rejects.toThrow();
    await flush();
    expect(env.account()).toEqual({ status: 'expired' });
  });

  it.each([[null], [{ state: 'signed-in' }], [{ state: '别的' }]])(
    '读不懂的答复不当作没有登录：%j',
    async (answer) => {
      const env = setup({ account: () => answer });
      await flush();
      expect(env.account()).toEqual({ status: 'unknown' });
    },
  );

  it('校验设备名额列表格式，拒绝缺失关键字段的答复', () => {
    expect(readAppleDeviceSlots(SLOTS)).toEqual(SLOTS);
    expect(readAppleDeviceSlots({ total: 1 })).toBeNull();
    expect(readAppleDeviceSlots({ ...SLOTS, slots: [{ deviceName: '缺 guid' }] })).toBeNull();
  });
});

describe('Apple 的图片与地区', () => {
  it('只换 https 的图片地址模板', () => {
    const url = 'https://is1-ssl.mzstatic.com/image/thumb/a/b.jpg/{w}x{h}{c}.{f}';
    expect(appleImageUrl({ url }, 64)).toBe(
      'https://is1-ssl.mzstatic.com/image/thumb/a/b.jpg/64x64bb.webp',
    );
    expect(appleImageUrl({ url: url.replace('https', 'http') }, 64)).toBeNull();
    expect(appleImageUrl({ url: 'https://a.test/b.jpg' }, 64)).toBeNull();
    expect(appleImageUrl(null, 64)).toBeNull();
  });

  it('订阅已停时不能取歌词，没得知订阅状态时照样去取', () => {
    const at = (subscribed: boolean | null) =>
      appleLyricsStorefront({ status: 'signed-in', profile: { ...PROFILE, subscribed } });
    expect([at(true), at(null), at(false)]).toEqual(['cn', 'cn', null]);
    expect(appleLyricsStorefront({ status: 'expired' })).toBeNull();
  });
});

describe('Apple 资料库', () => {
  async function ready(answers: Answers) {
    const env = setup({ account: () => SIGNED_IN, ...answers });
    env.service.refresh();
    await flush();
    const has = (kind: 'songs' | 'albums', id: string) =>
      env.store.get(env.service.library.has(kind, id));
    const sent = (operation: string) =>
      env.calls.filter(([name]) => name === operation).map(([, input]) => input);
    return { ...env, library: env.service.library, has, sent };
  }

  it('只有目录里的歌曲、专辑与歌单能进资料库', () => {
    const of = (kind: FavoriteKind, id: string, platform: MusicPlatform = 'am') =>
      appleLibraryKindOf(kind, { platform, id });
    expect([of('track', '12'), of('album', '12'), of('playlist', 'pl.ab')]).toEqual([
      'songs',
      'albums',
      'playlists',
    ]);
    // 账号里的歌曲与自建歌单本来就在资料库里；艺人进不了资料库
    expect([of('track', 'i.ab'), of('playlist', 'p.ab'), of('artist', '12')]).toEqual([
      null,
      null,
      null,
    ]);
    expect(of('track', '12', 'wy')).toBeNull();
  });

  it('同一拍里要的合成一次查询，问到过的不再问', async () => {
    const env = await ready({ 'library-state': () => ({ added: ['1'] }) });
    env.library.want('songs', '1');
    env.library.want('songs', '2');
    expect(env.has('songs', '1')).toBeNull();
    await flush();
    expect([env.has('songs', '1'), env.has('songs', '2')]).toEqual([true, false]);
    env.library.want('songs', '1');
    await flush();
    expect(env.sent('library-state')).toEqual([{ kind: 'songs', ids: ['1', '2'] }]);
  });

  it('添加立即生效；写失败时撤回并记下失败', async () => {
    const env = await ready({
      'library-state': () => ({ added: [] }),
      'library-set': fails('timeout'),
    });
    env.library.want('albums', '7');
    await flush();
    const written = env.library.set('albums', '7', true);
    expect(env.has('albums', '7')).toBe(true);
    expect(await written).toBe(false);
    expect(env.has('albums', '7')).toBe(false);
    expect(env.store.get(env.library.failed)).toBe(true);
    env.library.clearFailure();
    expect(env.store.get(env.library.failed)).toBe(false);
  });

  it('整张专辑进出资料库后，里面歌曲的状态重新问；途中问到的旧结果不用', async () => {
    const replies: ((added: string[]) => void)[] = [];
    const env = await ready({
      'library-state': () => new Promise((resolve) => replies.push((added) => resolve({ added }))),
      'library-set': () => ({}),
    });
    env.library.want('songs', '1');
    await flush();
    replies[0]?.(['1']);
    await flush();
    expect(env.has('songs', '1')).toBe(true);
    // 第 2 首的查询还没答，专辑先删掉了
    env.library.want('songs', '2');
    await flush();
    await env.library.set('albums', '7', false);
    expect(env.has('songs', '1')).toBeNull();
    expect(env.has('albums', '7')).toBe(false);
    replies[1]?.(['2']);
    await flush();
    expect(env.has('songs', '2')).toBeNull();
    replies[2]?.([]);
    await flush();
    expect(env.has('songs', '2')).toBe(false);
  });

  it('退出登录时清掉查到的，之后不再查', async () => {
    let who: unknown = SIGNED_IN;
    const env = await ready({
      account: () => who,
      'library-state': () => ({ added: ['1'] }),
    });
    env.library.want('songs', '1');
    await flush();
    who = { state: 'signed-out' };
    env.service.refresh();
    await flush();
    expect(env.has('songs', '1')).toBeNull();
    env.library.want('songs', '1');
    await flush();
    expect(env.sent('library-state')).toHaveLength(1);
  });

  it('喜爱写进账号后同时进资料库；撤销喜爱、写失败与艺人不动资料库', async () => {
    const env = await ready({ 'library-set': () => ({}) });
    const setAccountFavorite = vi.fn<MusicClient['setAccountFavorite']>(async () => {});
    const favorites = startTestAccountFavorites(
      env.store,
      appleStatusSources(),
      { setAccountFavorite, accountFavoriteKeys: fails('unsupported') },
      (kind, ref) => addFavoriteToLibrary(env.store, env.library, kind, ref),
    );
    onTestFinished(() => favorites.dispose());
    const am = (id: string) => ({ platform: 'am' as const, id });
    await favorites.set('album', am('7'), null, true);
    await favorites.set('album', am('7'), null, false);
    await favorites.set('artist', am('8'), null, true);
    setAccountFavorite.mockRejectedValueOnce(new MusicClientError('timeout'));
    await favorites.set('track', am('9'), null, true);
    expect(env.sent('library-set')).toEqual([{ kind: 'albums', id: '7', on: true }]);
  });
});
