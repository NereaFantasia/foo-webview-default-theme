import { createServer, type RequestListener, type Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MusicError } from '../../../src/server/musicError.ts';
import type { MusicResource } from '../../../src/server/musicProtocol.ts';
import type { MusicSourceFile } from '../../../src/server/musicSource.ts';
import { CHECK_FAILURE_HEADER } from '../../../src/server/onlineAddress.ts';
import { startMusicStream } from '../../music/musicStream.ts';

const SERVERS: Server[] = [];
const AUDIO = Buffer.alloc(4096, 7);
const APPLE = '/music/stream/am/1.m4a?q=320k';
const NETEASE = '/music/stream/wy/7.mp3?q=320k';

afterEach(async () => {
  for (const server of SERVERS.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

async function listen(handler: RequestListener) {
  const server = createServer(handler);
  SERVERS.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('端口无效');
  return `http://127.0.0.1:${address.port}`;
}

async function stream(options: Parameters<typeof startMusicStream>[0]) {
  const music = startMusicStream(options);
  const base = await listen((request, response) => music.handle(request, response));
  const check = (path: string) => fetch(`${base}${path}&hold=check`, { method: 'HEAD' });
  return { base, music, check };
}

/** 平台 am 由包直接交出文件 */
const direct = (open: () => Promise<MusicSourceFile>) => ({
  resolve: vi.fn(),
  trustedOrigin: () => null,
  files: { owns: (platform: string) => platform === 'am', open },
});

const file: MusicSourceFile = {
  size: AUDIO.length,
  requestedQuality: '320k',
  actualQuality: '320k',
  async *read(start, end) {
    yield AUDIO.subarray(start, end + 1);
  },
};

describe('起播前核对能否打开', () => {
  it('包打不开时答 502 与失败码，不计入播放器打开失败的记录', async () => {
    const { music, check } = await stream(
      direct(async () => Promise.reject(new MusicError('unplayable'))),
    );
    const answer = await check(APPLE);
    expect(answer.status).toBe(502);
    expect(answer.headers.get(CHECK_FAILURE_HEADER)).toBe('unplayable');
    expect(music.failures(0).items).toEqual([]);
  });

  it('打开成功后才应答，随后的播放沿用这次打开', async () => {
    let finish: (file: MusicSourceFile) => void = () => {};
    const open = vi.fn(() => new Promise<MusicSourceFile>((resolve) => (finish = resolve)));
    const { base, check } = await stream(direct(open));
    let answered = false;
    const checking = check(APPLE).then((answer) => {
      answered = true;
      return answer;
    });
    await vi.waitFor(() => expect(open).toHaveBeenCalled());
    expect(answered).toBe(false);
    finish(file);
    expect((await checking).status).toBe(200);
    const played = await fetch(base + APPLE);
    expect(Buffer.from(await played.arrayBuffer())).toEqual(AUDIO);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('只给地址的平台按地址打开一次核对，播放时不再重新取地址', async () => {
    const statuses = [403, 206];
    const origin = await listen((_request, response) => {
      response.writeHead(statuses.shift() ?? 200, { 'Content-Length': 0 });
      response.end();
    });
    const resource = async (): Promise<MusicResource> => ({
      ref: { platform: 'wy', id: '7' },
      url: `${origin}/a.mp3`,
      requestedQuality: '320k',
      actualQuality: null,
      expiresAt: null,
      unblocked: false,
    });
    const resolve = vi.fn(resource);
    const { base, check } = await stream({ resolve, trustedOrigin: () => origin });
    const refused = await check(NETEASE);
    expect(refused.status).toBe(502);
    expect(refused.headers.get(CHECK_FAILURE_HEADER)).toBe('unplayable');
    expect((await check(NETEASE)).status).toBe(200);
    const before = resolve.mock.calls.length;
    await (await fetch(base + NETEASE)).arrayBuffer();
    expect(resolve).toHaveBeenCalledTimes(before);
  });
});
