import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { mkdtemp, mkdir, readFile, realpath, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, sep } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startMusicService, type MusicServiceOptions } from '../../music/musicService.ts';
import { COMPONENT_MARKER, componentDirectory } from '../../music/componentInstall.ts';
import { startBackend, type BackendServer } from '../../server.ts';
import { BACKEND_ORIGIN } from '../../../src/server/backendProtocol.ts';
import { isRecord } from '../../../src/server/musicObjects.ts';
import { readMusicVideo } from '../../../src/server/musicVideo.ts';
import { zipForRelease } from '../../../scripts/release/zip.mjs';
import { mirrorWorker } from '../../../tests/fixtures/mirrorWorker.ts';
import { isSilent } from '../../../tests/fixtures/silentAnswer.ts';

const DIRECTORIES: string[] = [];
const BACKENDS: BackendServer[] = [];
const UPSTREAMS: Server[] = [];
/** 先于删目录释放：曲目库的 SQLite 文件开着时 Windows 删不掉 */
const MUSICS: { dispose(): Promise<void> }[] = [];

afterEach(async () => {
  for (const music of MUSICS.splice(0)) await music.dispose();
  for (const backend of BACKENDS.splice(0)) await backend.close();
  for (const upstream of UPSTREAMS.splice(0)) {
    upstream.closeAllConnections();
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
  }
  const root = await realpath(tmpdir());
  for (const directory of DIRECTORIES.splice(0)) {
    const target = await realpath(directory);
    if (!target.startsWith(root + sep) || !basename(target).startsWith('theme-music-'))
      throw new Error('临时目录超出清理范围');
    await rm(target, { recursive: true, force: true });
  }
});

/** 仿造的网易云来源包：只提供能重取曲目的 `wy`，各方法都答空 */
const NETEASE_PACKAGE = `
exports.start = async () => ({
  platforms: () => [{
    platform: 'wy',
    capabilities: {
      search: ['track'], tracks: true, lists: [], artistAlbums: false,
      discover: [], discoverAreas: [], login: false, qualities: ['128k'],
    },
    account: null,
  }],
  search: async () => ({ items: [], nextCursor: null, total: 0, discardedCount: 0 }),
  tracks: async () => [],
  resolve: async () => Promise.reject(Object.assign(new Error(), { code: 'unsupported' })),
  dispose: async () => {},
});
`;

/**
 * 仿造的视频来源包：`bl` 的曲目都是视频，画面是 10 个字节；ID 为 `limited` 的取详情与画面参数时被限流，
 * `none` 没有缩略图、不报画面参数，`pending` 的详情一直不答
 */
const VIDEO_PACKAGE = `
const failure = (code) => Promise.reject(Object.assign(new Error(), { code }));
exports.start = async () => ({
  platforms: () => [{
    platform: 'bl',
    capabilities: {
      search: ['track'], tracks: false, lists: [], artistAlbums: false,
      discover: [], discoverAreas: [], login: false, qualities: ['128k'], videos: true,
    },
    account: null,
  }],
  search: async () => ({ items: [], nextCursor: null, total: 0, discardedCount: 0 }),
  resolve: () => failure('unsupported'),
  videoDetails: async (ref) =>
    ref.id === 'limited'
      ? failure('rate-limited')
      : ref.id === 'pending'
        ? new Promise(() => {})
        : { chapters: [{ start: 0, end: 5, title: '开场' }], chapterAuthor: null, subtitles: [] },
  openVideo: async (_ref, _signal, tier) => ({
    size: 10,
    async *read(start, end) {
      yield Buffer.from(tier === 16 ? 'abcdefghij' : '0123456789').subarray(start, end + 1);
    },
  }),
  videoTiers: async () => [{ id: 16, name: '360P 流畅', locked: null }],
  videoShots: async (ref) =>
    ref.id === 'none'
      ? null
      : {
          sheets: ['https://i0.hdslb.com/a.jpg'],
          columns: 10, rows: 10, width: 160, height: 90, times: [0, 6],
        },
  videoInfo: async () => ({
    followers: 1, publishedAt: null, description: null, plays: 2, likes: null, coins: null,
    favorites: null, tags: [], original: null, series: null, song: null,
  }),
  videoFormat: async (ref) =>
    ref.id === 'limited'
      ? failure('rate-limited')
      : ref.id === 'none'
        ? null
        : {
            codecs: 'avc1.64001F', width: 640, height: 480, frameRate: 30,
            bitrate: 413607, dynamicRange: 'sdr',
          },
  dispose: async () => {},
});
`;

/** 仿造的列表来源包：歌单 `9` 分两页，第一页 `1`、`2`，第二页 `3`；每答一页给 `themeListCalls` 加一 */
const LIST_PACKAGE = `
const track = (id) => ({
  ref: { platform: 'wy', id }, title: '曲目 ' + id, subtitle: null, artists: [], album: null,
  durationMs: 1000, artwork: null, qualities: ['128k'], access: null,
});
const owner = {
  ref: { platform: 'wy', id: '9' }, title: '歌单', cover: null, trackCount: 3, kind: 'playlist',
  description: null, playCount: null, updateNote: null,
};
exports.start = async () => ({
  platforms: () => [{
    platform: 'wy',
    capabilities: {
      search: [], tracks: false, lists: ['playlist'], artistAlbums: false, discover: [],
      discoverAreas: [], login: false, qualities: ['128k'],
    },
    account: null,
  }],
  search: async () => ({ items: [], nextCursor: null, total: 0, discardedCount: 0 }),
  resolve: async () => Promise.reject(Object.assign(new Error(), { code: 'unsupported' })),
  list: async (input) => {
    globalThis.themeListCalls = (globalThis.themeListCalls ?? 0) + 1;
    return input.cursor === null
      ? { owner, items: [track('1'), track('2')], nextCursor: '2', total: 3, discardedCount: 0 }
      : { owner, items: [track('3')], nextCursor: null, total: 3, discardedCount: 0 };
  },
  dispose: async () => {},
});
`;

/**
 * 仿造的登录着的网易云来源包：账号收藏的曲目分两页，第一页 `1`、`2`，第二页 `3`；退出登录后没有账号
 */
const SIGNED_IN_PACKAGE = `
let signed = true;
const track = (id) => ({
  ref: { platform: 'wy', id }, title: '曲目 ' + id, subtitle: null, artists: [], album: null,
  durationMs: 1000, artwork: null, qualities: ['128k'], access: null,
});
const entries = (ids) => ids.map((id) => ({ kind: 'track', item: track(id), addedAt: null }));
exports.start = async (context) => ({
  platforms: () => [{
    platform: 'wy',
    capabilities: {
      search: [], tracks: false, lists: [], artistAlbums: false, discover: [], discoverAreas: [],
      login: true, qualities: ['128k'], favorites: ['track'],
    },
    account: signed ? { nickname: '听众', vip: false } : null,
  }],
  actions: {
    'test-invalidate': { run: async () => { context.invalidate(); return {}; } },
  },
  search: async () => ({ items: [], nextCursor: null, total: 0, discardedCount: 0 }),
  resolve: async () => Promise.reject(Object.assign(new Error(), { code: 'unsupported' })),
  login: {
    start: async () => Promise.reject(Object.assign(new Error(), { code: 'unsupported' })),
    check: async () => 'signed-in',
    logout: async () => { signed = false; },
  },
  account: {
    profile: async () => Promise.reject(Object.assign(new Error(), { code: 'unsupported' })),
    checkIn: async () => Promise.reject(Object.assign(new Error(), { code: 'unsupported' })),
    favorites: async (_platform, input) =>
      input.cursor === null
        ? { items: entries(['1', '2']), nextCursor: '2', total: 3 }
        : { items: entries(['3']), nextCursor: null, total: 3 },
  },
  dispose: async () => {},
});
`;

async function neteasePackage(directory: string, code = NETEASE_PACKAGE): Promise<string> {
  await mkdir(directory, { recursive: true });
  await writeFile(
    join(directory, 'source.json'),
    JSON.stringify({ name: 'ncm', version: '1.0.0', protocol: 1 }),
  );
  await writeFile(join(directory, 'index.cjs'), code);
  return directory;
}

/** `netease` 时加载仿造的网易云来源包，状态里有网易云；给字符串时用它作包的代码 */
async function environment(netease: boolean | string = false) {
  const directory = await mkdtemp(join(tmpdir(), 'theme-music-'));
  DIRECTORIES.push(directory);
  await mkdir(join(directory, 'state'));
  const ncmDirectory = netease
    ? await neteasePackage(
        join(directory, 'ncm'),
        typeof netease === 'string' ? netease : NETEASE_PACKAGE,
      )
    : null;
  const identity = { version: '0.2.0', installId: randomUUID(), sessionId: randomUUID() };
  async function start() {
    const started = await startBackend({
      mirrorWorker,
      ...identity,
      directory,
      launchId: randomUUID(),
      parentAlive: () => true,
      ...(ncmDirectory ? { sourceDirectories: [ncmDirectory] } : {}),
    });
    BACKENDS.push(started);
    return started;
  }
  let backend = await start();
  function headers() {
    return {
      Origin: BACKEND_ORIGIN,
      Authorization: `Bearer ${backend.descriptor.token}`,
      'Content-Type': 'application/json',
    };
  }
  function request(path: string, body: unknown = {}) {
    return fetch(`http://127.0.0.1:${backend.descriptor.port}${path}`, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify(body),
    });
  }
  return {
    request,
    headers,
    directory,
    url: () => `http://127.0.0.1:${backend.descriptor.port}`,
    async restart() {
      await backend.close();
      backend = await start();
    },
  };
}

describe('音乐 HTTP 服务', () => {
  it('登记已下载的文件后，同一首的音频路由读这个文件；清单不合格时不收', async () => {
    const env = await environment(true);
    const path = join(env.directory, '晴天.flac');
    await writeFile(path, 'fLaC-local');
    const file = { ref: { platform: 'wy', id: '7' }, path, quality: 'flac' };
    expect((await env.request('/music/local-files', { files: [file] })).ok).toBe(true);
    for (const files of [undefined, [{ ...file, path: join(env.directory, 'source.json') }]])
      expect((await env.request('/music/local-files', { files })).status).toBe(400);
    const answer = await fetch(env.url() + '/music/stream/wy/7.mp3?q=320k');
    expect(answer.headers.get('content-type')).toBe('audio/flac');
    expect(await answer.text()).toBe('fLaC-local');
  });

  it('跨平台核对的结论存下后能查到，清除缓存后没有；不合格的请求不收', async () => {
    const env = await environment();
    const asked = { kind: 'track', ref: { platform: 'wy', id: '7' }, platform: 'tx' };
    const saved = async () => {
      const answer: unknown = await (await env.request('/music/match', asked)).json();
      return isRecord(answer) ? answer.data : null;
    };
    expect(await saved()).toEqual({ known: false });
    const write = { ...asked, id: 'x', recent: false };
    expect((await env.request('/music/match-save', write)).ok).toBe(true);
    expect(await saved()).toEqual({ known: true, id: 'x' });
    expect((await env.request('/music/cache-clear')).ok).toBe(true);
    expect(await saved()).toEqual({ known: false });
    for (const bad of [asked, { ...write, id: 7 }, { ...write, kind: 'mv' }, { ...write, more: 1 }])
      expect((await env.request('/music/match-save', bad)).status).toBe(400);
  });

  it('临时目录不可用时仍可启动和跳读，目录恢复后能统计并清除遗留文件', async () => {
    const env = await environment(`${NETEASE_PACKAGE}
      const start = exports.start;
      exports.start = async () => ({
        ...await start(),
        async open() {
          const bytes = Buffer.from('0123456789abcdef');
          return {
            size: 40 * 1024 * 1024,
            async *read(start, end) { yield bytes.subarray(start, end + 1); },
          };
        },
      });
    `);
    const directory = join(env.directory, 'state', 'music-shared');
    await rmdir(directory);
    await writeFile(directory, '已占用');
    await env.restart();
    const url = env.url() + '/music/stream/wy/7.mp3?q=128k';
    expect((await fetch(url + '&hold=1', { method: 'HEAD' })).status).toBe(200);
    const part = await fetch(url, { headers: { Range: 'bytes=4-7' } });
    expect(part.status).toBe(206);
    expect(await part.text()).toBe('4567');
    expect((await env.request('/music/cache-stats')).ok).toBe(false);
    expect((await env.request('/music/cache-clear')).ok).toBe(false);
    expect(await readFile(directory, 'utf8')).toBe('已占用');

    await rm(directory);
    await mkdir(directory);
    const stale = join(directory, 'track-old.part');
    const stats = async () => {
      const result = await (await env.request('/music/cache-stats')).json();
      if (!isRecord(result) || !isRecord(result.data) || typeof result.data.bytes !== 'number')
        throw new Error('无法读取缓存占用');
      return result.data.bytes;
    };
    const before = await stats();
    await writeFile(stale, Buffer.alloc(4096));
    expect(await stats()).toBe(before + 4096);
    expect((await env.request('/music/cache-clear')).ok).toBe(true);
    expect(existsSync(stale)).toBe(false);
    const cleared = await stats();
    await fetch(url + '&hold=1', { method: 'HEAD' });
    await vi.waitFor(async () => expect(await stats()).toBe(cleared + 16));
  });

  it('同一首的立体声、双耳和下混分别预取和跳读，回报来自已打开的音轨', async () => {
    const env = await environment(`
      exports.start = async (context) => ({
        platforms: () => [{
          platform: 'am', account: null,
          capabilities: {
            search: [], tracks: false, lists: [], artistAlbums: false, discover: [],
            discoverAreas: [], login: false, qualities: ['320k', 'flac'], audioExtension: 'm4a',
            mixes: context.audioMix ? ['binaural', 'downmix'] : [],
          },
        }],
        actions: { 'reset-audio': { async run() { context.invalidate(); return {}; } } },
        search: async () => ({}),
        resolve: async () => { throw Error('文件来源没有外部地址'); },
        async open(ref, quality, signal, mix) {
          const actualMix = ref.id === '8' ? 'stereo' : mix ?? 'stereo';
          const bytes = Buffer.from(quality + '/' + actualMix);
          return {
            size: bytes.length, requestedQuality: quality, actualQuality: null, actualMix,
            availableMixes: ref.id === '8' ? [] : ['binaural', 'downmix'],
            async *read(start, end) { yield bytes.subarray(start, end + 1); },
          };
        },
        async dispose() {},
      });
    `);
    const plain = env.url() + '/music/stream/am/7.m4a?q=flac';
    const headphones = plain + '&mix=binaural';
    const speakers = plain + '&mix=downmix';
    const report = async (path: string) => (await env.request('/music/audio-mix', { path })).json();
    expect((await fetch(headphones + '&hold=open', { method: 'HEAD' })).status).toBe(200);
    expect(await report(headphones)).toMatchObject({ data: { actualMix: null } });
    expect(await (await fetch(plain)).text()).toBe('flac/stereo');
    expect((await fetch(speakers + '&hold=1', { method: 'HEAD' })).status).toBe(200);
    const part = await fetch(headphones, { headers: { Range: 'bytes=5-' } });
    expect(part.status).toBe(206);
    expect(await part.text()).toBe('binaural');
    expect(await (await fetch(speakers)).text()).toBe('flac/downmix');
    expect(await report(headphones)).toMatchObject({ data: { actualMix: 'binaural' } });
    expect(await report(speakers)).toMatchObject({ data: { actualMix: 'downmix' } });
    const missing = speakers.replace('/7.m4a', '/8.m4a');
    expect(await (await fetch(missing)).text()).toBe('flac/stereo');
    expect(await report(missing)).toMatchObject({
      data: { actualMix: 'stereo', availableMixes: [] },
    });
    expect(await report(plain)).toMatchObject({
      data: { actualMix: 'stereo', availableMixes: ['binaural', 'downmix'] },
    });
    const stereoOnly = plain.replace('/7.m4a', '/8.m4a');
    expect(await report(stereoOnly)).toMatchObject({ data: { actualMix: null } });
    expect(await (await fetch(stereoOnly)).text()).toBe('flac/stereo');
    expect(await report(stereoOnly)).toMatchObject({
      data: { actualMix: 'stereo', availableMixes: [] },
    });
    for (const bad of [
      plain.replace('/7.', '/mv_7.'),
      plain.replace('/am/', '/bl/'),
      plain.replace('.m4a', '.mp3'),
    ])
      expect(await report(bad)).toMatchObject({ error: { code: 'invalid-request' } });
    await env.request('/music/reset-audio');
    expect(await report(headphones)).toMatchObject({ data: { actualMix: null } });
    for (const bad of [
      plain + '&mix=unknown',
      speakers + '&mix=binaural',
      speakers + '&resume=test',
      speakers.replace('/7.m4a', '/mv_7.m4a'),
      speakers.replace('/am/', '/bl/'),
    ]) {
      expect((await fetch(bad)).status).toBe(404);
    }
  });

  it('没有来源包仍可运行健康检查与插件状态，音乐状态不冒充可用', async () => {
    const env = await environment();
    expect(await (await env.request('/music/status')).json()).toEqual({
      protocol: 1,
      success: true,
      data: {
        platforms: [],
        sources: [],
        ncm: 'missing',
        lx: 'unconfigured',
        lxServer: null,
        lxHosted: false,
        unblock: false,
      },
    });
    const unavailable = await env.request('/music/search', {
      platform: 'tx',
      kind: 'track',
      query: '晨光',
      cursor: null,
    });
    expect(await unavailable.json()).toMatchObject({
      success: false,
      error: { code: 'not-installed' },
    });
    expect(await (await env.request('/plugin/status')).json()).toBeNull();
    const health = await fetch(env.url() + '/health', { headers: env.headers() });
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({ protocol: 1, version: '0.2.0' });
  });

  it('校验 Origin、令牌、方法与明确路由，不提供上游任意转发', async () => {
    const env = await environment();
    const noAuth = await fetch(env.url() + '/music/status', { method: 'POST' });
    expect(noAuth.status).toBe(403);
    const foreign = await fetch(env.url() + '/music/status', {
      method: 'POST',
      headers: { ...env.headers(), Origin: 'https://other.example.test' },
    });
    expect(foreign.status).toBe(403);
    expect((await env.request('/music/admin/restart')).status).toBe(404);
    expect((await fetch(env.url() + '/music/status', { headers: env.headers() })).status).toBe(404);
    expect(
      (
        await env.request('/music/search', {
          platform: 'tx',
          kind: 'track',
          query: 'x',
          cursor: null,
          url: 'http://127.0.0.1:9/',
        })
      ).status,
    ).toBe(400);
  });

  it('拒绝无效的搜索、取曲目与取地址请求体', async () => {
    const env = await environment();
    for (const body of [
      { platform: 'wy', kind: 'track', query: '', cursor: null },
      { platform: 'wy', kind: 'track', query: 'x', cursor: '' },
      { platform: 'wy', kind: 'track', query: 'x', cursor: 'a b' },
      { platform: 'wy', kind: 'track', query: 'x', cursor: 2 },
      { platform: 'wy', kind: 'track', query: 'x' },
      { platform: 'unknown', kind: 'track', query: 'x', cursor: null },
      { platform: 'tx', kind: 'track', query: 'x', page: 1 },
      { platform: 'wy', query: 'x', cursor: null },
      { platform: 'wy', kind: 'song', query: 'x', cursor: null },
    ])
      expect((await env.request('/music/search', body)).status).toBe(400);
    for (const body of [
      { platform: 'tx', ids: [] },
      { platform: 'tx', ids: ['a', 'a'] },
      { platform: 'tx', ids: [' '] },
      { platform: 'tx', ids: [7] },
      { platform: 'tx', ids: Array.from({ length: 101 }, (_, index) => String(index)) },
      { platform: 'tx', ids: ['a'], more: 1 },
      { platform: 'xx', ids: ['a'] },
    ])
      expect((await env.request('/music/tracks', body)).status).toBe(400);
    expect((await env.request('/music/status', { unexpected: true })).status).toBe(400);
    const extra = { ref: { instanceId: 'other', platform: 'tx', id: '0007' }, quality: 'flac' };
    expect((await env.request('/music/resolve', extra)).status).toBe(400);
  });

  it('没有包提供的平台：搜索、取曲目与取地址都答未安装', async () => {
    const env = await environment(true);
    for (const [path, body] of [
      ['/music/search', { platform: 'tx', kind: 'track', query: '晨光', cursor: null }],
      ['/music/tracks', { platform: 'kw', ids: ['1'] }],
      ['/music/resolve', { ref: { platform: 'kg', id: '0007' }, quality: 'flac' }],
    ] as const)
      expect(await (await env.request(path, body)).json()).toMatchObject({
        success: false,
        error: { code: 'not-installed' },
      });
  });

  it.each([
    ['曲目都是视频的包', VIDEO_PACKAGE],
    ['只有 MV、不声明 `videos` 的包', VIDEO_PACKAGE.replace(' videos: true,', '')],
  ])(
    '视频动作答分节、字幕、画面参数与带令牌的视频路由，取不到详情时与 MV 答空的；画面参数也能单独要；页面按路由取画面；没有视频接口的平台答不支持：%s',
    async (_kind, entry) => {
      const directory = await mkdtemp(join(tmpdir(), 'theme-music-'));
      DIRECTORIES.push(directory);
      const source = join(directory, 'bilibili');
      await mkdir(source);
      await writeFile(
        join(source, 'source.json'),
        JSON.stringify({ name: 'bilibili', version: '1.0.0', protocol: 1 }),
      );
      await writeFile(join(source, 'index.cjs'), entry);
      const backend = await startBackend({
        mirrorWorker,
        version: '0.2.0',
        installId: randomUUID(),
        sessionId: randomUUID(),
        launchId: randomUUID(),
        directory,
        parentAlive: () => true,
        sourceDirectories: [source],
      });
      BACKENDS.push(backend);
      const base = `http://127.0.0.1:${backend.descriptor.port}`;
      async function video(
        platform: string,
        id: string,
        action = 'video',
        extra: Record<string, unknown> = {},
      ): Promise<unknown> {
        const answer = await fetch(`${base}/music/${action}`, {
          method: 'POST',
          headers: {
            Origin: BACKEND_ORIGIN,
            Authorization: `Bearer ${backend.descriptor.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ ref: { platform, id }, ...extra }),
        });
        return answer.json();
      }
      const found = await video('bl', 'BV1PPYk6jEQr_41871804935');
      expect(found).toMatchObject({
        success: true,
        data: {
          chapters: [{ start: 0, end: 5, title: '开场' }],
          subtitles: [],
          format: { codecs: 'avc1.64001F', width: 640, frameRate: 30, dynamicRange: 'sdr' },
        },
      });
      // 详情与画面参数取不到时答空的，画面照常
      expect(await video('bl', 'limited')).toMatchObject({
        success: true,
        data: { chapters: [], chapterAuthor: null, subtitles: [], format: null },
      });
      expect(await video('bl', 'mv_1')).toMatchObject({
        success: true,
        data: {
          chapters: [],
          chapterAuthor: null,
          subtitles: [],
          stream: expect.stringMatching(/^\/music\/video\/bl\/mv_1\.mp4\?k=/),
          format: null,
        },
      });
      expect(await video('wy', '7')).toMatchObject({
        success: false,
        error: { code: 'unsupported' },
      });
      // 进度条缩略图：包答什么交什么，这首没有时答 null，没有包的平台不支持
      expect(await video('bl', 'BV1PPYk6jEQr_41871804935', 'video-shots')).toMatchObject({
        success: true,
        data: { shots: { columns: 10, times: [0, 6] } },
      });
      expect(await video('bl', 'none', 'video-shots')).toMatchObject({
        success: true,
        data: { shots: null },
      });
      expect(await video('wy', '7', 'video-shots')).toMatchObject({
        success: false,
        error: { code: 'unsupported' },
      });
      // 画面参数单独要：信息页不开视频页时用；包不报时答 null，取不到时照常报错，MV 不报
      expect(await video('bl', 'BV1PPYk6jEQr_41871804935', 'video-format')).toMatchObject({
        success: true,
        data: { format: { height: 480, bitrate: 413607 } },
      });
      expect(await video('bl', 'none', 'video-format')).toMatchObject({
        success: true,
        data: { format: null },
      });
      expect(await video('bl', 'limited', 'video-format')).toMatchObject({
        success: false,
        error: { code: 'rate-limited' },
      });
      expect(await video('bl', 'mv_1', 'video-format')).toMatchObject({
        success: true,
        data: { format: null },
      });
      expect(await video('wy', '7', 'video-format')).toMatchObject({
        success: false,
        error: { code: 'unsupported' },
      });
      // 视频信息：包答什么交什么，包没有实现时不支持
      expect(await video('bl', 'BV1PPYk6jEQr_41871804935', 'video-info')).toMatchObject({
        success: true,
        data: { info: { followers: 1, plays: 2 } },
      });
      expect(await video('wy', '7', 'video-info')).toMatchObject({
        success: false,
        error: { code: 'unsupported' },
      });
      const stream = readMusicVideo(isRecord(found) ? found.data : null)?.stream ?? '';
      const part = await fetch(base + stream, {
        headers: { Origin: BACKEND_ORIGIN, Range: 'bytes=2-4' },
      });
      expect(part.status).toBe(206);
      expect(part.headers.get('access-control-allow-origin')).toBe(BACKEND_ORIGIN);
      expect(await part.text()).toBe('234');
      // 选了档时视频路由带上档位，包按那一档交出画面；档位不是正整数时答 400 或 404
      expect(await video('bl', 'BV1PPYk6jEQr_41871804935')).toMatchObject({
        data: { tiers: [{ id: 16, name: '360P 流畅', locked: null }] },
      });
      const tiered = await video('bl', 'BV1PPYk6jEQr_41871804935', 'video', { tier: 16 });
      const path = readMusicVideo(isRecord(tiered) ? tiered.data : null)?.stream ?? '';
      expect(path).toMatch(/&q=16$/);
      const low = await fetch(base + path, {
        headers: { Origin: BACKEND_ORIGIN, Range: 'bytes=2-4' },
      });
      expect(await low.text()).toBe('cde');
      // 只要视频路由的路径时不等详情，路径与视频动作答的相同；MV 照样答，没声明视频的平台不支持
      expect(await video('bl', 'pending', 'video-stream')).toMatchObject({
        success: true,
        data: {
          stream: expect.stringMatching(/^\/music\/video\/bl\/pending\.mp4\?k=[0-9a-f]{32}$/),
        },
      });
      expect(await video('bl', 'BV1PPYk6jEQr_41871804935', 'video-stream', { tier: 16 })).toEqual({
        protocol: 1,
        success: true,
        data: { stream: path },
      });
      expect(await video('bl', 'mv_1', 'video-stream')).toMatchObject({ success: true });
      expect(await video('wy', '7', 'video-stream')).toMatchObject({
        success: false,
        error: { code: 'unsupported' },
      });
      expect(await video('bl', 'BV1PPYk6jEQr_41871804935', 'video', { tier: 0 })).toMatchObject({
        success: false,
      });
      const bad = await fetch(`${base}${stream}&q=x`, { headers: { Origin: BACKEND_ORIGIN } });
      expect(bad.status).toBe(404);
    },
  );

  it('音频路由的失败经管理路由按序号查询，参数只收非负整数', async () => {
    const env = await environment();
    expect(await (await env.request('/music/failures', { after: 0 })).json()).toEqual({
      protocol: 1,
      success: true,
      data: { latest: 0, items: [], sources: [] },
    });
    expect(await isSilent(fetch(`${env.url()}/music/stream/wy/7.mp3?q=320k`))).toBe(true);
    const answer: unknown = await (await env.request('/music/failures', { after: 0 })).json();
    expect(answer).toMatchObject({
      data: { items: [{ ref: { platform: 'wy', id: '7' }, code: 'not-installed' }] },
    });
    for (const body of [{}, { after: -1 }, { after: 1.5 }, { after: '0' }, { after: 0, more: 1 }])
      expect((await env.request('/music/failures', body)).status).toBe(400);
  });

  it('本地收藏走管理路由，不经来源包：加入、读键、分页、刷新、取消；参数不对答 400，不能重取曲目的平台答不支持', async () => {
    const env = await environment(true);
    const track = (id: string, platform = 'wy') => ({
      ref: { platform, id },
      title: `曲目 ${id}`,
      subtitle: null,
      artists: [],
      album: null,
      durationMs: 1000,
      artwork: null,
      qualities: ['128k'],
      access: null,
    });
    const post = async (path: string, body: unknown) => ({
      status: (await env.request(path, body)).status,
    });
    const added = await env.request('/music/favorites-add', { kind: 'track', items: [track('7')] });
    expect(added.status).toBe(200);
    expect(await added.json()).toMatchObject({ success: true, data: [{ ref: { id: '7' } }] });
    expect(await (await env.request('/music/favorites-keys')).json()).toMatchObject({
      data: { track: [['wy', '7', expect.any(Number)]] },
    });
    expect(
      await (await env.request('/music/favorites-list', { kind: 'track', cursor: null })).json(),
    ).toMatchObject({ data: { items: [{ kind: 'track', item: { title: '曲目 7' } }], total: 1 } });
    const refreshed = await env.request('/music/favorites-refresh', {
      kind: 'track',
      items: [{ ...track('7'), title: '改名' }, track('8')],
    });
    expect(await refreshed.json()).toMatchObject({ data: [{ ref: { id: '7' } }] });
    expect(
      await (
        await env.request('/music/favorites-remove', {
          kind: 'track',
          refs: [{ platform: 'wy', id: '7' }],
        })
      ).json(),
    ).toMatchObject({ data: { removed: 1 } });
    await env.restart();
    expect(await (await env.request('/music/favorites-keys')).json()).toMatchObject({
      data: { track: [] },
    });

    const many = Array.from({ length: 101 }, (_, index) => track(String(index + 1)));
    for (const [path, body] of [
      ['/music/favorites-keys', { more: 1 }],
      ['/music/favorites-list', { kind: 'radio', cursor: null }],
      ['/music/favorites-list', { kind: 'track', cursor: null, more: 1 }],
      ['/music/favorites-add', { kind: 'track', items: [] }],
      ['/music/favorites-add', { kind: 'track', items: many }],
      ['/music/favorites-add', { kind: 'track', items: [track('1'), track('1')] }],
      ['/music/favorites-add', { kind: 'track', items: [{ title: '缺字段' }] }],
      ['/music/favorites-add', { kind: 'album', items: [track('1')] }],
      ['/music/favorites-remove', { kind: 'track', refs: [] }],
      ['/music/favorites-remove', { kind: 'track', refs: [{ platform: 'wy' }] }],
    ] as const)
      expect((await post(path, body)).status, `${path} ${JSON.stringify(body).slice(0, 40)}`).toBe(
        400,
      );
    expect(
      (await post('/music/favorites-add', { kind: 'track', items: [track('1', 'tx')] })).status,
    ).toBe(501);
  });

  it('账号收藏读全一类后存档，重启后照样答给同一账号；退出登录后没有存档', async () => {
    const env = await environment(SIGNED_IN_PACKAGE);
    const saved = async () =>
      (await (await env.request('/music/account-favorites-saved', { kind: 'track' })).json()) as {
        data: { items: { item: { ref: { id: string } } }[] } | null;
      };
    expect((await saved()).data).toBeNull();
    for (const cursor of [null, '2'])
      expect(
        (await env.request('/music/account-favorites', { kind: 'track', cursor })).status,
      ).toBe(200);
    await vi.waitFor(async () =>
      expect((await saved()).data?.items.map((entry) => entry.item.ref.id)).toEqual([
        '1',
        '2',
        '3',
      ]),
    );
    await env.restart();
    expect((await saved()).data).toMatchObject({ total: 3 });
    expect((await env.request('/music/account-favorites-saved', { kind: 'radio' })).status).toBe(
      400,
    );
    await env.request('/music/logout', {});
    expect((await saved()).data).toBeNull();
  });

  it('再次登录后没有存档：昵称相同的另一个账号拿不到上一次登录存下的收藏', async () => {
    const env = await environment(SIGNED_IN_PACKAGE);
    const saved = async () =>
      (
        (await (await env.request('/music/account-favorites-saved', { kind: 'track' })).json()) as {
          data: unknown;
        }
      ).data;
    for (const cursor of [null, '2'])
      await env.request('/music/account-favorites', { kind: 'track', cursor });
    await vi.waitFor(async () => expect(await saved()).not.toBeNull());
    expect((await env.request('/music/login-check', { key: 'k' })).status).toBe(200);
    expect(await saved()).toBeNull();
  });

  it('来源包触发 invalidate 时一并清理该平台的账号收藏存档', async () => {
    const env = await environment(SIGNED_IN_PACKAGE);
    const saved = async () =>
      (
        (await (await env.request('/music/account-favorites-saved', { kind: 'track' })).json()) as {
          data: unknown;
        }
      ).data;
    for (const cursor of [null, '2'])
      await env.request('/music/account-favorites', { kind: 'track', cursor });
    await vi.waitFor(async () => expect(await saved()).not.toBeNull());
    expect((await env.request('/music/test-invalidate', {})).status).toBe(200);
    await vi.waitFor(async () => expect(await saved()).toBeNull());
  });

  it('歌单读过一遍就存下各页；再读时第一页照常问来源包，续页答存档', async () => {
    const env = await environment(LIST_PACKAGE);
    const ref = { platform: 'wy', id: '9' };
    const calls = () => Number(Reflect.get(globalThis, 'themeListCalls') ?? 0);
    const list = (cursor: string | null) =>
      env.request('/music/list', { kind: 'playlist', ref, cursor });
    const before = calls();
    expect((await list(null)).status).toBe(200);
    expect((await list('2')).status).toBe(200);
    const saved = (await (
      await env.request('/music/list-saved', { kind: 'playlist', ref })
    ).json()) as { data: { items: { ref: { id: string } }[] }[] };
    expect(saved.data.map((page) => page.items.map((track) => track.ref.id))).toEqual([
      ['1', '2'],
      ['3'],
    ]);
    await list(null);
    await list('2');
    expect(calls() - before).toBe(3);
    expect(
      (await env.request('/music/list-saved', { kind: 'playlist', ref, cursor: null })).status,
    ).toBe(400);
  });

  it('在线音乐缓存的占用含账号收藏的存档，清空后存档也没了', async () => {
    const env = await environment(SIGNED_IN_PACKAGE);
    const stats = async () =>
      ((await (await env.request('/music/cache-stats')).json()) as { data: { bytes: number } })
        .data;
    const saved = async () =>
      (
        (await (await env.request('/music/account-favorites-saved', { kind: 'track' })).json()) as {
          data: unknown;
        }
      ).data;
    for (const cursor of [null, '2'])
      await env.request('/music/account-favorites', { kind: 'track', cursor });
    await vi.waitFor(async () => expect(await saved()).not.toBeNull());
    const before = (await stats()).bytes;
    expect((await env.request('/music/cache-clear')).status).toBe(200);
    expect(await saved()).toBeNull();
    expect(await stats()).toMatchObject({ count: 0 });
    expect((await stats()).bytes).toBeLessThan(before);
    expect((await env.request('/music/cache-clear', { all: true })).status).toBe(400);
  });
});

describe('组件安装', () => {
  async function service(extra: MusicServiceOptions = {}) {
    const directory = await mkdtemp(join(tmpdir(), 'theme-music-'));
    DIRECTORIES.push(directory);
    const music = await startMusicService(directory, extra);
    const server = createServer((request, response) => void music.handle(request, response));
    UPSTREAMS.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('端口无效');
    MUSICS.push(music);
    const url = `http://127.0.0.1:${address.port}`;
    return async (path: string, body: unknown = {}): Promise<unknown> =>
      (await fetch(url + path, { method: 'POST', body: JSON.stringify(body) })).json();
  }

  it('来源包：没登记时答不支持；登记后在后台安装，装好就加载，状态列出它的平台', async () => {
    const plain = await service();
    expect(await plain('/music/components')).toEqual(
      expect.objectContaining({ success: true, data: [] }),
    );
    for (const name of ['ncm', 'lxserver'])
      expect(await plain('/music/install', { name })).toMatchObject({
        success: false,
        error: { code: 'unsupported' },
      });

    const encode = (text: string) => new TextEncoder().encode(text);
    const zip = await zipForRelease([
      { path: 'source.json', bytes: encode('{"name":"ncm","version":"1.0.0","protocol":1}') },
      { path: 'index.cjs', bytes: encode(NETEASE_PACKAGE) },
    ]);
    const components = join(await mkdtemp(join(tmpdir(), 'theme-music-ncm-')), 'components');
    DIRECTORIES.push(dirname(components));
    const component = {
      name: 'ncm',
      version: '1.0.0',
      protocol: 1,
      platforms: ['wy' as const],
      url: 'https://cnb.example.test/ncm-1.0.0.zip',
      size: zip.length,
      sha256: createHash('sha256').update(zip).digest('hex'),
      unpackedSize: zip.length,
      licenses: ['MIT'],
    };
    const call = await service({
      packages: { components, descriptors: [component], fetch: async () => new Response(zip) },
    });
    expect(await call('/music/status')).toMatchObject({ data: { platforms: [], ncm: 'missing' } });
    expect(await call('/music/install', { name: 'ncm' })).toMatchObject({
      success: true,
      data: { package: { version: '1.0.0', size: zip.length }, failure: null },
    });
    await vi.waitFor(async () =>
      expect(await call('/music/status')).toMatchObject({ data: { platforms: ['wy'] } }),
    );
    expect(await call('/music/components')).toMatchObject({
      data: [{ name: 'ncm', phase: 'installed' }],
    });
    expect(existsSync(join(componentDirectory(components, 'ncm', '1.0.0'), COMPONENT_MARKER))).toBe(
      true,
    );
  });

  it('按包名列出、安装与卸载：登记了描述的包都能装，协议版本不符的不提供；开发时直接加载的包算装好', async () => {
    const encode = (text: string) => new TextEncoder().encode(text);
    const zip = await zipForRelease([
      { path: 'source.json', bytes: encode('{"name":"qq","version":"0.1.0","protocol":1}') },
      { path: 'index.cjs', bytes: encode(NETEASE_PACKAGE.replace("'wy'", "'tx'")) },
    ]);
    const root = await mkdtemp(join(tmpdir(), 'theme-music-qq-'));
    DIRECTORIES.push(root);
    const described = (name: string, protocol: number) => ({
      name,
      version: '0.1.0',
      protocol,
      platforms: ['tx' as const],
      url: `https://cnb.example.test/${name}-0.1.0.zip`,
      size: zip.length,
      sha256: createHash('sha256').update(zip).digest('hex'),
      unpackedSize: zip.length,
      licenses: ['MIT'],
    });
    const call = await service({
      sourceDirectories: [await neteasePackage(join(root, 'ncm'))],
      packages: {
        components: join(root, 'components'),
        descriptors: [described('qq', 1), described('kugou', 2)],
        fetch: async () => new Response(zip),
      },
    });
    expect(await call('/music/components')).toMatchObject({
      success: true,
      data: [
        { name: 'qq', phase: 'missing', package: { version: '0.1.0', size: zip.length } },
        { name: 'ncm', phase: 'installed', package: null },
      ],
    });
    expect(await call('/music/install', { name: 'kugou' })).toMatchObject({
      error: { code: 'unsupported' },
    });
    for (const body of [{ name: 'QQ' }, { name: 'qq', more: 1 }, {}])
      expect(await call('/music/install', body)).toMatchObject({
        error: { code: 'invalid-request' },
      });
    expect(await call('/music/install', { name: 'qq' })).toMatchObject({
      success: true,
      data: { package: { version: '0.1.0' }, failure: null },
    });
    await vi.waitFor(async () =>
      expect(await call('/music/status')).toMatchObject({
        data: {
          sources: [
            { platform: 'wy', module: 'ncm' },
            { platform: 'tx', module: 'qq' },
          ],
        },
      }),
    );
    expect(
      await call('/music/uninstall', { component: 'qq', favorites: false, sources: false }),
    ).toMatchObject({ data: { failed: null, restart: false } });
    expect(await call('/music/components')).toMatchObject({
      data: [{ name: 'qq', phase: 'missing' }, { name: 'ncm' }],
    });
    expect(await call('/music/status')).toMatchObject({ data: { platforms: ['wy'] } });
  });
});
