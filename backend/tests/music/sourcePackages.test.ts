import { existsSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startMusicService } from '../../music/musicService.ts';
import { MusicError } from '../../../src/server/musicError.ts';
import { ACCOUNT_PROFILE } from '../../../tests/fixtures/accountProfile.ts';
import { musicPlaylist, musicTrack } from '../../../tests/fixtures/music.ts';
import type { AccountPlaylistWrite } from '../../../src/server/musicFavorites.ts';
import type { MusicPlatform } from '../../../src/server/musicObjects.ts';
import {
  MUSIC_SOURCE_PROTOCOL,
  type MusicSource,
  type MusicSourceCapabilities,
  type MusicSourceContext,
} from '../../../src/server/musicSource.ts';
import {
  readMusicListResult,
  readMusicSearchResult,
  type MusicListRequest,
  type MusicSearchKind,
  type MusicSearchRequest,
  type MusicSearchResult,
} from '../../../src/server/musicProtocol.ts';
import { isSilent } from '../../../tests/fixtures/silentAnswer.ts';

const DIRECTORIES: string[] = [];
const SERVERS: Server[] = [];
const MUSICS: { dispose(): Promise<void> }[] = [];
afterEach(async () => {
  for (const music of MUSICS.splice(0)) await music.dispose();
  for (const server of SERVERS.splice(0)) await new Promise((done) => server.close(done));
  for (const directory of DIRECTORIES.splice(0))
    await rm(directory, { recursive: true, force: true });
});

/** 包的入口在测试里写成一行 CommonJS，经全局表转到这里给的来源对象 */
const FIXTURES: Record<
  string,
  (context: MusicSourceContext) => MusicSource | Promise<MusicSource>
> = {};
Object.assign(globalThis, { sourceFixtures: FIXTURES });

const CAPABILITIES: MusicSourceCapabilities = {
  search: ['track'],
  tracks: true,
  lists: [],
  artistAlbums: false,
  discover: ['charts'],
  discoverAreas: [],
  login: true,
  qualities: ['128k', '320k'],
};

function fakeSource(overrides: Partial<MusicSource> = {}): MusicSource {
  return {
    platforms: () => [{ platform: 'tx', capabilities: CAPABILITIES, account: null }],
    search: vi.fn(async () => ({ items: [], nextCursor: null, total: 7, discardedCount: 0 })),
    tracks: vi.fn(async () => []),
    list: vi.fn(async () => {
      throw new Error('能力声明里没有列表，不该被调用');
    }),
    discover: vi.fn(async () => []),
    resolve: vi.fn(async (ref, quality) => ({
      ref,
      url: 'https://qq.example.test/a.mp3',
      requestedQuality: quality,
      actualQuality: quality,
      expiresAt: null,
      unblocked: false,
    })),
    login: {
      start: vi.fn(async () => ({ key: 'key', image: 'data:image/png;base64,iVBORw0KGgo=' })),
      check: vi.fn(async () => 'waiting' as const),
      logout: vi.fn(async () => {}),
    },
    dispose: vi.fn(async () => {}),
    ...overrides,
  };
}

async function sourcePackage(name: string, protocol: number = MUSIC_SOURCE_PROTOCOL) {
  const directory = await mkdtemp(join(tmpdir(), 'theme-source-'));
  DIRECTORIES.push(directory);
  await writeFile(
    join(directory, 'source.json'),
    JSON.stringify({ name, version: '1.0.0', protocol }),
  );
  await writeFile(
    join(directory, 'index.cjs'),
    `exports.start = (context) => globalThis.sourceFixtures[${JSON.stringify(name)}](context);\n`,
  );
  return directory;
}

async function service(sourceDirectories: string[]) {
  const directory = await mkdtemp(join(tmpdir(), 'theme-music-'));
  DIRECTORIES.push(directory);
  const music = await startMusicService(directory, { sourceDirectories });
  MUSICS.push(music);
  const server = createServer((request, response) =>
    request.method === 'GET'
      ? music.stream(request, response)
      : void music.handle(request, response),
  );
  SERVERS.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('端口无效');
  const url = `http://127.0.0.1:${address.port}`;
  const call = async (path: string, body: unknown = {}): Promise<unknown> =>
    (await fetch(url + path, { method: 'POST', body: JSON.stringify(body) })).json();
  return Object.assign(call, { directory, url });
}

describe('来源包', () => {
  it('包提供的平台出现在状态里，搜索、取曲目与取地址交给包；lxserver 没配置也能用', async () => {
    const source = fakeSource();
    FIXTURES.qq = () => source;
    const call = await service([await sourcePackage('qq')]);
    expect(await call('/music/status')).toMatchObject({
      data: { platforms: ['tx'], ncm: 'missing', lx: 'unconfigured' },
    });
    expect(
      await call('/music/search', { platform: 'tx', kind: 'track', query: '晴天', cursor: null }),
    ).toMatchObject({ success: true, data: { total: 7 } });
    expect(await call('/music/tracks', { platform: 'tx', ids: ['001'] })).toMatchObject({
      success: true,
      data: [],
    });
    expect(
      await call('/music/resolve', { ref: { platform: 'tx', id: '001' }, quality: '320k' }),
    ).toMatchObject({ success: true, data: { url: 'https://qq.example.test/a.mp3' } });
  });

  it('状态里包的平台标上包名；只有声明能重取曲目的平台能加收藏，不同平台的同号曲目各算一项', async () => {
    FIXTURES.qq = () =>
      fakeSource({
        platforms: () => [
          { platform: 'tx', capabilities: CAPABILITIES, account: { nickname: '听众', vip: true } },
          { platform: 'kg', capabilities: { ...CAPABILITIES, tracks: false }, account: null },
        ],
      });
    const call = await service([await sourcePackage('qq')]);
    expect(await call('/music/status')).toMatchObject({
      data: {
        platforms: ['tx', 'kg'],
        sources: [
          { platform: 'tx', module: 'qq', account: { nickname: '听众', vip: true } },
          { platform: 'kg', module: 'qq', account: null },
        ],
      },
    });
    const track = (platform: string) => ({
      ref: { platform, id: '001' },
      title: '晴天',
      subtitle: null,
      artists: [],
      album: null,
      durationMs: null,
      artwork: null,
      qualities: [],
      access: null,
    });
    expect(
      await call('/music/favorites-add', { kind: 'track', items: [track('tx')] }),
    ).toMatchObject({ success: true });
    expect(
      await call('/music/favorites-add', { kind: 'track', items: [track('kg')] }),
    ).toMatchObject({ success: false, error: { code: 'unsupported' } });
    expect(
      await call('/music/favorites-add', { kind: 'track', items: [track('tx'), track('kg')] }),
    ).toMatchObject({ success: false, error: { code: 'unsupported' } });
  });

  it('直接交出文件的包，音频路由按范围读它的文件，不取地址', async () => {
    const bytes = new TextEncoder().encode('0123456789');
    const open = vi.fn(async () => ({
      size: bytes.length,
      requestedQuality: '128k' as const,
      actualQuality: '128k' as const,
      async *read(start: number, end: number) {
        yield bytes.slice(start, end + 1);
      },
    }));
    const resolve = vi.fn(async () => {
      throw Object.assign(new Error('不取地址'), { code: 'unsupported' });
    });
    FIXTURES.bilibili = () =>
      fakeSource({
        platforms: () => [
          {
            platform: 'bl',
            capabilities: { ...CAPABILITIES, audioExtension: 'm4a' },
            account: null,
          },
        ],
        open,
        resolve,
      });
    const call = await service([await sourcePackage('bilibili')]);
    const response = await fetch(`${call.url}/music/stream/bl/BV1x_2.m4a?q=128k`, {
      headers: { Range: 'bytes=2-5' },
    });
    expect(response.status).toBe(206);
    expect(response.headers.get('content-type')).toBe('audio/mp4');
    expect(await response.text()).toBe('2345');
    expect(open).toHaveBeenCalledWith({ platform: 'bl', id: 'BV1x_2' }, '128k', expect.anything());
    expect(resolve).not.toHaveBeenCalled();
  });

  it('包拿到的状态目录已建好，在后端状态目录的 sources/<包名> 下', async () => {
    let context: MusicSourceContext | null = null;
    FIXTURES.kugou = (given) => {
      context = given;
      return fakeSource();
    };
    const call = await service([await sourcePackage('kugou')]);
    expect(context).toMatchObject({
      stateDirectory: join(call.directory, 'sources', 'kugou'),
      node: process.execPath,
    });
    expect(existsSync(join(call.directory, 'sources', 'kugou'))).toBe(true);
  });

  it('能力声明里没有的操作答不支持，不调用包的方法', async () => {
    const source = fakeSource();
    FIXTURES.qq = () => source;
    const call = await service([await sourcePackage('qq')]);
    const list = { kind: 'playlist', ref: { platform: 'tx', id: '9' }, cursor: null };
    expect(await call('/music/list', list)).toMatchObject({
      success: false,
      error: { code: 'unsupported' },
    });
    expect(
      await call('/music/search', { platform: 'tx', kind: 'album', query: '叶惠美', cursor: null }),
    ).toMatchObject({ success: false, error: { code: 'unsupported' } });
    expect(source.list).not.toHaveBeenCalled();
    expect(source.search).not.toHaveBeenCalled();
  });

  it('包抛出的错误按 code 答复，认不出的按上游不可用', async () => {
    const failure = Object.assign(new Error('另一份类'), { code: 'membership-required' });
    FIXTURES.qq = () =>
      fakeSource({
        resolve: vi.fn(async () => {
          throw failure;
        }),
        search: vi.fn(async () => {
          throw new TypeError('坏了');
        }),
      });
    const call = await service([await sourcePackage('qq')]);
    expect(
      await call('/music/resolve', { ref: { platform: 'tx', id: '001' }, quality: '320k' }),
    ).toMatchObject({ success: false, error: { code: 'membership-required' } });
    expect(
      await call('/music/search', { platform: 'tx', kind: 'track', query: '晴天', cursor: null }),
    ).toMatchObject({ success: false, error: { code: 'upstream-unavailable' } });
  });

  it('协议版本不符或入口失败的包不加载，其他包照常', async () => {
    FIXTURES.qq = () => fakeSource();
    FIXTURES.kugou = () => {
      throw new Error('启动失败');
    };
    FIXTURES.bilibili = () =>
      fakeSource({
        platforms: () => [{ platform: 'kg', capabilities: CAPABILITIES, account: null }],
      });
    const call = await service([
      await sourcePackage('qq', MUSIC_SOURCE_PROTOCOL + 1),
      await sourcePackage('kugou'),
      await sourcePackage('bilibili'),
    ]);
    expect(await call('/music/status')).toMatchObject({ data: { platforms: ['kg'] } });
  });

  it('启动一直不完成的包到时限后不加载，其他包照常；之后才交出的来源对象随即释放', async () => {
    const late = fakeSource();
    let finish: (source: MusicSource) => void = () => {};
    const reached = new Promise<void>((resolve) => {
      FIXTURES.qq = () => {
        resolve();
        return new Promise<MusicSource>((done) => (finish = done));
      };
    });
    FIXTURES.bilibili = () =>
      fakeSource({
        platforms: () => [{ platform: 'kg', capabilities: CAPABILITIES, account: null }],
      });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const starting = service([await sourcePackage('qq'), await sourcePackage('bilibili')]);
      await reached;
      await vi.advanceTimersByTimeAsync(5000);
      const call = await starting;
      expect(await call('/music/status')).toMatchObject({ data: { platforms: ['kg'] } });
      finish(late);
      await vi.advanceTimersByTimeAsync(0);
      expect(late.dispose).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('推荐与登录带上平台时交给提供它的包，退出登录后答复最新状态', async () => {
    const source = fakeSource();
    FIXTURES.qq = () => source;
    const call = await service([await sourcePackage('qq')]);
    expect(await call('/music/discover', { platform: 'tx', kind: 'charts' })).toMatchObject({
      success: true,
      data: [],
    });
    expect(await call('/music/login-start', { platform: 'tx' })).toMatchObject({
      success: true,
      data: { key: 'key' },
    });
    expect(await call('/music/login-check', { platform: 'tx', key: 'key' })).toMatchObject({
      success: true,
      data: { state: 'waiting' },
    });
    expect(await call('/music/logout', { platform: 'tx' })).toMatchObject({
      success: true,
      data: { platforms: ['tx'] },
    });
    expect(source.login?.logout).toHaveBeenCalledWith('tx', expect.anything());
    expect(await call('/music/discover', { platform: 'tx', kind: 'playlists' })).toMatchObject({
      success: false,
      error: { code: 'unsupported' },
    });
  });

  it('个人推荐只交给声明了这一类的包，包的失败原样答给页面', async () => {
    const personal = vi.fn(async () => {
      throw new MusicError('authentication');
    });
    FIXTURES.qq = () =>
      fakeSource({
        platforms: () => [
          { platform: 'tx', capabilities: { ...CAPABILITIES, personal: ['radar'] }, account: null },
        ],
        personal,
      });
    const call = await service([await sourcePackage('qq')]);
    expect(await call('/music/personal', { platform: 'tx', kind: 'radar' })).toMatchObject({
      success: false,
      error: { code: 'authentication' },
    });
    expect(await call('/music/personal', { platform: 'tx', kind: 'style' })).toMatchObject({
      success: false,
      error: { code: 'unsupported' },
    });
    expect(personal).toHaveBeenCalledTimes(1);
  });

  it('相似歌曲把种子交给包', async () => {
    const personal = vi.fn(async () => {
      throw new MusicError('upstream-unavailable');
    });
    FIXTURES.qq = () =>
      fakeSource({
        platforms: () => [
          {
            platform: 'tx',
            capabilities: { ...CAPABILITIES, personal: ['radio', 'similar'] },
            account: null,
          },
        ],
        personal,
      });
    const call = await service([await sourcePackage('qq')]);
    await call('/music/personal', { platform: 'tx', kind: 'similar', seed: '5' });
    expect(personal).toHaveBeenCalledWith(
      'tx',
      { kind: 'similar', seed: '5' },
      expect.any(AbortSignal),
    );
    // 电台 ID 可以省略：不给时取平台的私人 FM
    for (const input of [{ kind: 'radio', seed: 'ra.1' }, { kind: 'radio' }]) {
      await call('/music/personal', { platform: 'tx', ...input });
      expect(personal).toHaveBeenLastCalledWith('tx', input, expect.any(AbortSignal));
    }
  });

  it('账号资料与签到按语言交给提供平台的包；包答的资料不合协议时答上游数据无法识别', async () => {
    const profile = structuredClone(ACCOUNT_PROFILE);
    const account = {
      profile: vi.fn(async () => profile),
      checkIn: vi.fn(async () => ({ ...profile, avatar: 'http://cdn.example.test/a.jpg' })),
    };
    FIXTURES.qq = () => fakeSource({ account });
    const call = await service([await sourcePackage('qq')]);
    expect(await call('/music/account', { platform: 'tx', locale: 'en' })).toMatchObject({
      success: true,
      data: profile,
    });
    expect(account.profile).toHaveBeenCalledWith('tx', 'en', expect.anything());
    expect(
      await call('/music/check-in', { platform: 'tx', task: 'daily', locale: 'zh-CN' }),
    ).toMatchObject({ success: false, error: { code: 'invalid-upstream' } });
    expect(account.checkIn).toHaveBeenCalledWith('tx', 'daily', 'zh-CN', expect.anything());
    for (const body of [
      { platform: 'tx', locale: 'fr' },
      { platform: 'tx', locale: 'en', task: 'daily' },
      { platform: 'tx', locale: 'en', extra: 1 },
    ])
      expect(await call('/music/account', body)).toMatchObject({
        success: false,
        error: { code: 'invalid-request' },
      });
    expect(await call('/music/check-in', { platform: 'tx', locale: 'en' })).toMatchObject({
      success: false,
      error: { code: 'invalid-request' },
    });
  });

  it('包没有账号资料时答不支持', async () => {
    FIXTURES.qq = () => fakeSource();
    const call = await service([await sourcePackage('qq')]);
    expect(await call('/music/account', { platform: 'tx', locale: 'en' })).toMatchObject({
      success: false,
      error: { code: 'unsupported' },
    });
  });

  it('账号收藏按平台与种类交给包，只收能力里列出的种类；包答的一页不合协议时答上游数据无法识别', async () => {
    const page = {
      items: [{ kind: 'track' as const, item: musicTrack('1'), addedAt: null }],
      nextCursor: null,
      total: 1,
    };
    const favorites = vi.fn(async () => page);
    const capabilities = { ...CAPABILITIES, favorites: ['track'] as const };
    FIXTURES.qq = () =>
      fakeSource({
        platforms: () => [{ platform: 'tx', capabilities, account: null }],
        account: { profile: vi.fn(), checkIn: vi.fn(), favorites },
      });
    const call = await service([await sourcePackage('qq')]);
    const read = (body: Record<string, unknown>) =>
      call('/music/account-favorites', { platform: 'tx', cursor: null, ...body });
    expect(await read({ kind: 'track' })).toMatchObject({ success: true, data: page });
    expect(favorites).toHaveBeenCalledWith(
      'tx',
      { kind: 'track', cursor: null },
      expect.anything(),
    );
    expect(await read({ kind: 'album' })).toMatchObject({ error: { code: 'unsupported' } });
    expect(await read({ kind: 'track', extra: 1 })).toMatchObject({
      error: { code: 'invalid-request' },
    });
    favorites.mockResolvedValueOnce({ ...page, total: -1 });
    expect(await read({ kind: 'track' })).toMatchObject({ error: { code: 'invalid-upstream' } });
    expect(favorites).toHaveBeenCalledTimes(2);
  });

  it('云端媒体库另按能力 `library` 放行，标记随请求交给包；没声明的平台答不支持', async () => {
    const favorites = vi.fn(async () => ({ items: [], nextCursor: null, total: 0 }));
    const capabilities = {
      ...CAPABILITIES,
      favorites: ['track'] as const,
      library: ['artist'] as const,
    };
    FIXTURES.qq = () =>
      fakeSource({
        platforms: () => [{ platform: 'tx', capabilities, account: null }],
        account: { profile: vi.fn(), checkIn: vi.fn(), favorites },
      });
    const call = await service([await sourcePackage('qq')]);
    const read = (body: Record<string, unknown>) =>
      call('/music/account-favorites', { platform: 'tx', cursor: null, ...body });
    expect(await read({ kind: 'artist', library: true })).toMatchObject({ success: true });
    expect(favorites).toHaveBeenCalledWith(
      'tx',
      { kind: 'artist', cursor: null, library: true },
      expect.anything(),
    );
    expect(await read({ kind: 'artist' })).toMatchObject({ error: { code: 'unsupported' } });
    expect(await read({ kind: 'track', library: true })).toMatchObject({
      error: { code: 'unsupported' },
    });
    expect(await read({ kind: 'track', library: false })).toMatchObject({
      error: { code: 'invalid-request' },
    });
  });

  it('账号收藏的身份与单项写入交给包，只收能力里能写回的种类；请求格式不对时答请求无效', async () => {
    const keys = { track: ['1'], album: [], artist: [], playlist: [] };
    const favoriteKeys = vi.fn(async () => keys);
    const setFavorite = vi.fn(async () => {});
    const capabilities = { ...CAPABILITIES, favoriteWrites: ['track'] as const };
    FIXTURES.qq = () =>
      fakeSource({
        platforms: () => [{ platform: 'tx', capabilities, account: null }],
        account: { profile: vi.fn(), checkIn: vi.fn(), favoriteKeys, setFavorite },
      });
    const call = await service([await sourcePackage('qq')]);
    expect(await call('/music/account-favorite-keys', { platform: 'tx' })).toMatchObject({
      success: true,
      data: keys,
    });
    const write = (body: Record<string, unknown>) =>
      call('/music/account-favorite-set', { platform: 'tx', ...body });
    expect(await write({ kind: 'track', id: '1', on: false })).toMatchObject({ success: true });
    expect(setFavorite).toHaveBeenCalledWith(
      'tx',
      { kind: 'track', id: '1', on: false },
      expect.anything(),
    );
    expect(await write({ kind: 'album', id: '1', on: true })).toMatchObject({
      error: { code: 'unsupported' },
    });
    for (const body of [
      { kind: 'track', id: '1' },
      { kind: 'track', id: 'has space', on: true },
      { kind: 'track', id: '1', on: true, extra: 1 },
    ])
      expect(await write(body)).toMatchObject({ error: { code: 'invalid-request' } });
    expect(setFavorite).toHaveBeenCalledTimes(1);
    favoriteKeys.mockResolvedValueOnce({ ...keys, track: [''] });
    expect(await call('/music/account-favorite-keys', { platform: 'tx' })).toMatchObject({
      error: { code: 'invalid-upstream' },
    });
  });

  it('写自建歌单交给包并核对答复；没声明能写的平台答不支持，名称超长或请求格式不对时答请求无效', async () => {
    const created = musicPlaylist('9', { ref: { platform: 'tx', id: '9' }, title: '夜航' });
    const writePlaylist = vi.fn(async (_platform: MusicPlatform, input: AccountPlaylistWrite) =>
      input.op === 'create' ? { changed: [], created } : { changed: ['1'] },
    );
    const provide = async (playlists?: { readonly nameLimit: number }) => {
      const capabilities = { ...CAPABILITIES, ...(playlists ? { playlists } : {}) };
      FIXTURES.qq = () =>
        fakeSource({
          platforms: () => [{ platform: 'tx', capabilities, account: null }],
          account: { profile: vi.fn(), checkIn: vi.fn(), writePlaylist },
        });
      const call = await service([await sourcePackage('qq')]);
      return (body: Record<string, unknown>) =>
        call('/music/account-playlist-write', { platform: 'tx', ...body });
    };
    const write = await provide({ nameLimit: 4 });
    expect(await write({ op: 'add', id: '9', tracks: ['1', '2'] })).toMatchObject({
      success: true,
      data: { changed: ['1'] },
    });
    expect(await write({ op: 'create', name: '夜航' })).toMatchObject({
      success: true,
      data: { created: { title: '夜航' } },
    });
    for (const body of [
      { op: 'create', name: '超过了四个字' },
      { op: 'create', name: ' ' },
      { op: 'add', id: '9', tracks: [] },
      { op: 'add', id: '9', tracks: ['1', '1'] },
      { op: 'delete', id: '9', tracks: ['1'] },
      { op: 'rename', id: '9', name: '夜航' },
    ])
      expect(await write(body)).toMatchObject({ error: { code: 'invalid-request' } });
    expect(writePlaylist).toHaveBeenCalledTimes(2);
    const refused = await provide();
    expect(await refused({ op: 'delete', id: '9' })).toMatchObject({
      error: { code: 'unsupported' },
    });
  });

  it('播放上报按曲目的平台交给包；没声明能上报的平台答不支持，请求格式不对时答请求无效', async () => {
    const reportPlay = vi.fn(async () => {});
    const account = { profile: vi.fn(), checkIn: vi.fn(), reportPlay };
    const provide = (playReports?: true) =>
      fakeSource({
        platforms: () => [
          { platform: 'tx', capabilities: { ...CAPABILITIES, playReports }, account: null },
        ],
        account,
      });
    const play = {
      ref: { platform: 'tx', id: '1' },
      startedAt: 5,
      listenedMs: 61_000,
      durationMs: 200_000,
    };
    FIXTURES.qq = () => provide(true);
    const call = await service([await sourcePackage('qq')]);
    expect(await call('/music/report-play', play)).toMatchObject({ success: true, data: {} });
    expect(reportPlay).toHaveBeenCalledWith(play, expect.anything());
    expect(await call('/music/report-play', { ...play, listenedMs: 0 })).toMatchObject({
      error: { code: 'invalid-request' },
    });
    FIXTURES.qq = () => provide();
    const silent = await service([await sourcePackage('qq')]);
    expect(await silent('/music/report-play', play)).toMatchObject({
      error: { code: 'unsupported' },
    });
    expect(reportPlay).toHaveBeenCalledTimes(1);
  });

  it('声明 fallback 的包让出别的包也提供的平台：状态、分派都归专用包', async () => {
    const shared = fakeSource({
      fallback: true,
      platforms: () => [
        { platform: 'tx', capabilities: CAPABILITIES, account: null },
        { platform: 'kw', capabilities: CAPABILITIES, account: null },
      ],
    });
    const own = fakeSource();
    FIXTURES.lxserver = () => shared;
    FIXTURES.qq = () => own;
    const call = await service([await sourcePackage('lxserver'), await sourcePackage('qq')]);
    expect(await call('/music/status')).toMatchObject({
      data: {
        sources: [
          { platform: 'tx', module: 'qq' },
          { platform: 'kw', module: 'lxserver' },
        ],
      },
    });
    await call('/music/search', { platform: 'tx', kind: 'track', query: '晴天', cursor: null });
    expect(own.search).toHaveBeenCalled();
    expect(shared.search).not.toHaveBeenCalled();
  });

  it('包给出的状态字段合进状态顶层，没有包给出的取未安装、未配置时的值', async () => {
    FIXTURES.ncm = () => fakeSource({ status: () => ({ ncm: 'loaded', unblock: true }) });
    const call = await service([await sourcePackage('ncm')]);
    expect(await call('/music/status')).toMatchObject({
      data: { ncm: 'loaded', unblock: true, lx: 'unconfigured', lxServer: null, lxHosted: false },
    });
  });

  it('包声明的管理路由经 /music/<名字> 调用：请求体原样交给包，兑现 undefined 时答状态，兑现 null 时照样答 null，超过上限答 400', async () => {
    const run = vi.fn(async (body: unknown) =>
      body === null ? undefined : body === 'none' ? null : { echo: body },
    );
    FIXTURES.ncm = () => fakeSource({ actions: { echo: { maxBodyBytes: 64, run } } });
    const call = await service([await sourcePackage('ncm')]);
    expect(await call('/music/echo', { enabled: true })).toMatchObject({
      success: true,
      data: { echo: { enabled: true } },
    });
    expect(await call('/music/echo', null)).toMatchObject({
      success: true,
      data: { platforms: ['tx'] },
    });
    expect(await call('/music/echo', 'none')).toMatchObject({ success: true, data: null });
    const large = await fetch(`${call.url}/music/echo`, {
      method: 'POST',
      body: JSON.stringify({ text: 'x'.repeat(100) }),
    });
    expect(large.status).toBe(400);
    expect(run).toHaveBeenCalledTimes(3);
    expect(await call('/music/nothing')).toMatchObject({
      success: false,
      error: { code: 'invalid-request' },
    });
  });

  describe('曲目缓存', () => {
    const track = (id: string) => ({
      ref: { platform: 'tx' as const, id },
      title: `曲目 ${id}`,
      subtitle: null,
      artists: [],
      album: null,
      durationMs: 1000,
      artwork: null,
      qualities: ['128k' as const],
      access: null,
    });

    it('答过的曲目不再问包，包答没有的也记下；invalidate 后先答旧的，后台重取', async () => {
      const tracks = vi.fn(async () => [track('7')]);
      let context: MusicSourceContext | null = null;
      FIXTURES.qq = (given) => {
        context = given;
        return fakeSource({ tracks });
      };
      const call = await service([await sourcePackage('qq')]);
      const body = { platform: 'tx', ids: ['7', '8'] };
      for (let round = 0; round < 2; round += 1)
        expect(await call('/music/tracks', body)).toMatchObject({
          data: [{ ref: { platform: 'tx', id: '7' } }],
        });
      expect(tracks).toHaveBeenCalledTimes(1);
      context!.invalidate();
      expect(await call('/music/tracks', body)).toMatchObject({
        data: [{ ref: { platform: 'tx', id: '7' } }],
      });
      await vi.waitFor(() => expect(tracks).toHaveBeenCalledTimes(2));
    });

    it('搜索与列表取到的曲目记进缓存，之后取曲目不问包', async () => {
      const tracks = vi.fn(async () => []);
      const page = (id: string) => ({
        items: [track(id)],
        nextCursor: null,
        total: 1,
        discardedCount: 0,
        owner: {
          ref: { platform: 'tx', id: '5' },
          title: '专辑',
          artists: [],
          artwork: null,
          releaseDate: null,
          trackCount: 1,
          kind: 'album',
        },
      });
      FIXTURES.qq = () =>
        fakeSource({
          platforms: () => [
            { platform: 'tx', capabilities: { ...CAPABILITIES, lists: ['album'] }, account: null },
          ],
          async search<K extends MusicSearchKind>(
            input: MusicSearchRequest & { readonly kind: K },
          ): Promise<MusicSearchResult<K>> {
            const result = readMusicSearchResult(page('7'), input.kind);
            if (!result) throw new Error('搜索结果无效');
            return result;
          },
          async list(input: MusicListRequest) {
            const result = readMusicListResult(page('8'), input.kind);
            if (!result) throw new Error('列表无效');
            return result;
          },
          tracks,
        });
      const call = await service([await sourcePackage('qq')]);
      await call('/music/search', { platform: 'tx', kind: 'track', query: '晴天', cursor: null });
      await call('/music/list', { kind: 'album', ref: { platform: 'tx', id: '5' }, cursor: null });
      expect(await call('/music/tracks', { platform: 'tx', ids: ['7', '8'] })).toMatchObject({
        data: [{ ref: { id: '7' } }, { ref: { id: '8' } }],
      });
      expect(tracks).not.toHaveBeenCalled();
    });
  });

  it('列表、艺人专辑与推荐的请求体不对时答 400，不交给包；包答没找到时答 404', async () => {
    const list = vi.fn(async () => {
      throw Object.assign(new Error('没有'), { code: 'not-found' });
    });
    const artistAlbums = vi.fn(async () => ({
      items: [],
      nextCursor: null,
      total: 0,
      discardedCount: 0,
    }));
    const discover = vi.fn(async () => []);
    FIXTURES.qq = () =>
      fakeSource({
        platforms: () => [
          {
            platform: 'tx',
            capabilities: {
              ...CAPABILITIES,
              lists: ['album', 'playlist', 'artist'],
              artistAlbums: true,
              discover: ['banners', 'new-tracks', 'new-albums'],
              discoverAreas: ['ea'],
            },
            account: null,
          },
        ],
        list,
        artistAlbums,
        discover,
      });
    const call = await service([await sourcePackage('qq')]);
    const status = async (path: string, body: unknown) =>
      (await fetch(call.url + path, { method: 'POST', body: JSON.stringify(body) })).status;
    const album = { kind: 'album', ref: { platform: 'tx', id: '5' }, cursor: null };
    for (const body of [
      { ...album, kind: 'track' },
      { ...album, cursor: 2 },
      { ...album, page: 1 },
      { ...album, ref: { platform: 'tx', id: '5', title: '专辑' } },
      { kind: 'album', ref: { platform: 'tx', id: '5' } },
    ])
      expect(await status('/music/list', body)).toBe(400);
    const artist = { ref: { platform: 'tx', id: '3' }, cursor: null };
    for (const body of [
      { ref: artist.ref },
      { ...artist, cursor: 2 },
      { ...artist, kind: 'album' },
      { ...artist, ref: { platform: 'tx', id: '3', name: '艺人' } },
    ])
      expect(await status('/music/artist-albums', body)).toBe(400);
    for (const body of [
      { platform: 'tx' },
      { platform: 'tx', kind: 'mv' },
      { platform: 'tx', kind: 'new-tracks' },
      { platform: 'tx', kind: 'new-albums', area: 'us' },
      { platform: 'tx', kind: 'banners', area: 'all' },
    ])
      expect(await status('/music/discover', body)).toBe(400);
    for (const body of [
      { platform: 'tx' },
      { platform: 'tx', kind: 'daily' },
      { platform: 'tx', kind: 'radar', area: 'all' },
      { platform: 'tx', kind: 'similar' },
      { platform: 'tx', kind: 'similar', seed: '' },
      { platform: 'tx', kind: 'radio', seed: '' },
      { platform: 'tx', kind: 'recent', seed: '5' },
    ])
      expect(await status('/music/personal', body)).toBe(400);
    expect(list).not.toHaveBeenCalled();
    expect(artistAlbums).not.toHaveBeenCalled();
    expect(discover).not.toHaveBeenCalled();
    expect(await status('/music/list', album)).toBe(404);
    expect(await status('/music/list', { ...album, ref: { platform: 'kg', id: '5' } })).toBe(501);
  });

  describe('取流', () => {
    const AUDIO = new TextEncoder().encode('audio-bytes');
    async function audioServer() {
      const server = createServer((_request, response) => {
        response.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': AUDIO.length });
        response.end(AUDIO);
      });
      SERVERS.push(server);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('端口无效');
      return `http://127.0.0.1:${address.port}`;
    }
    const resolveTo = (url: string, sourceName?: string) =>
      vi.fn<MusicSource['resolve']>(async (ref, quality) => ({
        ref,
        url,
        requestedQuality: quality,
        actualQuality: quality,
        expiresAt: null,
        unblocked: false,
        ...(sourceName ? { sourceName } : {}),
      }));

    it('包信任的源可以是本机地址，不信任时本机地址打不开；能播的音源名回报给包', async () => {
      const origin = await audioServer();
      const played = vi.fn();
      FIXTURES.qq = () =>
        fakeSource({
          resolve: resolveTo(`${origin}/a.mp3`, '野花'),
          trustedOrigin: () => origin,
          played,
        });
      FIXTURES.kugou = () =>
        fakeSource({
          platforms: () => [{ platform: 'kg', capabilities: CAPABILITIES, account: null }],
          resolve: resolveTo(`${origin}/b.mp3`),
        });
      const call = await service([await sourcePackage('qq'), await sourcePackage('kugou')]);
      const trusted = await fetch(`${call.url}/music/stream/tx/001.mp3?q=128k`);
      expect(trusted.status).toBe(200);
      expect(new Uint8Array(await trusted.arrayBuffer())).toEqual(AUDIO);
      expect(played).toHaveBeenCalledWith('tx', '野花', true);
      expect(await isSilent(fetch(`${call.url}/music/stream/kg/002.mp3?q=128k`))).toBe(true);
    });

    it('包调 invalidate 后，音频路由不再用之前取到的地址', async () => {
      const origin = await audioServer();
      const resolve = resolveTo(`${origin}/a.mp3`);
      let context: MusicSourceContext | null = null;
      FIXTURES.qq = (given) => {
        context = given;
        return fakeSource({ resolve, trustedOrigin: () => origin });
      };
      const call = await service([await sourcePackage('qq')]);
      const path = `${call.url}/music/stream/tx/001.mp3?q=128k`;
      await (await fetch(path)).arrayBuffer();
      await (await fetch(path)).arrayBuffer();
      expect(resolve).toHaveBeenCalledTimes(1);
      context!.invalidate();
      await (await fetch(path)).arrayBuffer();
      expect(resolve).toHaveBeenCalledTimes(2);
    });

    it('probe 按包信任的源试连，答 HTTP 状态码；不信任的本机地址试连失败', async () => {
      const origin = await audioServer();
      const contexts: MusicSourceContext[] = [];
      FIXTURES.qq = (given) => {
        contexts.push(given);
        return fakeSource({ trustedOrigin: () => origin });
      };
      FIXTURES.kugou = (given) => {
        contexts.push(given);
        return fakeSource({
          platforms: () => [{ platform: 'kg', capabilities: CAPABILITIES, account: null }],
        });
      };
      await service([await sourcePackage('qq'), await sourcePackage('kugou')]);
      const signal = new AbortController().signal;
      expect(await contexts[0]!.probe(`${origin}/a.mp3`, signal)).toBe(200);
      await expect(contexts[1]!.probe(`${origin}/a.mp3`, signal)).rejects.toThrow();
    });
  });
});
