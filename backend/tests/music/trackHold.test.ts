import { once } from 'node:events';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  rmdir,
  truncate,
  writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { createTrackHold, type HoldOpener } from '../../music/trackHold.ts';

const AUDIO = Buffer.from('0123456789abcdef');
const file = (body: Readable = Readable.from([AUDIO])) => ({
  body,
  total: AUDIO.length,
  type: 'audio/mp4',
});

function opening() {
  let ready: () => void;
  const gate = new Promise<void>((resolve) => {
    ready = resolve;
  });
  const open: HoldOpener = async () => {
    await gate;
    return file();
  };
  return { open, release: () => ready() };
}

describe('流式播放的预取与跳读', () => {
  let hold: ReturnType<typeof createTrackHold>;
  let base: string;
  const server = createServer((request, response) => {
    const key = request.url?.slice(1) ?? '';
    void hold.serve(key, request, response).then((served) => {
      if (served) return;
      // 未命中时用 404 区分需要另行转发的请求
      response.writeHead(404);
      response.end();
    });
  });

  beforeEach(async () => {
    hold = createTrackHold();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('端口无效');
    base = `http://127.0.0.1:${address.port}/`;
  });

  afterEach(async () => {
    hold.dispose();
    vi.useRealTimers();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  async function read(key: string, range = 'bytes=4-7') {
    const response = await fetch(base + key, { headers: { Range: range } });
    expect(response.status).toBe(206);
    return Buffer.from(await response.arrayBuffer());
  }

  async function disconnect(key: string) {
    const abort = new AbortController();
    const closed = new Promise<void>((resolve) => {
      server.once('request', (_request, response) => {
        response.once('close', resolve);
        abort.abort();
      });
    });
    const skipped = fetch(base + key, { signal: abort.signal }).catch(() => undefined);
    await Promise.all([skipped, closed]);
  }

  async function prepareDisk() {
    const directory = await mkdtemp(join(tmpdir(), 'track-hold-'));
    hold.dispose();
    hold = createTrackHold(directory);
    onTestFinished(async () => {
      hold.dispose();
      await hold.clearIdle();
      await rm(directory, { recursive: true, force: true });
    });
    return directory;
  }

  const large = (body: Readable) => ({
    ...file(body),
    total: 40 * 1024 * 1024,
  });

  it('跨过内存块边界的跳读返回连续字节，每次读取单独应用最新的增益', async () => {
    const edge = 1024 * 1024;
    const audio = Buffer.alloc(edge + AUDIO.length, 0x2d);
    AUDIO.copy(audio, edge - 8);
    let level = 'ABCD';
    hold.prepare('cross', async () => ({
      ...file(Readable.from([audio])),
      total: audio.length,
      gainSlot: {
        version: 'one',
        offset: edge - 2,
        length: 4,
        bytes: () => Buffer.from(level),
      },
    }));
    const range = `bytes=${edge - 8}-${edge + 7}`;
    expect((await read('cross', range)).toString()).toBe('012345ABCDabcdef');
    level = 'EFGH';
    expect((await read('cross', range)).toString()).toBe('012345EFGHabcdef');
    expect(hold.diskBytes()).toBe(0);
  });

  it('大文件允许并发跳读，清除缓存时让当前响应读完，再移除临时文件', async () => {
    const directory = await prepareDisk();
    const body = new PassThrough();
    hold.prepare('playing', async () => large(body));
    body.write(AUDIO.subarray(0, 8));
    const active = await fetch(base + 'playing', { headers: { Range: 'bytes=0-15' } });
    expect(active.status).toBe(206);
    expect(await read('playing')).toEqual(AUDIO.subarray(4, 8));
    expect(hold.diskBytes()).toBe(8);
    await hold.clearIdle();
    body.write(AUDIO.subarray(8));
    expect(Buffer.from(await active.arrayBuffer())).toEqual(AUDIO);
    await vi.waitFor(() => expect(hold.has('playing')).toBe(false));
    await hold.clearIdle();
    expect(hold.diskBytes()).toBe(0);
    expect(await readdir(directory)).toEqual([]);
  });

  it('临时目录无法写入时，原范围仍能交回来源读取', async () => {
    const directory = await prepareDisk();
    const blocked = join(directory, 'file');
    await writeFile(blocked, AUDIO);
    hold = createTrackHold(blocked);
    const body = new PassThrough();
    hold.prepare('blocked', async () => large(body));
    const result = await fetch(base + 'blocked', { headers: { Range: 'bytes=0-7' } });
    expect(result.status).toBe(404);
    expect(hold.has('blocked')).toBe(false);
    expect(body.destroyed).toBe(true);
    expect(await readFile(blocked)).toEqual(AUDIO);
  });

  it('临时文件清理失败时仍计入占用并限制新预取，解除占用后可以再次清除', async () => {
    const directory = await prepareDisk();
    const blocked: string[] = [];
    try {
      for (const key of ['first', 'second']) {
        const body = new PassThrough();
        hold.prepare(key, async () => large(body));
        body.write(AUDIO);
        expect(await read(key)).toEqual(AUDIO.subarray(4, 8));
        const [file] = await readdir(directory, { withFileTypes: true }).then((files) =>
          files.filter((item) => item.isFile() && !item.name.endsWith('.busy')),
        );
        if (!file) throw new Error('找不到预取的临时文件');
        const path = join(directory, file.name);
        await rename(path, path + '.busy');
        await mkdir(path);
        blocked.push(path);
        await expect(hold.clearIdle()).rejects.toThrow();
        expect(hold.diskBytes()).toBe(AUDIO.length * blocked.length);
      }
      const body = new PassThrough();
      hold.prepare('third', async () => large(body));
      body.write(AUDIO);
      const response = await fetch(base + 'third', { headers: { Range: 'bytes=4-7' } });
      expect(response.status).toBe(404);
    } finally {
      for (const path of blocked) {
        await rmdir(path);
        await rename(path + '.busy', path);
      }
    }
    await hold.clearIdle();
    expect(hold.diskBytes()).toBe(0);
    expect(await readdir(directory)).toEqual([]);
  });

  it('临时文件截断时不把未写满的数据作为可播放的片段', async () => {
    const directory = await prepareDisk();
    const body = new PassThrough();
    hold.prepare('partial', async () => large(body));
    body.write(AUDIO);
    expect(await read('partial')).toEqual(AUDIO.subarray(4, 8));
    const [path] = await readdir(directory);
    if (!path) throw new Error('找不到预取的临时文件');
    await truncate(join(directory, path), 2);
    const result = await fetch(base + 'partial', { headers: { Range: 'bytes=4-7' } });
    expect(result.status).toBe(404);
    expect(hold.has('partial')).toBe(false);
    await hold.clearIdle();
    expect(await readdir(directory)).toEqual([]);
  });

  async function interrupted(open: HoldOpener) {
    const directory = await prepareDisk();
    hold.prepare('playing', open);
    const response = await fetch(base + 'playing', { headers: { Range: 'bytes=1-14' } });
    expect(response.status).toBe(206);
    const [path] = await readdir(directory);
    if (!path) throw new Error('找不到预取的临时文件');
    // 第二位读者发现文件已损坏时，第一位读者已收到开头，仍在等后续数据
    await truncate(join(directory, path), 0);
    const other = await fetch(base + 'playing', { headers: { Range: 'bytes=0-3' } });
    expect(other.status).toBe(404);
    return response;
  }

  it('临时文件损坏后来源又中断，从已发出的下一字节续读并保留本次响应的增益', async () => {
    const body = new PassThrough();
    body.write(AUDIO.subarray(0, 4));
    const response = await interrupted(async (offset) => ({
      ...large(offset === 0 ? body : Readable.from([AUDIO.subarray(offset, offset + 4)])),
      gainSlot: {
        version: 'one',
        offset: 3,
        length: 4,
        bytes: () => Buffer.from(offset === 0 ? 'WXYZ' : 'ABCD'),
      },
    }));
    expect(await response.text()).toBe('12WXYZ789abcde');
    await hold.clearIdle();
    expect(hold.diskBytes()).toBe(0);
  });

  it('临时文件损坏后即使总长相同，也不能拼接另一种格式的音频', async () => {
    const body = new PassThrough();
    body.write(AUDIO.subarray(0, 4));
    const response = await interrupted(async (offset) => ({
      ...large(offset === 0 ? body : Readable.from([AUDIO.subarray(offset)])),
      type: offset === 0 ? 'audio/mp4' : 'audio/flac',
    }));
    await expect(response.arrayBuffer()).rejects.toThrow();
  });

  it('临时文件损坏后的续读中途切换来源，旧响应不能拼入新来源的数据', async () => {
    const body = new PassThrough();
    body.write(AUDIO.subarray(0, 4));
    const continued = new PassThrough();
    const response = await interrupted(async (offset) => {
      if (offset === 0) return large(body);
      if (offset === 4) return large(continued);
      return large(Readable.from([Buffer.from('abcdefghijklmnop').subarray(offset)]));
    });
    const ended = once(continued, 'end');
    continued.end(AUDIO.subarray(4, 8));
    await ended;
    hold.clear();
    await expect(response.arrayBuffer()).rejects.toThrow();
    await hold.clearIdle();
    expect(hold.diskBytes()).toBe(0);
  });

  it('清除后新旧同名预取互不覆盖，重新读取只得到新版本', async () => {
    const directory = await prepareDisk();
    const old = new PassThrough();
    hold.prepare('same', async () => large(old));
    old.write(AUDIO);
    expect(await read('same')).toEqual(AUDIO.subarray(4, 8));
    await hold.clearIdle();
    expect(await readdir(directory)).toEqual([]);
    const body = new PassThrough();
    hold.prepare('same', async () => large(body));
    const fresh = Buffer.from('abcdefghijklmnop');
    body.write(fresh);
    expect(await read('same')).toEqual(fresh.subarray(4, 8));
  });

  it('预取下一首后，当前曲目往回拖仍能读到已缓存的片段', async () => {
    hold.prepare('current', async () => file());
    expect(await read('current', 'bytes=-4')).toEqual(AUDIO.subarray(-4));
    hold.prepare('next', async () => file());
    expect(await read('next')).toEqual(AUDIO.subarray(4, 8));
    expect(await read('current', 'bytes=0-3')).toEqual(AUDIO.subarray(0, 4));
  });

  it('切到提前预取的曲目后，预取第三首优先替换已经播完的那首', async () => {
    hold.prepare('second', async () => file());
    hold.prepare('first', async () => file());
    expect(await read('first')).toEqual(AUDIO.subarray(4, 8));
    expect(await read('second')).toEqual(AUDIO.subarray(4, 8));
    hold.prepare('third', async () => file());
    expect(await read('third')).toEqual(AUDIO.subarray(4, 8));
    expect(await read('second', 'bytes=0-3')).toEqual(AUDIO.subarray(0, 4));
    expect(hold.has('first')).toBe(false);
  });

  it('长曲结束前的第二次通知让下一首保留到换曲，之后仍会过期', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    hold.prepare('next', async () => file());
    expect(await read('next')).toEqual(AUDIO.subarray(4, 8));
    vi.advanceTimersByTime(150_000);
    hold.prepare('next', async () => null);
    vi.advanceTimersByTime(90_000);
    expect(await read('next')).toEqual(AUDIO.subarray(4, 8));
    vi.advanceTimersByTime(180_000);
    expect(hold.has('next')).toBe(false);
  });

  it('后登记的曲目先打开时，仍能留下两首，直到第三首替换无人读取的旧预取', async () => {
    const pending = opening();
    hold.prepare('first', pending.open);
    hold.prepare('second', async () => file());
    expect(await read('second')).toEqual(AUDIO.subarray(4, 8));
    expect(hold.has('first')).toBe(true);
    hold.prepare('third', async () => file());
    pending.release();
    expect(await read('third')).toEqual(AUDIO.subarray(4, 8));
    expect(hold.has('first')).toBe(false);
    expect(await read('second')).toEqual(AUDIO.subarray(4, 8));
  });

  it('打开期间断开的读者不再占用名额，迟到的结果也不能挤掉下一首', async () => {
    const pending = opening();
    hold.prepare('skipped', pending.open);
    await disconnect('skipped');
    hold.prepare('current', async () => file());
    hold.prepare('next', async () => file());
    expect(hold.has('skipped')).toBe(false);
    pending.release();
    expect(await read('next')).toEqual(AUDIO.subarray(4, 8));
    expect(await read('current')).toEqual(AUDIO.subarray(4, 8));
  });

  it('两个名额都在读取时不再预取第三首，读者不会被中断', async () => {
    const left = new PassThrough();
    const right = new PassThrough();
    hold.prepare('left', async () => file(left));
    left.write(AUDIO.subarray(0, 4));
    const a = await fetch(base + 'left');
    hold.prepare('right', async () => file(right));
    right.write(AUDIO.subarray(0, 4));
    const b = await fetch(base + 'right');
    hold.prepare('third', async () => file());
    left.end(AUDIO.subarray(4));
    right.end(AUDIO.subarray(4));
    expect(Buffer.from(await a.arrayBuffer())).toEqual(AUDIO);
    expect(Buffer.from(await b.arrayBuffer())).toEqual(AUDIO);
    expect(hold.has('third')).toBe(false);
  });

  it('等待同一首的两个读者中有一个离开，另一个仍能在打开后读到内容', async () => {
    const pending = opening();
    hold.prepare('shared', pending.open);
    const received = once(server, 'request');
    const active = read('shared');
    await received;
    await disconnect('shared');
    hold.prepare('other', async () => file());
    hold.prepare('next', async () => file());
    pending.release();
    expect(await active).toEqual(AUDIO.subarray(4, 8));
    expect(await read('next')).toEqual(AUDIO.subarray(4, 8));
  });

  it('预取只到开头时能立即读首段，跳到后面也能等到目标片段', async () => {
    const body = new PassThrough();
    hold.prepare('current', async () => file(body));
    body.write(AUDIO.subarray(0, 4));
    expect(await read('current', 'bytes=0-3')).toEqual(AUDIO.subarray(0, 4));
    const received = once(server, 'request');
    const jump = read('current', 'bytes=8-11');
    await received;
    body.write(AUDIO.subarray(4, 12));
    expect(await jump).toEqual(AUDIO.subarray(8, 12));
    body.end(AUDIO.subarray(12));
    expect(await read('current', 'bytes=1-5')).toEqual(AUDIO.subarray(1, 6));
  });

  it('跳读等待超时后可按原范围转发，后续顺序读取仍共用预取', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const body = new PassThrough();
    hold.prepare('current', async () => file(body));
    body.write(AUDIO.subarray(0, 4));
    expect(await read('current', 'bytes=0-3')).toEqual(AUDIO.subarray(0, 4));
    const received = once(server, 'request');
    const jump = fetch(base + 'current', { headers: { Range: 'bytes=8-11' } });
    await received;
    await vi.advanceTimersByTimeAsync(200);
    body.write(AUDIO.subarray(4, 6));
    await vi.advanceTimersByTimeAsync(50);
    body.end(AUDIO.subarray(6));
    expect((await jump).status).toBe(404);
    expect(await read('current', 'bytes=4-')).toEqual(AUDIO.subarray(4));
  });

  it('从缓存末尾接着顺序读取时，等待超过跳读时限也不重复取数', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const body = new PassThrough();
    hold.prepare('current', async () => file(body));
    body.write(AUDIO.subarray(0, 4));
    expect(await read('current', 'bytes=0-3')).toEqual(AUDIO.subarray(0, 4));
    const received = once(server, 'request');
    const next = read('current', 'bytes=4-');
    await received;
    await vi.advanceTimersByTimeAsync(1000);
    body.end(AUDIO.subarray(4));
    expect(await next).toEqual(AUDIO.subarray(4));
  });

  it('反复收到空数据不能重置续传次数，重试用尽后释放名额', { timeout: 10_000 }, async () => {
    hold.prepare('empty', async () => file(Readable.from([Buffer.alloc(0)])));
    // 续传用 node:timers/promises 退避，全局的假时钟不会推进这段等待
    await vi.waitFor(() => expect(hold.has('empty')).toBe(false), { timeout: 6500 });
  });

  it('无人读取且一直打不开的预取到期后让出名额', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const pending = opening();
    hold.prepare('idle', pending.open);
    vi.advanceTimersByTime(45_000);
    pending.release();
    expect(hold.has('idle')).toBe(false);
  });

  it('清空后再次预取同一首，迟到的旧应答不能覆盖新内容', async () => {
    const pending = opening();
    hold.prepare('current', pending.open);
    hold.clear();
    const fresh = Buffer.from('fedcba9876543210');
    hold.prepare('current', async () => file(Readable.from([fresh])));
    pending.release();
    expect(await read('current')).toEqual(fresh.subarray(4, 8));
  });

  it('丢弃未完成的预取时关闭仍在等数据的流', async () => {
    const body = new PassThrough();
    hold.prepare('current', async () => file(body));
    body.write(AUDIO.subarray(0, 4));
    expect(await read('current', 'bytes=0-3')).toEqual(AUDIO.subarray(0, 4));
    hold.clear();
    expect(body.destroyed).toBe(true);
  });
});
