import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { startMusicClient } from '../../../src/playback/musicClient.ts';
import {
  BackendRequestError,
  type BackendConnection,
} from '../../../src/server/backendConnection.ts';
import type { MusicResolveRequest } from '../../../src/server/musicProtocol.ts';
import type { MusicTrack } from '../../../src/server/musicObjects.ts';
import { musicStatusSources, musicTrack } from '../../fixtures/music.ts';

const TRACK: MusicTrack = {
  ref: { platform: 'wy', id: '0012' },
  title: '歌曲',
  subtitle: null,
  artists: [],
  album: null,
  durationMs: null,
  artwork: null,
  qualities: ['flac'],
  access: null,
};
const PAGE = { items: [TRACK], nextCursor: null, total: null, discardedCount: 0 };
const RESOURCE = {
  ref: TRACK.ref,
  url: 'https://audio.example.test/12.flac',
  requestedQuality: 'flac',
  actualQuality: 'flac',
  expiresAt: null,
  unblocked: false,
};
const INPUT: MusicResolveRequest = { ref: TRACK.ref, quality: 'flac' };
const QUERY = { platform: 'wy', kind: 'track', query: '歌曲', cursor: null } as const;
const READY = {
  platforms: ['wy'],
  sources: musicStatusSources(['wy']),
  ncm: 'loaded',
  lx: 'unconfigured',
  lxServer: null,
  lxHosted: false,
  unblock: false,
};
const reply = (data: unknown) => ({ protocol: 1, success: true, data });

function setup() {
  const request = vi.fn<BackendConnection['request']>();
  const client = startMusicClient({ request });
  onTestFinished(() => client.dispose());
  return { request, client };
}

function deferred() {
  let resolve: (value: unknown) => void = () => {};
  let reject: (error: unknown) => void = () => {};
  const promise = new Promise<unknown>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

describe('音乐客户端', () => {
  it('只接受来源回报的已知混音，尚未确认不算立体声', async () => {
    const { request, client } = setup();
    const path = 'http://127.0.0.1:5140/music/stream/am/7.m4a?q=flac&mix=binaural';
    for (const actualMix of ['binaural', 'downmix', 'stereo', null]) {
      request.mockResolvedValueOnce(reply({ actualMix, other: 1 }));
      await expect(client.audioMix(path)).resolves.toEqual({ actualMix });
    }
    for (const availableMixes of [[], ['downmix'], ['binaural', 'downmix']]) {
      request.mockResolvedValueOnce(reply({ actualMix: 'stereo', availableMixes }));
      await expect(client.audioMix(path)).resolves.toEqual({ actualMix: 'stereo', availableMixes });
    }
    for (const availableMixes of [['atmos'], null, ['binaural', 'binaural']]) {
      request.mockResolvedValueOnce(reply({ actualMix: 'stereo', availableMixes }));
      await expect(client.audioMix(path)).resolves.toEqual({ actualMix: 'stereo' });
    }
    request.mockResolvedValueOnce(reply({ actualMix: 'binaural', availableMixes: [] }));
    await expect(client.audioMix(path)).resolves.toEqual({ actualMix: 'binaural' });
    request.mockResolvedValueOnce(reply({ actualMix: 'atmos' }));
    await expect(client.audioMix(path)).rejects.toMatchObject({ code: 'invalid-response' });
  });

  it('下载只发曲目身份与音质，答临时文件；本机写不进时答 null，格式不对算无效应答', async () => {
    const { request, client } = setup();
    const file = { path: 'C:\\t\\a.flac', extension: 'flac', bytes: 9, quality: null };
    request.mockResolvedValueOnce(reply({ file: { ...file, secret: 'private' } }));
    await expect(client.download(INPUT)).resolves.toEqual(file);
    expect(request.mock.calls[0]?.slice(0, 2)).toEqual(['/music/download', INPUT]);
    request.mockResolvedValueOnce(reply({ file: null }));
    await expect(client.download(INPUT)).resolves.toBeNull();
    for (const bad of [{ ...file, extension: 'exe' }, { ...file, bytes: 0 }, undefined]) {
      request.mockResolvedValueOnce(reply({ file: bad }));
      await expect(client.download(INPUT)).rejects.toMatchObject({ code: 'invalid-response' });
    }
    const progress = { received: 4, size: null };
    request.mockResolvedValueOnce(reply({ progress }));
    await expect(client.downloadProgress(TRACK.ref)).resolves.toEqual(progress);
  });

  it('列出各来源包的安装状态，按包名开始安装', async () => {
    const { request, client } = setup();
    const state = { package: null, phase: 'missing', received: 0, failure: null };
    const back = {
      name: 'ncm',
      ...state,
      installed: '1.0.2026123001',
      update: state,
      revert: true,
    };
    request.mockResolvedValueOnce(reply([{ name: 'qq', ...state, secret: 'private' }, back]));
    request.mockResolvedValueOnce(reply({ ...state, secret: 'private' }));
    expect(await client.components()).toEqual([
      { name: 'qq', ...state, installed: null, update: null },
      back,
    ]);
    expect(await client.install('qq')).toEqual(state);
    request.mockResolvedValueOnce(reply({}));
    await client.moduleCatalog({ root: '清单原文', nightly: null });
    expect(request.mock.calls.map(([path, body]) => [path, body])).toEqual([
      ['/music/components', {}],
      ['/music/install', { name: 'qq' }],
      ['/music/module-catalog', { root: '清单原文', nightly: null }],
    ]);
    for (const answer of [[{ name: 'qq', ...state, phase: 'loaded' }], [{ ...state }], state]) {
      request.mockResolvedValueOnce(reply(answer));
      await expect(client.components()).rejects.toMatchObject({ code: 'invalid-response' });
    }
  });

  it('按类别搜索：请求带上类别，按这一类读结果，别的平台或别的类别都当无效应答', async () => {
    const { request, client } = setup();
    const album = {
      ref: { platform: 'wy', id: '2098348' },
      title: 'modal soul',
      artists: [],
      artwork: null,
      releaseDate: null,
      trackCount: 14,
      kind: null,
    };
    const albums = { ...PAGE, items: [album] };
    const query = { ...QUERY, kind: 'album' } as const;
    request.mockResolvedValueOnce(reply(albums));
    expect(await client.search(query)).toEqual(albums);
    expect(request.mock.calls[0][1]).toEqual(query);
    request.mockResolvedValueOnce(reply(PAGE));
    await expect(client.search(query)).rejects.toMatchObject({ code: 'invalid-response' });
    const other = { ...album, ref: { platform: 'tx', id: '0012' } };
    request.mockResolvedValueOnce(reply({ ...PAGE, items: [other] }));
    await expect(client.search(query)).rejects.toMatchObject({ code: 'invalid-response' });
  });

  it('经同一连接读取配置、搜索和播放地址，只返回协议字段', async () => {
    const { request, client } = setup();
    request.mockResolvedValueOnce(reply({ ...READY, secret: 'private' }));
    expect(await client.status()).toEqual(READY);
    request.mockResolvedValueOnce(reply({ ...PAGE, secret: 'private' }));
    expect(await client.search(QUERY)).toEqual(PAGE);
    request.mockResolvedValueOnce(reply({ ...RESOURCE, secret: 'private' }));
    expect(await client.resolve(INPUT)).toEqual(RESOURCE);
    expect(request.mock.calls.map(([path, body]) => [path, body])).toEqual([
      ['/music/status', {}],
      ['/music/search', QUERY],
      ['/music/resolve', INPUT],
    ]);
  });

  it.each([200, 400, 503, 504])(
    'HTTP %i 的已知音乐失败保留错误码，不传播响应原文',
    async (status) => {
      const { request, client } = setup();
      const body = {
        protocol: 1,
        success: false,
        error: { code: 'authentication', message: '敏感的原始响应' },
      };
      if (status === 200) request.mockResolvedValueOnce(body);
      else request.mockRejectedValueOnce(new BackendRequestError(status, body));
      await expect(client.search(QUERY)).rejects.toMatchObject({
        code: 'authentication',
        message: '音乐请求失败',
      });
    },
  );

  it.each([
    [new BackendRequestError(403, null), 'backend-unavailable'],
    [new Error('网络失败和敏感地址'), 'backend-unavailable'],
    [new SyntaxError('响应不是 JSON'), 'invalid-response'],
    [new BackendRequestError(503, { protocol: 2, success: false }), 'invalid-response'],
    [new BackendRequestError(503, reply(READY)), 'invalid-response'],
  ])('区分连接失败与协议失败 %#', async (error, code) => {
    const { request, client } = setup();
    request.mockRejectedValueOnce(error);
    await expect(client.status()).rejects.toMatchObject({ code, message: '音乐请求失败' });
  });

  it('不同平台请求彼此独立，取消旧查询后晚答不被交回', async () => {
    const { request, client } = setup();
    const old = deferred();
    const controller = new AbortController();
    request.mockReturnValueOnce(old.promise);
    const previous = client.search(QUERY, { signal: controller.signal });
    const rejected = expect(previous).rejects.toMatchObject({ code: 'cancelled' });
    controller.abort();
    const txPage = { ...PAGE, items: [{ ...TRACK, ref: { ...TRACK.ref, platform: 'tx' } }] };
    request.mockResolvedValueOnce(reply(txPage));
    expect(await client.search({ ...QUERY, platform: 'tx' })).toEqual(txPage);
    old.resolve(reply(PAGE));
    await rejected;
    expect(request.mock.calls[0][2]?.signal?.aborted).toBe(true);
    expect(request.mock.calls[1][2]?.signal?.aborted).toBe(false);
  });

  it.each(['成功', '失败'])('释放后丢弃迟到的%s，后续请求也不发出', async (outcome) => {
    const { request, client } = setup();
    const held = deferred();
    request.mockReturnValueOnce(held.promise);
    const pending = client.resolve(INPUT);
    const rejected = expect(pending).rejects.toMatchObject({ code: 'cancelled' });
    client.dispose();
    if (outcome === '成功') held.resolve(reply(RESOURCE));
    else held.reject(new Error('迟到错误'));
    await rejected;
    await expect(client.status()).rejects.toMatchObject({ code: 'cancelled' });
    expect(request.mock.calls[0][2]?.signal?.aborted).toBe(true);
    expect(request.mock.calls).toHaveLength(1);
  });

  it('已取消的请求不进入连接', async () => {
    const { request, client } = setup();
    const controller = new AbortController();
    controller.abort();
    await expect(client.status({ signal: controller.signal })).rejects.toMatchObject({
      code: 'cancelled',
    });
    expect(request.mock.calls).toHaveLength(0);
  });

  it('超时传递给连接并归一为明确的音乐失败', async () => {
    const { request, client } = setup();
    request.mockImplementationOnce(async (_path, _input, options) => {
      const signal = options?.signal;
      if (!signal) throw new Error('缺少请求信号');
      return new Promise<unknown>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    });
    await expect(client.status({ timeoutMs: 10 })).rejects.toMatchObject({ code: 'timeout' });
    request.mockResolvedValueOnce(reply(READY));
    expect(await client.status()).toEqual(READY);
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY, 2147483648])(
    '拒绝无效超时时间 %s',
    async (timeoutMs) => {
      const { client } = setup();
      await expect(client.status({ timeoutMs })).rejects.toMatchObject({ code: 'invalid-request' });
    },
  );

  it.each([
    { ...PAGE, items: [{ ...TRACK, ref: { ...TRACK.ref, platform: 'tx' } }] },
    { ...PAGE, items: [TRACK, { ...TRACK, ref: { platform: 'tx', id: '0013' } }] },
  ])('拒绝含其他平台曲目的结果 %#', async (data) => {
    const { request, client } = setup();
    request.mockResolvedValueOnce(reply(data));
    await expect(client.search(QUERY)).rejects.toMatchObject({ code: 'invalid-response' });
  });

  it.each([
    { ...RESOURCE, ref: { ...TRACK.ref, id: '12' } },
    { ...RESOURCE, ref: { ...TRACK.ref, platform: 'tx' } },
    { ...RESOURCE, requestedQuality: '320k' },
  ])('拒绝属于其他曲目或请求音质的资源 %#', async (data) => {
    const { request, client } = setup();
    request.mockResolvedValueOnce(reply(data));
    await expect(client.resolve(INPUT)).rejects.toMatchObject({ code: 'invalid-response' });
  });

  it('等待期间调用方改了输入对象，仍按发送时身份核对资源', async () => {
    const { request, client } = setup();
    const held = deferred();
    request.mockReturnValueOnce(held.promise);
    const input = { ref: { ...TRACK.ref }, quality: INPUT.quality };
    const pending = client.resolve(input);
    input.ref.id = 'other';
    held.resolve(reply(RESOURCE));
    expect(await pending).toEqual(RESOURCE);
    expect(request.mock.calls[0][1]).toEqual(INPUT);
  });

  it('按 ID 取曲目，拒绝其他平台、没请求过与重复的曲目', async () => {
    const { request, client } = setup();
    const input = { platform: 'wy', ids: ['0012', '0013'] } as const;
    request.mockResolvedValueOnce(reply([TRACK]));
    expect(await client.tracks(input)).toEqual([TRACK]);
    expect(request.mock.calls[0]?.slice(0, 2)).toEqual(['/music/tracks', input]);
    for (const data of [
      [{ ...TRACK, ref: { platform: 'tx', id: '0012' } }],
      [{ ...TRACK, ref: { platform: 'wy', id: '0014' } }],
      [TRACK, TRACK],
    ]) {
      request.mockResolvedValueOnce(reply(data));
      await expect(client.tracks(input)).rejects.toMatchObject({ code: 'invalid-response' });
    }
  });

  it('在线列表带上类别、引用与游标，拒绝列表身份或曲目平台对不上的答复', async () => {
    const { request, client } = setup();
    const ALBUM = {
      ref: { platform: 'wy', id: '5' } as const,
      title: '专辑',
      artists: [],
      artwork: null,
      releaseDate: null,
      trackCount: 1,
      kind: 'album',
    };
    const input = { kind: 'album', ref: ALBUM.ref, cursor: null } as const;
    request.mockResolvedValueOnce(reply({ ...PAGE, owner: ALBUM }));
    expect(await client.list(input)).toEqual({ ...PAGE, owner: ALBUM });
    expect(request.mock.calls[0]?.slice(0, 2)).toEqual(['/music/list', input]);
    for (const data of [
      { ...PAGE, owner: { ...ALBUM, ref: { platform: 'wy', id: '6' } } },
      { ...PAGE, items: [{ ...TRACK, ref: { platform: 'tx', id: '0012' } }], owner: ALBUM },
      PAGE,
    ]) {
      request.mockResolvedValueOnce(reply(data));
      await expect(client.list(input)).rejects.toMatchObject({ code: 'invalid-response' });
    }
  });

  it('艺人专辑带上引用与游标，拒绝混进别的平台专辑的答复', async () => {
    const { request, client } = setup();
    const album = {
      ref: { platform: 'wy', id: '5' },
      title: '专辑',
      artists: [],
      artwork: null,
      releaseDate: null,
      trackCount: 4,
      kind: 'ep',
      subType: 'remix',
    } as const;
    const page = { items: [album], nextCursor: '1', total: 52, discardedCount: 0 };
    const input = { ref: { platform: 'wy', id: '3' }, cursor: null } as const;
    request.mockResolvedValueOnce(reply(page));
    expect(await client.artistAlbums(input)).toEqual(page);
    expect(request.mock.calls[0]?.slice(0, 2)).toEqual(['/music/artist-albums', input]);
    for (const data of [
      { ...page, items: [{ ...album, ref: { platform: 'tx', id: '5' } }] },
      { ...page, items: [{ ...album, kind: 'boxset' }] },
    ]) {
      request.mockResolvedValueOnce(reply(data));
      await expect(client.artistAlbums(input)).rejects.toMatchObject({ code: 'invalid-response' });
    }
  });

  it('公共推荐按类与地区请求；横幅与榜单的结构不对、条目重复或榜单超过三名都算答复无效', async () => {
    const { request, client } = setup();
    const chart = {
      chart: {
        ref: { platform: 'wy', id: '3778678' },
        title: '热歌榜',
        cover: null,
        trackCount: 200,
        kind: 'chart',
        description: null,
        playCount: 1,
        updateNote: '刚刚更新',
      },
      region: null,
      updatedAt: 5000,
      entries: [{ track: TRACK, previous: 2, since: 1000 }],
    };
    const banner = {
      label: '新歌首发',
      image: 'https://p1.music.126.net/a.jpg',
      target: { kind: 'track', track: TRACK },
    };
    request.mockResolvedValueOnce(reply([TRACK]));
    expect(await client.discover({ kind: 'new-tracks', area: 'jp' })).toEqual([TRACK]);
    request.mockResolvedValueOnce(reply([chart]));
    expect(await client.discover({ kind: 'charts' })).toEqual([chart]);
    // 按涨幅排的榜没有上期名次，省略 previous，与新上榜的 null 区分
    const unranked = { ...chart, entries: [{ track: TRACK, since: null }] };
    request.mockResolvedValueOnce(reply([unranked]));
    expect(await client.discover({ kind: 'charts' })).toEqual([unranked]);
    request.mockResolvedValueOnce(reply([banner]));
    expect(await client.discover({ kind: 'banners' })).toEqual([banner]);
    expect(request.mock.calls.map(([path, body]) => [path, body])).toEqual([
      ['/music/discover', { kind: 'new-tracks', area: 'jp' }],
      ['/music/discover', { kind: 'charts' }],
      ['/music/discover', { kind: 'charts' }],
      ['/music/discover', { kind: 'banners' }],
    ]);
    const entry = chart.entries[0];
    for (const [kind, data] of [
      ['charts', [{ ...chart, entries: [entry, entry, entry, entry] }]],
      ['charts', [{ ...chart, chart: { ...chart.chart, kind: 'playlist' } }]],
      ['charts', [{ ...chart, region: 'cn' }]],
      ['charts', [{ ...chart, entries: [{ ...entry, previous: 0 }] }]],
      ['banners', [banner, banner]],
      ['banners', [{ ...banner, target: { kind: 'playlist', track: TRACK } }]],
      ['banners', [{ ...banner, image: 'javascript:alert(1)' }]],
    ] as const) {
      request.mockResolvedValueOnce(reply(data));
      await expect(client.discover({ kind })).rejects.toMatchObject({
        code: 'invalid-response',
      });
    }
  });

  it('扫码登录、退出与解灰开关经同一连接，登录请求带平台，答复要与请求的结果一致', async () => {
    const { request, client } = setup();
    const code = { key: 'unikey', image: 'data:image/png;base64,iVBORw0KGgo=' };
    request.mockResolvedValueOnce(reply(code));
    expect(await client.loginStart('tx')).toEqual(code);
    request.mockResolvedValueOnce(reply({ state: 'scanned' }));
    expect(await client.loginCheck('tx', 'unikey')).toBe('scanned');
    request.mockResolvedValueOnce(reply(READY));
    expect(await client.logout('wy')).toEqual(READY);
    request.mockResolvedValueOnce(reply({ ...READY, unblock: true }));
    expect(await client.setUnblock(true)).toEqual({ ...READY, unblock: true });
    expect(request.mock.calls.map(([path, body]) => [path, body])).toEqual([
      ['/music/login-start', { platform: 'tx' }],
      ['/music/login-check', { platform: 'tx', key: 'unikey' }],
      ['/music/logout', { platform: 'wy' }],
      ['/music/unblock', { enabled: true }],
    ]);
    // 退出后的状态里，退出的那个平台仍有账号时答复不可信
    const signedIn = musicStatusSources(['wy'], { nickname: '听众', vip: null });
    request.mockResolvedValueOnce(reply({ ...READY, sources: signedIn }));
    await expect(client.logout('wy')).rejects.toMatchObject({ code: 'invalid-response' });
    // 只看退出的那个平台：退出 QQ 时网易云仍登录着不算
    request.mockResolvedValueOnce(reply({ ...READY, sources: signedIn }));
    await expect(client.logout('tx')).resolves.toMatchObject({ sources: signedIn });
    request.mockResolvedValueOnce(reply(READY));
    await expect(client.setUnblock(true)).rejects.toMatchObject({ code: 'invalid-response' });
  });

  it('保存或删除 lxserver 连接、测试连接，删除后答复里不能还有连接', async () => {
    const { request, client } = setup();
    const server = { url: 'http://nas.local:9527/', username: '听众', hasToken: true };
    const ready = {
      ...READY,
      platforms: ['wy', 'tx'],
      sources: musicStatusSources(['wy', 'tx']),
      lx: 'ready',
      lxServer: server,
    };
    request.mockResolvedValueOnce(reply(ready));
    const input = { url: 'http://nas.local:9527', username: '听众' };
    expect(await client.configureLx(input)).toEqual(ready);
    request.mockResolvedValueOnce(reply(READY));
    expect(await client.configureLx({ url: null })).toEqual(READY);
    request.mockResolvedValueOnce(reply({ auth: 'invalid' }));
    expect(await client.testLx()).toBe('invalid');
    expect(request.mock.calls.map(([path, body]) => [path, body])).toEqual([
      ['/music/lx', input],
      ['/music/lx', { url: null }],
      ['/music/lx-test', {}],
    ]);
    request.mockResolvedValueOnce(reply(ready));
    await expect(client.configureLx({ url: null })).rejects.toMatchObject({
      code: 'invalid-response',
    });
  });

  it('lxserver 组件与音源：各自的路由，修改都答列表，读不懂的列表算无效应答', async () => {
    const { request, client } = setup();
    const source = {
      id: 'a.js',
      name: '甲',
      version: null,
      author: null,
      description: null,
      platforms: ['kw'],
      enabled: true,
      failed: false,
    };
    for (let index = 0; index < 5; index += 1) request.mockResolvedValueOnce(reply([source]));
    await client.addLxSource({ name: 'a.js', script: 'code' });
    await client.addLxSource({ url: 'https://example.test/a.js' });
    await client.toggleLxSource('a.js', false);
    await client.orderLxSources(['a.js']);
    expect(await client.removeLxSource('a.js')).toEqual([{ ...source, error: null, health: {} }]);
    expect(request.mock.calls.map(([path, body]) => [path, body])).toEqual([
      ['/music/lx-source-add', { name: 'a.js', script: 'code' }],
      ['/music/lx-source-add', { url: 'https://example.test/a.js' }],
      ['/music/lx-source-toggle', { id: 'a.js', enabled: false }],
      ['/music/lx-source-order', { ids: ['a.js'] }],
      ['/music/lx-source-delete', { id: 'a.js' }],
    ]);
    request.mockResolvedValueOnce(reply([{ ...source, platforms: ['wy'] }]));
    await expect(client.lxSources()).rejects.toMatchObject({ code: 'invalid-response' });
  });

  it('检测音源：只答这一项的结果，读不懂的结果算无效应答', async () => {
    const { request, client } = setup();
    const health = { status: 'failed', reason: 'unreachable', message: 'HTTP 404', ms: 80, at: 5 };
    request.mockResolvedValueOnce(reply(health));
    expect(await client.checkLxSource('a.js', 'kw')).toEqual(health);
    expect(request.mock.calls.map(([path, body]) => [path, body])).toEqual([
      ['/music/lx-source-check', { id: 'a.js', platform: 'kw' }],
    ]);
    request.mockResolvedValueOnce(reply({ ...health, reason: null }));
    await expect(client.checkLxSource('a.js', 'kw')).rejects.toMatchObject({
      code: 'invalid-response',
    });
  });

  it('按序号查询失败记录，拒绝交回不在给定序号之后的记录', async () => {
    const { request, client } = setup();
    const failures = {
      latest: 10,
      items: [{ seq: 9, ref: TRACK.ref, code: 'unplayable', at: 9 }],
      sources: [{ seq: 10, ref: TRACK.ref, unblocked: true, at: 10 }],
    };
    request.mockResolvedValueOnce(reply(failures));
    expect(await client.failures(8)).toEqual(failures);
    request.mockResolvedValueOnce(reply(failures));
    await expect(client.failures(9)).rejects.toMatchObject({ code: 'invalid-response' });
    request.mockResolvedValueOnce(reply({ ...failures, items: [] }));
    await expect(client.failures(10)).rejects.toMatchObject({ code: 'invalid-response' });
    expect(request.mock.calls.map(([path, body]) => [path, body])).toEqual([
      ['/music/failures', { after: 8 }],
      ['/music/failures', { after: 9 }],
      ['/music/failures', { after: 10 }],
    ]);
  });

  it('本地收藏：各走自己的路由；答复对不上请求（顺序、项数、取消数、类别）时当无效应答', async () => {
    const { request, client } = setup();
    const second: MusicTrack = { ...TRACK, ref: { platform: 'wy', id: '0013' } };
    const keys = { track: [['wy', '0012', 5]], album: [], artist: [], playlist: [] };
    request.mockResolvedValueOnce(reply(keys));
    expect(await client.favoriteKeys()).toEqual(keys);

    const stamps = [
      { ref: TRACK.ref, addedAt: 5 },
      { ref: second.ref, addedAt: 6 },
    ];
    request.mockResolvedValueOnce(reply(stamps));
    expect(await client.addFavorites({ kind: 'track', items: [TRACK, second] })).toEqual(stamps);
    request.mockResolvedValueOnce(reply([...stamps].reverse()));
    await expect(
      client.addFavorites({ kind: 'track', items: [TRACK, second] }),
    ).rejects.toMatchObject({
      code: 'invalid-response',
    });
    request.mockResolvedValueOnce(reply(stamps.slice(0, 1)));
    await expect(
      client.addFavorites({ kind: 'track', items: [TRACK, second] }),
    ).rejects.toMatchObject({
      code: 'invalid-response',
    });

    // 刷新只答库里有的，可以比请求少，但不能多出请求之外的
    request.mockResolvedValueOnce(reply(stamps.slice(0, 1)));
    expect(await client.refreshFavorites({ kind: 'track', items: [TRACK, second] })).toEqual(
      stamps.slice(0, 1),
    );
    request.mockResolvedValueOnce(reply(stamps));
    await expect(client.refreshFavorites({ kind: 'track', items: [TRACK] })).rejects.toMatchObject({
      code: 'invalid-response',
    });

    request.mockResolvedValueOnce(reply({ removed: 1 }));
    expect(await client.removeFavorites({ kind: 'track', refs: [TRACK.ref] })).toBe(1);
    request.mockResolvedValueOnce(reply({ removed: 2 }));
    await expect(
      client.removeFavorites({ kind: 'track', refs: [TRACK.ref] }),
    ).rejects.toMatchObject({
      code: 'invalid-response',
    });

    // 一页里混进别的类别，整页不要
    request.mockResolvedValueOnce(
      reply({ items: [{ kind: 'album', item: TRACK, addedAt: 1 }], nextCursor: null, total: 1 }),
    );
    await expect(client.favoriteList({ kind: 'track', cursor: null })).rejects.toMatchObject({
      code: 'invalid-response',
    });
    request.mockResolvedValueOnce(
      reply({ items: [{ kind: 'track', item: TRACK, addedAt: 1 }], nextCursor: '1', total: 2 }),
    );
    expect(await client.favoriteList({ kind: 'track', cursor: null })).toEqual({
      items: [{ kind: 'track', item: TRACK, addedAt: 1 }],
      nextCursor: '1',
      total: 2,
    });
    expect(request.mock.calls.map(([path]) => path)).toEqual([
      '/music/favorites-keys',
      '/music/favorites-add',
      '/music/favorites-add',
      '/music/favorites-add',
      '/music/favorites-refresh',
      '/music/favorites-refresh',
      '/music/favorites-remove',
      '/music/favorites-remove',
      '/music/favorites-list',
      '/music/favorites-list',
    ]);
    expect(request.mock.calls[8]?.[1]).toEqual({ kind: 'track', cursor: null });
  });
});

describe('进度条缩略图', () => {
  const SHOTS = {
    sheets: ['https://i0.hdslb.com/bfs/videoshot/317843818.jpg'],
    columns: 10,
    rows: 10,
    width: 160,
    height: 90,
    times: [0, 6, 12],
  };
  const failure = (code: string) =>
    new BackendRequestError(400, { protocol: 1, success: false, error: { code, message: 'x' } });

  it('同一首只要一次；平台不支持时记下不再要，别的失败下次重新要', async () => {
    const { request, client } = setup();
    request.mockResolvedValueOnce(reply({ shots: SHOTS }));
    const first = { platform: 'bl', id: 'BV1d4411N7zD_317843818' } as const;
    expect(await client.videoShots(first)).toEqual(SHOTS);
    expect(await client.videoShots(first)).toEqual(SHOTS);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]?.slice(0, 2)).toEqual(['/music/video-shots', { ref: first }]);

    const unsupported = { platform: 'wy', id: '1' } as const;
    request.mockRejectedValueOnce(failure('unsupported'));
    expect(await client.videoShots(unsupported)).toBeNull();
    expect(await client.videoShots(unsupported)).toBeNull();
    expect(request).toHaveBeenCalledTimes(2);

    const limited = { platform: 'bl', id: 'BV1PPYk6jEQr_41871804935' } as const;
    request.mockRejectedValueOnce(failure('rate-limited'));
    await expect(client.videoShots(limited)).rejects.toMatchObject({ code: 'rate-limited' });
    request.mockResolvedValueOnce(reply({ shots: null }));
    expect(await client.videoShots(limited)).toBeNull();
    expect(request).toHaveBeenCalledTimes(4);
  });
});

describe('同轨画面', () => {
  it('选了档时请求带上档位，自动时不带', async () => {
    const { request, client } = setup();
    const ref = { platform: 'bl', id: 'BV1d4411N7zD_317843818' } as const;
    const answer = {
      stream: `/music/video/bl/${ref.id}.mp4?k=${'a'.repeat(32)}&q=16`,
      chapters: [],
      chapterAuthor: null,
      subtitles: [],
      subtitlesNeedLogin: false,
      format: null,
      tiers: [{ id: 16, name: '360P 流畅', locked: null }],
    };
    request.mockResolvedValue(reply(answer));
    expect(await client.video(ref, { tier: 16 })).toEqual(answer);
    await client.video(ref);
    expect(request.mock.calls.map(([path, body]) => [path, body])).toEqual([
      ['/music/video', { ref, tier: 16 }],
      ['/music/video', { ref }],
    ]);
  });

  it('只要视频路由时答路径；路径不是视频路由的形状时报应答无效', async () => {
    const { request, client } = setup();
    const ref = { platform: 'bl', id: 'BV1d4411N7zD_317843818' } as const;
    const stream = `/music/video/bl/${ref.id}.mp4?k=${'a'.repeat(32)}&q=16`;
    request.mockResolvedValueOnce(reply({ stream }));
    expect(await client.videoStream(ref, { tier: 16 })).toBe(stream);
    expect(request.mock.calls[0]?.slice(0, 2)).toEqual(['/music/video-stream', { ref, tier: 16 }]);
    request.mockResolvedValueOnce(reply({ stream: 'http://example.test/a.mp4' }));
    await expect(client.videoStream(ref)).rejects.toMatchObject({ code: 'invalid-response' });
  });
});

describe('在线视频的画面参数', () => {
  const FORMAT = {
    codecs: 'avc1.64001F',
    width: 640,
    height: 480,
    frameRate: 30000 / 1001,
    bitrate: 413607,
    dynamicRange: 'sdr',
    tier: null,
  };
  const failure = (code: string) =>
    new BackendRequestError(400, { protocol: 1, success: false, error: { code, message: 'x' } });

  it('照后端答的交出；平台不报或不支持时答 null，别的失败照常报错，答复格式不对时不认', async () => {
    const { request, client } = setup();
    const ref = { platform: 'bl', id: 'BV1d4411N7zD_317843818' } as const;
    request.mockResolvedValueOnce(reply({ format: FORMAT }));
    expect(await client.videoFormat(ref)).toEqual(FORMAT);
    expect(request.mock.calls[0]?.slice(0, 2)).toEqual(['/music/video-format', { ref }]);
    request.mockResolvedValueOnce(reply({ format: null }));
    expect(await client.videoFormat(ref)).toBeNull();
    request.mockRejectedValueOnce(failure('unsupported'));
    expect(await client.videoFormat(ref)).toBeNull();
    request.mockRejectedValueOnce(failure('rate-limited'));
    await expect(client.videoFormat(ref)).rejects.toMatchObject({ code: 'rate-limited' });
    request.mockResolvedValueOnce(reply({ format: { ...FORMAT, width: -1 } }));
    await expect(client.videoFormat(ref)).rejects.toBeDefined();
  });
});

it('曲目资料：坏的人员略去，平台不支持时答 null，别的失败照常报错', async () => {
  const { request, client } = setup();
  const ref = { platform: 'wy', id: '7' } as const;
  const person = { ref: null, name: '钱雷', roles: ['作曲'] };
  request.mockResolvedValueOnce(
    reply({ likes: 3, comments: null, staff: [person, { ...person, roles: [] }, { name: 1 }] }),
  );
  expect(await client.facts(ref)).toEqual({ likes: 3, comments: null, staff: [person] });
  expect(request.mock.calls[0]?.slice(0, 2)).toEqual(['/music/facts', { ref }]);
  const failure = (code: string) =>
    new BackendRequestError(400, { protocol: 1, success: false, error: { code, message: 'x' } });
  request.mockRejectedValueOnce(failure('unsupported'));
  expect(await client.facts(ref)).toBeNull();
  request.mockRejectedValueOnce(failure('rate-limited'));
  await expect(client.facts(ref)).rejects.toMatchObject({ code: 'rate-limited' });
});

it('曲目介绍：坏的条目略去，平台不支持时答 null', async () => {
  const { request, client } = setup();
  const ref = { platform: 'wy', id: '7' } as const;
  const similar = [musicTrack('8')];
  request.mockResolvedValueOnce(
    reply({ genres: ['民谣', 1], language: '国语', bpm: 0, similar: [...similar, {}] }),
  );
  expect(await client.about(ref)).toEqual({
    genres: ['民谣'],
    language: '国语',
    bpm: null,
    tags: [],
    screen: [],
    awards: [],
    similar,
    playlists: [],
  });
  expect(request.mock.calls[0]?.slice(0, 2)).toEqual(['/music/about', { ref }]);
  request.mockRejectedValueOnce(
    new BackendRequestError(400, {
      protocol: 1,
      success: false,
      error: { code: 'unsupported', message: 'x' },
    }),
  );
  expect(await client.about(ref)).toBeNull();
});

describe('视频信息', () => {
  const INFO = {
    followers: 4038,
    publishedAt: 1775276051000,
    description: null,
    plays: 164377,
    likes: 6044,
    coins: 324,
    favorites: 3108,
    tags: ['吉他'],
    original: true,
    series: null,
    song: null,
  };
  const failure = (code: string) =>
    new BackendRequestError(400, { protocol: 1, success: false, error: { code, message: 'x' } });

  it('照后端答的交出；平台不支持时答 null，别的失败照常报错；某项不对只缺那一项，整份不是信息时不认', async () => {
    const { request, client } = setup();
    const ref = { platform: 'bl', id: 'BV1B1DKBCEbg_1' } as const;
    request.mockResolvedValueOnce(reply({ info: INFO }));
    expect(await client.videoInfo(ref)).toEqual(INFO);
    expect(request.mock.calls[0]?.slice(0, 2)).toEqual(['/music/video-info', { ref }]);
    request.mockRejectedValueOnce(failure('unsupported'));
    expect(await client.videoInfo(ref)).toBeNull();
    request.mockRejectedValueOnce(failure('rate-limited'));
    await expect(client.videoInfo(ref)).rejects.toMatchObject({ code: 'rate-limited' });
    request.mockResolvedValueOnce(reply({ info: { ...INFO, likes: -1 } }));
    expect(await client.videoInfo(ref)).toEqual({ ...INFO, likes: null });
    request.mockResolvedValueOnce(reply({ info: 'x' }));
    await expect(client.videoInfo(ref)).rejects.toBeDefined();
  });
});
