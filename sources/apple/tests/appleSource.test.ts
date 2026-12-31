import { describe, expect, it } from 'vitest';
import type { AppleAccount } from '../appleAccount.ts';
import type { AppleHost } from '../appleHost.ts';
import { APPLE_BRAND } from '../appleRecords.ts';
import { startAppleSource } from '../appleSource.ts';
import { readMusicStatus } from '../../../src/server/musicProtocol.ts';
import { musicStatusRead, musicStatusSources } from '../../../tests/fixtures/music.ts';

const signal = new AbortController().signal;

function source() {
  const calls: { operation: string; input: unknown }[] = [];
  const host: AppleHost = {
    call: (operation, input) => {
      calls.push({ operation, input });
      return Promise.resolve('答复');
    },
    dispose: () => Promise.resolve(),
  };
  const signedOut = Promise.resolve({ state: 'signed-out' } as const);
  const account: AppleAccount = {
    call: (operation, input) => {
      calls.push({ operation: `账号 ${operation}`, input });
      return Promise.resolve('答复');
    },
    ready: () => Promise.resolve(),
    sourceAccount: () => null,
    account: (refresh) => {
      calls.push({ operation: '摘要', input: refresh });
      return signedOut;
    },
    loginStart: (username, password) => {
      calls.push({ operation: '登录开始', input: { username, password } });
      return Promise.resolve({ status: 'needs-2fa', loginId: 'login-1' } as const);
    },
    login2FA: (loginId, code) => {
      calls.push({ operation: '登录验证', input: { loginId, code } });
      return Promise.resolve({ status: 'invalid-2fa', loginId } as const);
    },
    loginCancel: (loginId) => {
      calls.push({ operation: '登录取消', input: loginId });
      return Promise.resolve({ cancelled: true });
    },
    logout: () => {
      calls.push({ operation: '退出', input: null });
      return signedOut;
    },
    deviceSlots: () => {
      calls.push({ operation: '设备列表', input: null });
      return Promise.resolve({ total: 1, limit: 10, slots: [] });
    },
    removeDeviceSlot: (guid) => {
      calls.push({ operation: '解绑设备', input: guid });
      return Promise.resolve({ removed: true });
    },
  };
  return { source: startAppleSource(host, account), calls };
}

const SEARCH = { kind: 'artists', term: '王菲', storefront: 'cn' };
const ARTIST = { kind: 'artists', id: '41760704', storefront: 'cn' };
const pcmOf = (seconds: number) => Buffer.alloc(seconds * 32_000).toString('base64');
const CANDIDATES = { kind: 'songs', storefront: 'cn' };

describe('Apple 来源包', () => {
  it('平台标识通过页面对状态的校验，不会让整份状态被拒收', () => {
    const sources = musicStatusSources(['wy', 'am']).map((item) =>
      item.platform === 'am' ? { ...item, brand: APPLE_BRAND } : item,
    );
    const read = musicStatusRead(sources);
    if (read.status !== 'ready') throw new Error('替身应当给出就绪的状态');
    expect(readMusicStatus(read.music)?.sources[1]?.brand).toEqual(APPLE_BRAND);
  });

  it('播放上报经账号提交，带上起播的专辑或歌单；ID 不是目录歌曲的不提交', async () => {
    const { source: apple, calls } = source();
    const play = { startedAt: 5, listenedMs: 61_000, durationMs: 200_000 };
    const report = (id: string) =>
      apple.account?.reportPlay?.(
        { ...play, ref: { platform: 'am', id }, origin: { kind: 'playlist', id: 'pl.1' } },
        signal,
      );
    await report('7');
    expect(calls).toEqual([
      { operation: '账号 report-play', input: { ...play, id: '7', playlist: 'pl.1' } },
    ]);
    await expect(report('i.7')).rejects.toMatchObject({ code: 'invalid-request' });
    expect(calls).toHaveLength(1);
  });

  it('列出 Apple 平台及三档音质，其他平台与取地址仍答不支持', async () => {
    const { source: apple, calls } = source();
    expect(apple.platforms()).toEqual([
      {
        platform: 'am',
        capabilities: {
          search: ['track', 'album', 'artist', 'playlist', 'mv'],
          tracks: true,
          lists: ['album', 'playlist', 'artist'],
          artistAlbums: true,
          discover: ['banners', 'charts', 'playlists', 'new-tracks', 'new-albums', 'videos'],
          discoverAreas: ['all'],
          categories: true,
          personal: [
            'for-you',
            'album-picks',
            'artist-new',
            'shelves',
            'recent',
            'radio',
            'similar',
          ],
          login: false,
          qualities: ['320k', 'flac', 'flac24bit'],
          audioExtension: 'm4a',
          playReports: true,
          download: true,
          favorites: ['track', 'album', 'artist', 'playlist'],
          favoriteWrites: ['track', 'album', 'artist', 'playlist'],
          playlists: { nameLimit: 100 },
          library: ['track', 'album', 'artist', 'playlist'],
        },
        account: null,
        brand: APPLE_BRAND,
      },
    ]);
    expect(apple.actions?.['apple-login']).toBeUndefined();
    expect(apple.actions?.['apple-login-url']).toBeUndefined();
    await expect(
      apple.search({ platform: 'wy', kind: 'track', query: 'x', cursor: null }, signal),
    ).rejects.toMatchObject({ code: 'unsupported' });
    await expect(apple.resolve({ platform: 'am', id: '1' }, '320k', signal)).rejects.toMatchObject({
      code: 'unsupported',
    });
    await expect(apple.openVideo!({ platform: 'am', id: '1' }, signal)).rejects.toMatchObject({
      code: 'unsupported',
    });
    await expect(apple.videoDetails!({ platform: 'am', id: '1' }, signal)).rejects.toMatchObject({
      code: 'unsupported',
    });
    await expect(apple.videoTiers!({ platform: 'am', id: '1' }, signal)).rejects.toMatchObject({
      code: 'unsupported',
    });
    await expect(apple.videoFormat!({ platform: 'am', id: '1' }, signal)).rejects.toMatchObject({
      code: 'unsupported',
    });
    await expect(apple.videoInfo!({ platform: 'am', id: '1' }, signal)).rejects.toMatchObject({
      code: 'unsupported',
    });
    expect(calls).toEqual([]);
  });

  it('识曲放得下 12 秒的片段，其他操作沿用后端的缺省上限', () => {
    const { source: apple } = source();
    const body = JSON.stringify({ pcm: pcmOf(12) }).length;
    expect(apple.actions?.['apple-recognize']?.maxBodyBytes).toBeGreaterThan(body);
    expect(apple.actions?.['apple-search']?.maxBodyBytes).toBeUndefined();
  });

  it.each<[string, object]>([
    ['search', SEARCH],
    ['search', { ...SEARCH, language: 'zh-Hans-CN', offset: 21 }],
    ['details', ARTIST],
    ['details', { kind: 'playlists', id: 'pl.3950454ced8c45a3b0cc693c2a7db97b', storefront: 'us' }],
    ['shelf', { ...ARTIST, shelf: 'full-albums', offset: 10 }],
    ['charts', { storefront: 'cn' }],
    ['charts', { storefront: 'cn', genre: '21' }],
    ['charts', { storefront: 'cn', cursor: 'chart=most-played&limit=50&offset=50&types=songs' }],
    ['genres', { storefront: 'cn', language: 'en' }],
    ['candidates', { ...CANDIDATES, id: '965771855', code: 'HKA819801091', query: '红豆 王菲' }],
    ['artist-albums', { storefront: 'cn', ids: ['41760704', '1635767099'] }],
    ['recognize', { pcm: pcmOf(3) }],
    ['recognize', { pcm: pcmOf(12) }],
  ])('apple-%s 把校验过的请求交给程序：%.80j', async (operation, input) => {
    const { source: apple, calls } = source();
    await expect(apple.actions?.[`apple-${operation}`]?.run(input, signal)).resolves.toBe('答复');
    expect(calls).toEqual([{ operation, input }]);
  });

  it.each<[string, object]>([
    ['lyrics', { id: '965771855', language: 'zh-Hans' }],
    ['replay', {}],
    ['library', { kind: 'songs', sort: '-dateAdded', favorites: true, offset: 100 }],
    ['library-details', { kind: 'playlists', id: 'p.AbC123' }],
    ['library-shelf', { kind: 'playlist-folders', id: 'p.playlistsroot', offset: 100 }],
    ['library-search', { kind: 'albums', term: '王菲' }],
    ['library-state', { kind: 'songs', ids: ['965771855'] }],
    ['library-set', { kind: 'playlists', id: 'pl.a1', on: true }],
    ['personal', { kind: 'recently-played' }],
    ['recommendations', { timezone: '+08:00', id: '6-27s5hU6azhJY' }],
  ])('apple-%s 交给账号执行：%j', async (operation, input) => {
    const { source: apple, calls } = source();
    await expect(apple.actions?.[`apple-${operation}`]?.run(input, signal)).resolves.toBe('答复');
    expect(calls).toEqual([{ operation: `账号 ${operation}`, input }]);
  });

  it('原生登录、双重认证、设备槽位、退出与读账号摘要', async () => {
    const { source: apple, calls } = source();
    await apple.actions?.['apple-login-start']?.run(
      { username: ' user@example.com ', password: 'secret' },
      signal,
    );
    await apple.actions?.['apple-login-2fa']?.run({ loginId: 'login-1', code: '123 456' }, signal);
    await apple.actions?.['apple-login-cancel']?.run({ loginId: 'login-1' }, signal);
    await apple.actions?.['apple-account']?.run({}, signal);
    await apple.actions?.['apple-account']?.run({ refresh: true }, signal);
    await apple.actions?.['apple-slots']?.run({}, signal);
    await apple.actions?.['apple-slot-remove']?.run({ guid: 'ABCD-1234' }, signal);
    await apple.actions?.['apple-logout']?.run({}, signal);
    expect(calls).toEqual([
      { operation: '登录开始', input: { username: 'user@example.com', password: 'secret' } },
      { operation: '登录验证', input: { loginId: 'login-1', code: '123456' } },
      { operation: '登录取消', input: 'login-1' },
      { operation: '摘要', input: false },
      { operation: '摘要', input: true },
      { operation: '设备列表', input: null },
      { operation: '解绑设备', input: 'ABCD-1234' },
      { operation: '退出', input: null },
    ]);
  });

  it.each<[string, unknown]>([
    ['search', null],
    ['login-start', { username: '   ', password: 'secret' }],
    ['login-start', { username: 'user@example.com\n', password: 'secret' }],
    ['login-start', { username: 'user@example.com', password: '' }],
    ['login-2fa', { loginId: 'login-1', code: '12345' }],
    ['login-2fa', { loginId: '../bad', code: '123456' }],
    ['login-cancel', { loginId: '' }],
    ['slots', { extra: true }],
    ['slot-remove', { guid: '../bad' }],
    ['logout', { token: 'A'.repeat(300) }],
    ['lyrics', { id: '965771855', token: 'A'.repeat(300) }],
    ['library', { kind: 'songs', offset: '1' }],
    ['library-details', { kind: 'albums', id: '../../me' }],
    ['recommendations', {}],
    ['search', { ...SEARCH, term: ' ' }],
    ['search', { ...SEARCH, term: 'x'.repeat(201) }],
    ['search', { ...SEARCH, storefront: 'CN' }],
    ['search', { ...SEARCH, language: '../en' }],
    ['search', { ...SEARCH, offset: -1 }],
    ['search', { ...SEARCH, url: 'https://example.test' }],
    ['details', { kind: 'artists', storefront: 'cn' }],
    ['details', { ...ARTIST, id: '1/albums' }],
    ['details', { ...ARTIST, id: '..' }],
    ['details', { ...ARTIST, id: 41760704 }],
    ['details', { ...ARTIST, kind: '../me' }],
    ['shelf', ARTIST],
    ['charts', { storefront: 'cn', cursor: 'https://example.test/' }],
    ['candidates', { ...CANDIDATES, code: 'HK-A81-98' }],
    ['artist-albums', { storefront: 'cn', ids: [] }],
    ['recognize', { pcm: pcmOf(2) }],
    ['recognize', { pcm: pcmOf(13) }],
    ['recognize', { pcm: 'x y'.repeat(50_000) }],
    ['recognize', { pcm: pcmOf(3), path: 'E:/music/a.flac' }],
    [
      'artist-albums',
      { storefront: 'cn', ids: Array.from({ length: 9 }, (_, i) => String(i + 1)) },
    ],
  ])('apple-%s 拒绝无效的请求 %.80j', async (operation, input) => {
    const { source: apple, calls } = source();
    await expect(apple.actions?.[`apple-${operation}`]?.run(input, signal)).rejects.toMatchObject({
      code: 'invalid-request',
    });
    expect(calls).toEqual([]);
  });
});
