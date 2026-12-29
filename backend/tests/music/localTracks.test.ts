import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type RequestListener, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalMusicFile } from '../../../src/server/localFiles.ts';
import { MusicError } from '../../../src/server/musicError.ts';
import type { MusicQuality } from '../../../src/server/musicObjects.ts';
import type { MusicResource } from '../../../src/server/musicProtocol.ts';
import type { MusicSourceFile } from '../../../src/server/musicSource.ts';
import { isSilent } from '../../../tests/fixtures/silentAnswer.ts';
import { startMusicStream } from '../../music/musicStream.ts';

const LOCAL = 'fLaC-local-file';
const UPSTREAM = 'upstream-audio-bytes';
const ref = { platform: 'wy', id: '7' } as const;

let directory: string;
let path: string;
const servers: Server[] = [];
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'local-tracks-'));
  path = join(directory, '晴天.flac');
  await writeFile(path, LOCAL);
});
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  await rm(directory, { recursive: true, force: true });
});

async function listen(handler: RequestListener) {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('端口无效');
  return `http://127.0.0.1:${address.port}`;
}

/** 平台给 `actual` 这一档；`offered` 是曲目标着的各档 */
async function setup(actual: MusicQuality | null, offered: readonly MusicQuality[] = []) {
  const origin = await listen((request, response) => {
    const start = Number(/^bytes=(\d+)-/.exec(request.headers.range ?? '')?.[1] ?? 0);
    const body = UPSTREAM.slice(start);
    response.writeHead(request.headers.range ? 206 : 200, {
      'Content-Length': body.length,
      ...(request.headers.range && {
        'Content-Range': `bytes ${start}-${UPSTREAM.length - 1}/${UPSTREAM.length}`,
      }),
    });
    response.end(body);
  });
  const resolve = vi.fn(async (): Promise<MusicResource> => ({
    ref,
    url: `${origin}/a`,
    requestedQuality: 'flac24bit',
    actualQuality: actual,
    expiresAt: null,
    unblocked: false,
  }));
  const music = startMusicStream({
    resolve,
    trustedOrigin: () => origin,
    offered: () => offered,
  });
  const base = await listen((request, response) => music.handle(request, response));
  const url = (quality: MusicQuality) => `${base}/music/stream/wy/7.flac?q=${quality}`;
  return {
    music,
    resolve,
    use: (quality: MusicQuality, more: Partial<LocalMusicFile> = {}) =>
      music.useLocalFiles([{ ref, path, quality, ...more }]),
    get: (quality: MusicQuality, range?: string) =>
      fetch(url(quality), range ? { headers: { Range: range } } : {}),
    text: async (quality: MusicQuality) => (await fetch(url(quality))).text(),
    check: (quality: MusicQuality) => fetch(`${url(quality)}&hold=check`, { method: 'HEAD' }),
  };
}

describe('已下载的曲目在线播放时改读本地文件', () => {
  it('文件不低于请求的档位时不向平台取，按范围应答，并记下读的是本地文件', async () => {
    const env = await setup('flac24bit');
    env.use('flac');
    expect((await env.check('320k')).status).toBe(200);
    const whole = await env.get('320k');
    expect(whole.headers.get('content-type')).toBe('audio/flac');
    expect(await whole.text()).toBe(LOCAL);
    const part = await env.get('320k', 'bytes=5-9');
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe(`bytes 5-9/${LOCAL.length}`);
    expect(await part.text()).toBe('local');
    expect(env.resolve).not.toHaveBeenCalled();
    expect(env.music.failures(0).sources).toMatchObject([{ ref, unblocked: false, local: true }]);
  });

  it('低于请求的档位时看平台给不给得出更好的', async () => {
    const better = await setup('flac24bit');
    better.use('flac');
    expect(await better.text('flac24bit')).toBe(UPSTREAM);

    const equal = await setup('flac');
    equal.use('flac');
    expect(await equal.text('flac24bit')).toBe(LOCAL);

    // 曲目在平台上最高就是这一档，不必去取地址
    const highest = await setup('flac', ['320k', 'flac']);
    highest.use('flac');
    expect(await highest.text('flac24bit')).toBe(LOCAL);
    expect(highest.resolve).not.toHaveBeenCalled();

    const unknown = await setup(null);
    unknown.use('flac');
    expect(await unknown.text('flac24bit')).toBe(UPSTREAM);
  });

  it('平台打不开时用本地文件，档位低也用', async () => {
    const env = await setup('flac');
    env.use('128k');
    env.resolve.mockRejectedValue(new MusicError('membership-required'));
    expect((await env.check('flac')).status).toBe(200);
    expect(await env.text('flac')).toBe(LOCAL);
  });

  it('选了平台的音频后，平台中途打不开也不换成本地文件；重新起播时再选', async () => {
    const env = await setup('flac');
    env.use('320k');
    expect(await env.text('flac')).toBe(UPSTREAM);
    env.music.clear();
    env.resolve.mockRejectedValue(new MusicError('upstream-unavailable'));
    expect((await env.get('flac', 'bytes=4-')).status).toBe(502);
    expect((await env.check('flac')).status).toBe(200);
    expect(await env.text('flac')).toBe(LOCAL);
  });

  it('文件不在时用平台的；放到一半不见了，续读不接平台的音频', async () => {
    const env = await setup('flac');
    env.use('flac');
    expect(await env.text('flac')).toBe(LOCAL);
    await rm(path);
    expect((await env.get('flac', 'bytes=4-')).status).toBe(502);
    expect(await env.text('flac')).toBe(UPSTREAM);
    expect(await (await env.get('flac', 'bytes=4-')).text()).toBe(UPSTREAM.slice(4));
  });

  it('放到一半文件换成别的内容，续读不接新文件；重新从头播放时读新的', async () => {
    const env = await setup('flac');
    env.use('flac');
    expect(await env.text('flac')).toBe(LOCAL);
    await writeFile(path, `${LOCAL}-better`);
    expect((await env.get('flac', 'bytes=4-')).status).toBe(502);
    expect(await env.text('flac')).toBe(`${LOCAL}-better`);
    expect((await env.get('flac', 'bytes=4-')).status).toBe(206);
  });

  it('清单换了就按新的来，从清单里去掉的不再读', async () => {
    const env = await setup('flac');
    expect(await env.text('flac')).toBe(UPSTREAM);
    env.use('flac');
    expect(await env.text('flac')).toBe(LOCAL);
    env.music.useLocalFiles([]);
    expect(await env.text('flac')).toBe(UPSTREAM);
  });

  it('同一首有几个文件时读音质最高的', async () => {
    const env = await setup('flac');
    const other = join(directory, '晴天.mp3');
    await writeFile(other, 'mp3');
    env.music.useLocalFiles([
      { ref, path: other, quality: '320k' },
      { ref, path, quality: 'flac' },
    ]);
    expect(await env.text('128k')).toBe(LOCAL);
  });

  it('要求带增益的地址只用写了增益的文件，要求空间混音的不用本地文件', async () => {
    const am = { platform: 'am', id: '1440857781' } as const;
    const file: MusicSourceFile = {
      size: UPSTREAM.length,
      requestedQuality: 'flac',
      actualQuality: 'flac',
      read: async function* (start, end) {
        yield Buffer.from(UPSTREAM.slice(start, end + 1));
      },
    };
    const music = startMusicStream({
      resolve: () => Promise.reject(new MusicError('unsupported')),
      trustedOrigin: () => null,
      files: { owns: () => true, open: async () => file },
    });
    const base = await listen((request, response) => music.handle(request, response));
    const text = async (query: string) =>
      (await fetch(`${base}/music/stream/am/${am.id}.m4a?q=flac${query}`)).text();
    music.useLocalFiles([{ ref: am, path, quality: 'flac' }]);
    expect(await text('&rg=1')).toBe(UPSTREAM);
    expect(await text('&mix=binaural')).toBe(UPSTREAM);
    expect(await text('')).toBe(LOCAL);
    music.useLocalFiles([{ ref: am, path, quality: 'flac', gain: true }]);
    expect(await text('&rg=1')).toBe(LOCAL);
  });

  it('没有本地文件、平台也打不开时照旧答静音', async () => {
    const env = await setup('flac');
    env.resolve.mockRejectedValue(new MusicError('unplayable'));
    env.music.useLocalFiles([{ ref: { platform: 'wy', id: '8' }, path, quality: 'flac' }]);
    expect(await isSilent(env.get('flac'))).toBe(true);
  });
});
