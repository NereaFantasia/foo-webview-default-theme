import { once } from 'node:events';
import { createServer } from 'node:http';
import { describe, expect, it } from 'vitest';
import { readMixAddress } from '../../../src/server/onlineAddress.ts';
import { startMusicStream } from '../../music/musicStream.ts';
import type { MusicSourceFile } from '../../../src/server/musicSource.ts';
import type { AudioRequest } from '../../../src/server/onlineAddress.ts';
import { prepareGainFile, type GainCache } from '../../music/m4aReplayGain.ts';

function word(n: number) {
  const result = Buffer.alloc(4);
  result.writeUInt32BE(n);
  return result;
}

function box(type: string, ...parts: Buffer[]) {
  const size = parts.reduce((n, part) => n + part.length, 8);
  return Buffer.concat([word(size), Buffer.from(type), ...parts]);
}

const PAYLOAD = Buffer.from(Array.from({ length: 16384 }, (_, i) => i % 251));
const TRACK: AudioRequest = { ref: { platform: 'am', id: '721' }, quality: 'flac', loudness: true };
const live = new AbortController().signal;

function sample(codec: 'mp4a' | 'alac' = 'alac', wide = true, large = false) {
  const ftyp = box('ftyp', Buffer.from('M4A '), word(0), Buffer.from('isom'));
  const desc = box('stsd', word(0), word(1), box(codec, Buffer.alloc(28)));
  const handler = box('hdlr', word(0), word(0), Buffer.from('soun'));
  const size = box('stsz', word(0), word(0), word(2), word(256), word(PAYLOAD.length - 256));
  const offsets = box(wide ? 'co64' : 'stco', word(0), word(2), Buffer.alloc(wide ? 16 : 8));
  const table = box('stbl', desc, size, offsets);
  const moov = box('moov', box('trak', box('mdia', handler, box('minf', table))));
  const mdat = large
    ? Buffer.concat([word(1), Buffer.from('mdat'), word(0), word(16 + PAYLOAD.length)])
    : Buffer.concat([word(8 + PAYLOAD.length), Buffer.from('mdat')]);
  const head = Buffer.concat([ftyp, moov, mdat]);
  const start = head.indexOf(wide ? 'co64' : 'stco') + 12;
  for (const [i, value] of [head.length, head.length + 256].entries()) {
    if (wide) head.writeBigUInt64BE(BigInt(value), start + i * 8);
    else head.writeUInt32BE(value, start + i * 4);
  }
  return Buffer.concat([head, PAYLOAD]);
}

function input(bytes: Buffer, mix: MusicSourceFile['actualMix'] = 'stereo'): MusicSourceFile {
  return {
    size: bytes.length,
    requestedQuality: 'flac',
    actualQuality: null,
    actualMix: mix,
    async *read(start, end, signal) {
      signal.throwIfAborted();
      for (let i = start; i <= end; i += 71) yield bytes.subarray(i, Math.min(i + 71, end + 1));
    },
  };
}

async function read(f: MusicSourceFile, start = 0, end = f.size - 1) {
  const chunks: Uint8Array[] = [];
  for await (const q of f.read(start, end, live)) chunks.push(q);
  return Buffer.concat(chunks);
}

function cache(value: string | null = null) {
  const store = { value };
  return Object.assign(store, { key: (hash: string) => hash, get: () => store.value });
}

describe('Apple Music 文件头的曲目增益', () => {
  it('预开只读文件头，首个音频分片尚未就绪也能确认响度键', async () => {
    const bytes = sample('mp4a', false);
    const end = bytes.length - PAYLOAD.length;
    const original = input(bytes);
    const headerOnly: MusicSourceFile = {
      ...original,
      async *read(from, to, signal) {
        if (to >= end) throw new Error('首片尚未到达');
        yield* original.read(from, to, signal);
      },
    };
    const file = await prepareGainFile(
      headerOnly,
      TRACK,
      cache('{"integrated":-22,"truePeak":-8}'),
      live,
    );
    expect(file.dynamicsKey).toBeTruthy();
    expect((await read(file, 0, file.size - PAYLOAD.length - 1)).includes('+4.00 dB')).toBe(true);
  });

  it.each([
    [false, false],
    [true, false],
    [true, true],
  ] as const)(
    '长偏移 %s、长数据盒 %s，首次测量后重播只换标签，不改变旧读者或定位',
    async (wide, large) => {
      const original = sample(wide ? 'alac' : 'mp4a', wide, large);
      const db = cache();
      const file = await prepareGainFile(input(original), TRACK, db, live);
      const before = await read(file);
      expect(before.includes('replaygain')).toBe(false);
      const old = file.read(0, file.size - 1, live)[Symbol.asyncIterator]();
      const first = await old.next();
      if (first.done) throw Error('没有起播数据');
      db.value = JSON.stringify({ integrated: -21.85, truePeak: -19 });
      const after = await read(file);
      expect(after.length).toBe(before.length);
      expect(after.includes('replaygain_track_gain')).toBe(true);
      expect(after.includes('+3.85 dB')).toBe(true);
      expect(after.includes('0.11220185')).toBe(true);
      const oldBytes = [first.value];
      for (let next = await old.next(); !next.done; next = await old.next())
        oldBytes.push(next.value);
      expect(Buffer.concat(oldBytes).equals(before)).toBe(true);
      const start = after.indexOf('mdat') + (large ? 12 : 4);
      expect(after.subarray(start).equals(PAYLOAD)).toBe(true);
      const at = after.indexOf(wide ? 'co64' : 'stco') + 12;
      const offset = (i: number) =>
        wide ? Number(after.readBigUInt64BE(at + i * 8)) : after.readUInt32BE(at + i * 4);
      expect([offset(0), offset(1)]).toEqual([start, start + 256]);
      const tag = after.indexOf('udta');
      for (const [from, to] of [
        [0, 1],
        [tag - 10, tag + 45],
        [tag + 18, start + 7],
        [start - 3, start + 99],
        [start + 150, after.length - 1],
      ] as const)
        expect((await read(file, from, to)).equals(after.subarray(from, to + 1))).toBe(true);
      db.value = null;
      expect((await read(file)).equals(before)).toBe(true);
    },
  );

  it.each([
    [-9.72, -8.8, '-8.28 dB'],
    [-27.91, -1.938, '+0.93 dB'],
    [-33.8, -31, '+12.00 dB'],
    [-18, -0.4, '-0.60 dB'],
  ] as const)(
    '响度 %s LUFS、真峰值 %s dBTP 时按余量限制增益',
    async (integrated, truePeak, expected) => {
      const file = await prepareGainFile(
        input(sample()),
        TRACK,
        cache(JSON.stringify({ integrated, truePeak })),
        live,
      );
      expect((await read(file)).includes(expected)).toBe(true);
    },
  );

  it('空值、无真峰值、损坏记录和读取错误不产生增益，保留原音频', async () => {
    for (const value of [
      null,
      '{',
      '{}',
      '{"integrated":null,"truePeak":null}',
      '{"integrated":-10}',
      '{"integrated":-120,"truePeak":-4}',
      '{"integrated":-16,"truePeak":1e500}',
      '读失败',
    ]) {
      const db: GainCache = {
        key: (k) => k,
        get: () => {
          if (value === '读失败') throw Error('无法读取');
          return value;
        },
      };
      const file = await prepareGainFile(input(sample()), TRACK, db, live);
      const content = await read(file);
      expect(content.includes('replaygain')).toBe(false);
      expect(content.subarray(-PAYLOAD.length).equals(PAYLOAD)).toBe(true);
    }
  });

  it('按实际版本复用，双耳和下混分别测，回退立体声只用对应读数', async () => {
    const db = cache();
    const plain = await prepareGainFile(input(sample()), TRACK, db, live);
    const from = (actualMix: 'binaural' | 'downmix' | 'stereo') =>
      prepareGainFile(
        input(sample(), actualMix),
        { ...TRACK, mix: actualMix === 'stereo' ? 'binaural' : actualMix },
        db,
        live,
      );
    expect(plain.dynamicsKey).toBeTruthy();
    expect((await from('stereo')).dynamicsKey).toBe(plain.dynamicsKey);
    expect(
      new Set([
        plain.dynamicsKey,
        (await from('binaural')).dynamicsKey,
        (await from('downmix')).dynamicsKey,
      ]).size,
    ).toBe(3);
    const other = await prepareGainFile(input(sample('mp4a')), TRACK, db, live);
    expect(other.dynamicsKey).not.toBe(plain.dynamicsKey);
    const changed = sample();
    changed.writeUInt32BE(321, changed.indexOf('stsz') + 16);
    expect((await prepareGainFile(input(changed), TRACK, db, live)).dynamicsKey).not.toBe(
      plain.dynamicsKey,
    );
  });

  it('立体声用平台给的读数且不交出响度键，空间混音和取不到读数时仍由本机测量', async () => {
    const db = cache('{"integrated":-9,"truePeak":-2}');
    const given = async () => ({ integrated: -22, truePeak: -9 });
    const stereo = await prepareGainFile({ ...input(sample()), loudness: given }, TRACK, db, live);
    expect(stereo.dynamicsKey).toBeUndefined();
    expect((await read(stereo)).includes('+4.00 dB')).toBe(true);

    const binaural = await prepareGainFile(
      { ...input(sample(), 'binaural'), loudness: given },
      { ...TRACK, mix: 'binaural' },
      db,
      live,
    );
    expect(binaural.dynamicsKey).toBeTruthy();
    expect((await read(binaural)).includes('-9.00 dB')).toBe(true);

    // 最后一种永远不答复，起播不能一直等它
    for (const loudness of [
      async () => null,
      async () => ({ integrated: -200, truePeak: 0 }),
      async () => {
        throw Error('取不到');
      },
      () => new Promise<null>(() => {}),
    ]) {
      const file = await prepareGainFile({ ...input(sample()), loudness }, TRACK, db, live);
      expect(file.dynamicsKey).toBeTruthy();
      expect((await read(file)).includes('-9.00 dB')).toBe(true);
    }
  });

  it('未开启、其他平台、MV、未确认的来源和不支持的容器逐字节透传', async () => {
    const db = cache('{"integrated":-9,"truePeak":-2}');
    const source = input(sample());
    const { actualMix: ignored, ...unknown } = source;
    expect(ignored).toBe('stereo');
    for (const [original, request] of [
      [source, { ...TRACK, loudness: false }],
      [source, { ...TRACK, ref: { platform: 'bl', id: '7' } }],
      [source, { ...TRACK, ref: { platform: 'am', id: 'mv_7' } }],
      [unknown, TRACK],
      [input(sample(), 'downmix'), { ...TRACK, mix: 'binaural' }],
      [input(Buffer.alloc(500)), TRACK],
      [input(sample().subarray(0, 99)), TRACK],
    ] as const) {
      const file = await prepareGainFile(original, request, db, live);
      expect(file.dynamicsKey).toBeUndefined();
      expect((await read(file)).equals(await read(original))).toBe(true);
    }
  });

  it('不动来源已有的标签，偏移溢出或索引越界时也不改文件', async () => {
    for (const change of ['udta', 'overflow', 'truncated', 'oversize']) {
      const original = sample('mp4a', false);
      if (change === 'udta') original.write('udta', original.indexOf('trak'));
      if (change === 'overflow') original.writeUInt32BE(0xffffffff, original.indexOf('stco') + 12);
      if (change === 'truncated') original.writeUInt32BE(1234, original.indexOf('stco') + 8);
      if (change === 'oversize') original.writeUInt32BE(0x7fffffff, original.indexOf('moov') - 4);
      const file = await prepareGainFile(input(original), TRACK, cache(), live);
      expect((await read(file)).equals(original)).toBe(true);
    }
  });

  it.each(['1', 'open', 'check'])(
    '预读方式 %s 的文件在重播时采用新读数，未启用和其他混音不受影响',
    async (mode) => {
      const records = new Map<string, string>();
      const bytes = sample('mp4a', false);
      const music = startMusicStream({
        trustedOrigin: () => null,
        resolve: async () => {
          throw Error('没有外部地址');
        },
        appleDynamics: {
          key: (digest) => 'am-d1.0123456789abcdef.' + digest,
          get: (k) => records.get(k) ?? null,
        },
        files: {
          owns: (platform) => platform === 'am',
          open: async (ref, _quality, _signal, mix) =>
            input(bytes, ref.id === '9' ? 'stereo' : (mix ?? 'stereo')),
        },
      });
      const server = createServer(music.handle);
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      try {
        const address = server.address();
        if (!address || typeof address === 'string') throw Error('缺少本机地址');
        const url = 'http://127.0.0.1:' + address.port + '/music/stream/am/7.m4a?q=flac';
        const path = url + '&mix=binaural&rg=1';
        const target = readMixAddress(path);
        if (!target) throw Error('混音地址无效');
        const readUrl = async (path: string) =>
          Buffer.from(await (await fetch(path)).arrayBuffer());
        expect((await fetch(path + '&hold=' + mode, { method: 'HEAD' })).status).toBe(200);
        const first = await readUrl(path);
        expect(first.includes('replaygain')).toBe(false);
        const report = music.audioMix(target);
        expect(report.actualMix).toBe('binaural');
        if (!report.dynamicsKey) throw Error('缺少测量键');
        records.set(report.dynamicsKey, JSON.stringify({ integrated: -22, truePeak: -9 }));
        const second = await readUrl(path);
        expect(second.length).toBe(first.length);
        expect(second.includes('+4.00 dB')).toBe(true);
        expect(second.subarray(-PAYLOAD.length).equals(PAYLOAD)).toBe(true);
        const at = second.indexOf('udta');
        const stop = second.indexOf('mdat') + 15;
        const part = await fetch(path, { headers: { Range: `bytes=${at - 10}-${stop}` } });
        expect(part.status).toBe(206);
        expect(
          Buffer.from(await part.arrayBuffer()).equals(second.subarray(at - 10, stop + 1)),
        ).toBe(true);
        expect((await readUrl(url + '&mix=binaural')).equals(bytes)).toBe(true);
        expect((await readUrl(url + '&mix=downmix&rg=1')).includes('replaygain')).toBe(false);
        records.clear();
        expect((await readUrl(path)).equals(first)).toBe(true);
      } finally {
        music.dispose();
        server.closeAllConnections();
        await new Promise<void>((done) => server.close(() => done()));
      }
    },
  );

  it('取消读取时立即交还取消信号，不能把中止当成不支持的格式', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      prepareGainFile(input(sample()), TRACK, cache(), controller.signal),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });
});
