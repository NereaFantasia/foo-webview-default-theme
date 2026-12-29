import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { MusicError } from '../../../src/server/musicError.ts';
import type { MusicSourceFile } from '../../../src/server/musicSource.ts';
import { SILENT_SECONDS } from '../../../src/server/onlineAddress.ts';
import { startMusicStream } from '../../music/musicStream.ts';
import { isSilent } from '../../../tests/fixtures/silentAnswer.ts';

const SERVERS: Server[] = [];
const PATH = '/music/stream/am/1.m4a?q=320k';
const AUDIO = Buffer.alloc(500_000, 7);
const FILE: MusicSourceFile = {
  size: AUDIO.length,
  requestedQuality: '320k',
  actualQuality: '320k',
  async *read(start, end) {
    yield AUDIO.subarray(start, end + 1);
  },
};

afterEach(async () => {
  for (const server of SERVERS.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

/** `state.broken` 为 true 时来源打不开 */
async function source() {
  const state = { broken: true };
  const open = vi.fn(async () => {
    if (state.broken) throw new MusicError('unplayable');
    return FILE;
  });
  const music = startMusicStream({
    resolve: vi.fn(),
    trustedOrigin: () => null,
    files: { owns: () => true, open },
  });
  const server = createServer((request, response) => music.handle(request, response));
  SERVERS.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('端口无效');
  const get = (range?: string) =>
    fetch(`http://127.0.0.1:${address.port}${PATH}`, { headers: range ? { Range: range } : {} });
  const check = () =>
    fetch(`http://127.0.0.1:${address.port}${PATH}&hold=check`, { method: 'HEAD' });
  return { state, open, music, get, check };
}

describe('打不开的曲目答静音', () => {
  it('答一段固定长度的静音，播放器随后的范围请求接着读它，不再重开来源，失败只记一次', async () => {
    const { open, music, get } = await source();
    const whole = await get();
    const wav = Buffer.from(await whole.arrayBuffer());
    expect(whole.headers.get('content-type')).toBe('audio/wav');
    expect(wav.subarray(0, 4).toString()).toBe('RIFF');
    expect((wav.length - 44) / wav.readUInt32LE(28)).toBeCloseTo(SILENT_SECONDS, 3);
    expect(wav.subarray(44).every((byte) => byte === 0)).toBe(true);
    const rest = await get('bytes=12-');
    expect(rest.status).toBe(206);
    expect(rest.headers.get('content-range')).toBe(`bytes 12-${wav.length - 1}/${wav.length}`);
    expect(Buffer.from(await rest.arrayBuffer())).toEqual(wav.subarray(12));
    expect(open).toHaveBeenCalledTimes(1);
    expect(music.failures(0).items).toMatchObject([{ code: 'unplayable' }]);
  });

  it('播到中途续读失败时答错误，不把静音接在真正的音频后面', async () => {
    const { get } = await source();
    expect((await get('bytes=400000-')).status).toBe(502);
    expect((await get('bytes=100-')).status).toBe(502);
  });

  it('核对通过或过了一小段时间后重新打开', async () => {
    const { state, get, check } = await source();
    expect(await isSilent(get())).toBe(true);
    state.broken = false;
    expect(await isSilent(get())).toBe(true);
    expect((await check()).status).toBe(200);
    expect(Buffer.from(await (await get()).arrayBuffer())).toEqual(AUDIO);

    const later = await source();
    expect(await isSilent(later.get())).toBe(true);
    later.state.broken = false;
    vi.useFakeTimers({ now: Date.now() + 5000, toFake: ['Date'] });
    onTestFinished(() => void vi.useRealTimers());
    expect(await isSilent(later.get())).toBe(false);
  });
});
