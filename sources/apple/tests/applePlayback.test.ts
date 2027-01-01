import { createCipheriv } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MusicError } from '../../../src/server/musicError.ts';
import type { MusicSource } from '../../../src/server/musicSource.ts';
import type { AppleAccount } from '../appleAccount.ts';
import type { AppleHost } from '../appleHost.ts';
import { createApplePlayback } from '../applePlayback.ts';
import { readAppleSong } from '../appleRecords.ts';
import { startAppleSource } from '../appleSource.ts';

const signal = new AbortController().signal;
const directories: string[] = [];

const SONG = {
  kind: 'songs',
  id: '535824738',
  name: '晴天',
  artistName: '周杰伦',
  artists: [{ id: '1', name: '周杰伦' }],
  albumName: '叶惠美',
  albumId: '2',
  durationMs: 269000,
  playable: true,
  releaseDate: '2003-07-31',
  discNumber: 1,
  trackNumber: 3,
  image: {
    url: 'https://is1-ssl.mzstatic.com/image/thumb/Music/v4/a/{w}x{h}{c}.{f}',
    width: 1000,
    height: 1000,
  },
};

afterEach(() => {
  for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true });
});

function opener(source: MusicSource): NonNullable<MusicSource['open']> {
  if (!source.open) throw new Error('Apple source has no open');
  return source.open;
}

function trackReader(source: MusicSource): NonNullable<MusicSource['tracks']> {
  if (!source.tracks) throw new Error('Apple source has no tracks');
  return source.tracks;
}

function directory() {
  const path = mkdtempSync(join(tmpdir(), 'theme-apple-playback-'));
  directories.push(path);
  return path;
}

function mockAccount(
  onCall: (
    operation: string,
    input: unknown,
    signal: AbortSignal,
    timeout?: number,
    discard?: (data: unknown) => void,
  ) => Promise<unknown>,
): AppleAccount {
  const signedOut = Promise.resolve({ state: 'signed-out' } as const);
  return {
    call: onCall,
    ready: () => Promise.resolve(),
    sourceAccount: () => ({ nickname: null, vip: true }),
    account: () =>
      Promise.resolve({
        state: 'signed-in',
        profile: { storefront: 'cn' },
      } as const),
    loginStart: () => Promise.resolve({ status: 'invalid-credentials' } as const),
    login2FA: () => Promise.resolve({ status: 'session-expired' } as const),
    loginCancel: () => Promise.resolve({ cancelled: false }),
    logout: () => signedOut,
    deviceSlots: () => Promise.resolve({ total: 0, limit: 10, slots: [] }),
    removeDeviceSlot: () => Promise.resolve({ removed: true }),
  };
}

function setup(
  stateDirectory = directory(),
  audioPath = join(stateDirectory, 'audio', 'track.m4a'),
  audioReply: Record<string, unknown> = {},
) {
  const hostCalls: { operation: string; input: unknown }[] = [];
  const accountCalls: { operation: string; input: unknown; timeout: number | undefined }[] = [];
  const host: AppleHost = {
    call: (operation, input) => {
      hostCalls.push({ operation, input });
      if (operation === 'search') return Promise.resolve({ items: [SONG], nextOffset: 21 });
      if (operation === 'details') return Promise.resolve(SONG);
      return Promise.resolve(null);
    },
    dispose: () => Promise.resolve(),
  };
  const account = mockAccount((operation, input, _signal, timeout) => {
    accountCalls.push({ operation, input, timeout });
    if (operation === 'audio-stream') return Promise.resolve({ streamable: false });
    return Promise.resolve({ path: audioPath, ...audioReply });
  });
  return {
    source: startAppleSource(host, account, { stateDirectory }),
    hostCalls,
    accountCalls,
    stateDirectory,
  };
}

describe('Apple 通用播放来源', () => {
  it('搜索歌曲并把 Apple 字段转成通用曲目，同时按 traits 推导音质档位', async () => {
    const { source, hostCalls } = setup();
    const result = await source.search(
      { platform: 'am', kind: 'track', query: '晴天', cursor: null },
      signal,
    );
    expect(hostCalls).toEqual([
      {
        operation: 'search',
        input: { kind: 'songs', term: '晴天', storefront: 'cn' },
      },
    ]);
    expect(result).toMatchObject({
      nextCursor: '21',
      total: null,
      discardedCount: 0,
      items: [
        {
          ref: { platform: 'am', id: '535824738' },
          title: '晴天',
          subtitle: null,
          artists: [{ ref: { platform: 'am', id: '1' }, name: '周杰伦' }],
          album: { ref: { platform: 'am', id: '2' }, title: '叶惠美' },
          durationMs: 269000,
          artwork: 'https://is1-ssl.mzstatic.com/image/thumb/Music/v4/a/600x600bb.jpg',
          qualities: ['320k', 'flac', 'flac24bit'],
          playable: 'flac24bit',
          access: null,
          releaseDate: '2003-07-31',
          disc: 1,
          trackNumber: 3,
        },
      ],
    });

    expect(readAppleSong({ ...SONG, traits: ['lossless'] })).toMatchObject({
      qualities: ['320k', 'flac'],
      playable: 'flac',
    });
    expect(readAppleSong({ ...SONG, traits: ['hi-res-lossless'] })).toMatchObject({
      qualities: ['320k', 'flac', 'flac24bit'],
      playable: 'flac24bit',
    });
    expect(readAppleSong({ ...SONG, traits: ['spatial'] })).toMatchObject({
      qualities: ['320k'],
      playable: '320k',
    });
  });

  it('搜索游标按偏移传回 Apple，非数字游标拒绝', async () => {
    const { source, hostCalls } = setup();
    await source.search({ platform: 'am', kind: 'track', query: '晴天', cursor: '21' }, signal);
    expect(hostCalls[0]?.input).toEqual({
      kind: 'songs',
      term: '晴天',
      storefront: 'cn',
      offset: 21,
    });
    await expect(
      source.search({ platform: 'am', kind: 'track', query: '晴天', cursor: 'next' }, signal),
    ).rejects.toMatchObject({ code: 'invalid-request' });
  });

  it('按曲目 ID 重新取资料，重复 ID 只请求一次', async () => {
    const { source, hostCalls } = setup();
    await expect(
      trackReader(source)({ platform: 'am', ids: ['535824738', '535824738'] }, signal),
    ).resolves.toMatchObject([{ ref: { platform: 'am', id: '535824738' }, title: '晴天' }]);
    expect(hostCalls).toEqual([
      {
        operation: 'details',
        input: { kind: 'songs', id: '535824738', storefront: 'cn' },
      },
    ]);
  });

  it('只有后端支持选轨才提供混音，整轨读取按实际版本回报', async () => {
    const root = directory();
    const audio = join(root, 'audio', 'selection.m4a');
    mkdirSync(join(root, 'audio'), { recursive: true });
    writeFileSync(audio, 'mix');
    const account = mockAccount(async (operation, input) => {
      if (operation === 'audio-stream') return { streamable: false };
      if (typeof input !== 'object' || input === null) throw new Error('没有音轨请求');
      const mix = Reflect.get(input, 'mix');
      if (mix === 'binaural') return { path: audio, actualMix: mix };
      if (mix === 'downmix')
        return {
          path: audio,
          actualMix: 'stereo',
          actualQuality: 'flac',
          availableMixes: ['binaural'],
        };
      return { path: audio, actualMix: 'stereo', availableMixes: [] };
    });
    const host: AppleHost = { call: async () => null, dispose: async () => {} };
    const source = startAppleSource(host, account, { stateDirectory: root, audioMix: true });
    expect(source.platforms()[0]?.capabilities.mixes).toEqual(['binaural', 'downmix']);
    const ref = { platform: 'am', id: '7' } as const;
    const open = opener(source);
    await expect(open(ref, 'flac', signal)).resolves.toMatchObject({
      actualMix: 'stereo',
      availableMixes: [],
    });
    await expect(open(ref, 'flac', signal, 'binaural')).resolves.toMatchObject({
      actualMix: 'binaural',
      requestedQuality: 'flac',
    });
    await expect(open(ref, 'flac', signal, 'downmix')).resolves.toMatchObject({
      actualMix: 'stereo',
      availableMixes: ['binaural'],
      actualQuality: 'flac',
    });
    await expect(open({ ...ref, id: 'mv_7' }, 'flac', signal, 'binaural')).rejects.toMatchObject({
      code: 'invalid-request',
    });
    await source.dispose();
  });

  it.each(['authentication', 'license-refused', 'rate-limited', 'timeout', 'cancelled'] as const)(
    '请求空间混音遇到 %s 时保留错误，不换成立体声',
    async (code) => {
      const playback = createApplePlayback({
        stateDirectory: directory(),
        account: mockAccount(async (operation, input) => {
          if (
            operation === 'audio-stream' &&
            typeof input === 'object' &&
            input !== null &&
            Reflect.get(input, 'mix') === 'binaural'
          )
            throw new MusicError(code);
          throw new MusicError('invalid-request');
        }),
      });
      try {
        await expect(
          playback.open({ platform: 'am', id: '7' }, 'flac', signal, 'binaural'),
        ).rejects.toMatchObject({ code });
      } finally {
        await playback.dispose();
      }
    },
  );

  it('下载按立体声选轨，流式和整首读取都能区分下载与播放', async () => {
    const root = directory();
    const path = join(root, 'audio', 'selection.m4a');
    mkdirSync(join(root, 'audio'), { recursive: true });
    const ref = { platform: 'am', id: '7' } as const;
    const account = mockAccount(async (operation, input) => {
      const downloading =
        typeof input === 'object' && input !== null && Reflect.get(input, 'download') === true;
      if (!downloading) throw new MusicError('unplayable');
      if (operation === 'audio-stream') return { streamable: false };
      writeFileSync(path, 'audio');
      return { path, actualMix: 'stereo', actualQuality: 'flac' };
    });
    const host: AppleHost = { call: async () => null, dispose: async () => {} };
    const source = startAppleSource(host, account, { stateDirectory: root, audioMix: true });
    const open = opener(source);
    try {
      const file = await open(ref, 'flac', signal, undefined, 'download');
      expect(file).toMatchObject({ actualQuality: 'flac', actualMix: 'stereo' });
      await file.close?.();
      await expect(open(ref, 'flac', signal)).rejects.toMatchObject({ code: 'unplayable' });
      await expect(open(ref, 'flac', signal, 'binaural', 'download')).rejects.toMatchObject({
        code: 'invalid-request',
      });
      await expect(
        open({ ...ref, id: 'mv_7' }, 'flac', signal, undefined, 'download'),
      ).rejects.toMatchObject({ code: 'invalid-request' });
    } finally {
      await source.dispose();
    }
  });

  it('下载移交整首临时文件，不占用播放缓存，交出后清理来源不影响文件', async () => {
    const root = directory();
    const audio = join(root, 'audio');
    mkdirSync(audio, { recursive: true });
    const target = join(root, 'saved.part');
    let seq = 0;
    const playback = createApplePlayback({
      stateDirectory: root,
      maxAudioFiles: 1,
      maxAudioBytes: 10,
      account: mockAccount(async (operation) => {
        if (operation === 'audio-stream') return { streamable: false };
        const path = join(audio, `audio-${++seq}.m4a`);
        writeFileSync(path, '0123456789');
        return { path, actualQuality: 'flac' };
      }),
    });
    const ref = { platform: 'am', id: '7' } as const;
    try {
      const playing = await playback.open(ref, 'flac', signal);
      expect(playing.stageDownload).toBeUndefined();
      const file = await playback.open(ref, 'flac', signal, undefined, 'download');
      const original = join(audio, 'audio-2.m4a');
      const id = statSync(original, { bigint: true }).ino;
      if (!file.stageDownload) throw new Error('缺少文件移交能力');
      await file.stageDownload(target, signal, () => {});
      expect(existsSync(original)).toBe(false);
      expect(statSync(target, { bigint: true }).ino).toBe(id);
      await expect(file.stageDownload(target, signal, () => {})).rejects.toMatchObject({
        code: 'upstream-unavailable',
      });
      await file.close?.();
      const parts: Buffer[] = [];
      for await (const part of playing.read(0, 9, signal)) parts.push(Buffer.from(part));
      expect(Buffer.concat(parts).toString()).toBe('0123456789');
    } finally {
      await playback.dispose();
    }
    expect(readFileSync(target, 'utf8')).toBe('0123456789');
  });

  it('移交时写入失败或取消，原临时文件仍由来源负责清理', async () => {
    const { source, stateDirectory } = setup();
    const dir = join(stateDirectory, 'audio');
    const path = join(dir, 'track.m4a');
    mkdirSync(dir, { recursive: true });
    const target = join(stateDirectory, 'missing', 'file.part');
    try {
      for (const cancel of [false, true]) {
        writeFileSync(path, '0123456789');
        const file = await opener(source)(
          { platform: 'am', id: '7' },
          'flac',
          signal,
          undefined,
          'download',
        );
        if (!file.stageDownload) throw new Error('缺少文件移交能力');
        const stop = new AbortController();
        if (cancel) stop.abort();
        await expect(file.stageDownload(target, stop.signal, () => {})).rejects.toMatchObject({
          code: cancel ? 'cancelled' : 'ENOENT',
        });
        await file.close?.();
        expect(existsSync(path)).toBe(false);
        expect(existsSync(target)).toBe(false);
      }
    } finally {
      await source.dispose();
    }
  });

  it('取消后迟到的文件只清理模块自己生成的临时音频', async () => {
    const root = directory();
    const dir = join(root, 'audio');
    mkdirSync(dir, { recursive: true });
    const late = join(dir, 'audio-11111111-1111-4111-8111-111111111111.m4a');
    const other = join(dir, 'my-track.m4a');
    const outside = join(root, 'audio-22222222-2222-4222-8222-222222222222.m4a');
    let discard: ((data: unknown) => void) | undefined;
    const playback = createApplePlayback({
      stateDirectory: root,
      account: mockAccount(async (operation, _input, _signal, _timeout, onDiscard) => {
        if (operation === 'audio-stream') return { streamable: false };
        discard = onDiscard;
        throw new MusicError('cancelled');
      }),
    });
    try {
      const ref = { platform: 'am', id: '7' } as const;
      await expect(playback.open(ref, 'flac', signal, undefined, 'download')).rejects.toMatchObject(
        {
          code: 'cancelled',
        },
      );
      if (!discard) throw new Error('取消后的文件无人清理');
      for (const path of [outside, other, late]) {
        writeFileSync(path, 'temporary');
        discard({ path });
      }
      await vi.waitFor(() => expect(existsSync(late)).toBe(false));
      expect(readFileSync(other, 'utf8')).toBe('temporary');
      expect(readFileSync(outside, 'utf8')).toBe('temporary');
    } finally {
      await playback.dispose();
    }
  });

  it('打开解密文件并按范围读取', async () => {
    const { source, accountCalls, stateDirectory } = setup();
    mkdirSync(join(stateDirectory, 'audio'), { recursive: true });
    writeFileSync(join(stateDirectory, 'audio', 'track.m4a'), '0123456789');
    const file = await opener(source)({ platform: 'am', id: '535824738' }, '320k', signal);
    expect(file.size).toBe(10);
    expect(file.requestedQuality).toBe('320k');
    expect(file.actualQuality).toBeNull();
    const chunks: Buffer[] = [];
    for await (const chunk of file.read(2, 7, signal)) chunks.push(Buffer.from(chunk));
    expect(Buffer.concat(chunks).toString()).toBe('234567');
    expect(accountCalls).toEqual([
      {
        operation: 'audio-stream',
        input: { id: '535824738', quality: '320k' },
        timeout: undefined,
      },
      {
        operation: 'audio',
        input: { id: '535824738', quality: '320k' },
        timeout: 190_000,
      },
    ]);
  });

  it('请求无损或 Hi-Res 时优先尝试流式计划，不可流式时回退整首并透传实际音质', async () => {
    const stateDirectory = directory();
    const audioPath = join(stateDirectory, 'audio', 'hires.m4a');
    mkdirSync(join(stateDirectory, 'audio'), { recursive: true });
    writeFileSync(audioPath, 'ALAC-DATA');

    const { source, accountCalls } = setup(stateDirectory, audioPath, {
      actualQuality: 'flac24bit',
    });
    const hiRes = await opener(source)({ platform: 'am', id: '535824738' }, 'flac24bit', signal);
    expect(hiRes.requestedQuality).toBe('flac24bit');
    expect(hiRes.actualQuality).toBe('flac24bit');
    expect(accountCalls).toEqual([
      {
        operation: 'audio-stream',
        input: { id: '535824738', quality: 'flac24bit' },
        timeout: undefined,
      },
      {
        operation: 'audio',
        input: { id: '535824738', quality: 'flac24bit' },
        timeout: 190_000,
      },
    ]);

    const invalid = setup(stateDirectory, audioPath, { actualQuality: 'unknown-tier' });
    const lossless = await opener(invalid.source)(
      { platform: 'am', id: '535824738' },
      'flac',
      signal,
    );
    expect(lossless.actualQuality).toBeNull();
  });

  it('流式计划报许可拒绝时直接失败，不回退再请求整首解密', async () => {
    const stateDirectory = directory();
    const calls: string[] = [];
    const playback = createApplePlayback({
      account: mockAccount((operation) => {
        calls.push(operation);
        return Promise.reject(new MusicError('license-refused'));
      }),
      stateDirectory,
    });
    await expect(
      playback.open({ platform: 'am', id: '535824738' }, '320k', signal),
    ).rejects.toMatchObject({ code: 'license-refused' });
    expect(calls).toEqual(['audio-stream']);
  });

  it.each(['audio-stream', 'audio'])(
    '单曲 %s 被拒而账号仍有效，其他曲目已缓存的数据可以跳读',
    async (operation) => {
      const stateDirectory = directory();
      mkdirSync(join(stateDirectory, 'audio'), { recursive: true });
      const path = join(stateDirectory, 'audio', 'track.m4a');
      writeFileSync(path, '0123456789');
      let denied = false;
      const playback = createApplePlayback({
        stateDirectory,
        account: mockAccount(async (op) => {
          if (denied && op === operation) throw new MusicError('authentication');
          return op === 'audio-stream' ? { streamable: false } : { path };
        }),
      });
      try {
        const cached = await playback.open({ platform: 'am', id: '1' }, '320k', signal);
        denied = true;
        await expect(
          playback.open({ platform: 'am', id: '2' }, '320k', signal),
        ).rejects.toMatchObject({ code: 'authentication' });
        const parts: Buffer[] = [];
        for await (const part of cached.read(2, 7, signal)) parts.push(Buffer.from(part));
        expect(Buffer.concat(parts).toString()).toBe('234567');
      } finally {
        await playback.dispose();
      }
    },
  );

  it('拒绝状态目录之外的输出文件', async () => {
    const outside = join(directory(), 'track.m4a');
    writeFileSync(outside, '0123456789');
    const { source } = setup(directory(), outside);
    await expect(
      opener(source)({ platform: 'am', id: '535824738' }, '320k', signal),
    ).rejects.toMatchObject({
      code: 'invalid-upstream',
    });
  });

  it('首次打开前清理遗留的临时音频，超出配额时按最久未用淘汰空闲文件', async () => {
    const stateDirectory = directory();
    const audioDir = join(stateDirectory, 'audio');
    mkdirSync(audioDir, { recursive: true });
    const residue = join(audioDir, 'audio-11111111-1111-4111-8111-111111111111.m4a');
    writeFileSync(residue, 'stale');
    let seq = 0;
    const files: string[] = [];
    const playback = createApplePlayback({
      account: mockAccount((operation) => {
        if (operation === 'audio-stream') return Promise.resolve({ streamable: false });
        const path = join(audioDir, `track-${++seq}.m4a`);
        writeFileSync(path, '0123456789');
        files.push(path);
        return Promise.resolve({ path });
      }),
      stateDirectory,
      maxAudioFiles: 2,
      maxAudioBytes: 100,
    });
    const first = await playback.open({ platform: 'am', id: '1' }, '320k', signal);
    expect(existsSync(residue)).toBe(false);
    // 持有 first 的读取器时不会被淘汰，读完后再打开第三首才淘汰
    const reader = first.read(0, 9, signal)[Symbol.asyncIterator]();
    await reader.next();
    await playback.open({ platform: 'am', id: '2' }, '320k', signal);
    await playback.open({ platform: 'am', id: '3' }, '320k', signal);
    expect(existsSync(files[0]!)).toBe(true);
    await reader.return?.();
    await playback.open({ platform: 'am', id: '4' }, '320k', signal);
    await vi.waitFor(() => expect(existsSync(files[1]!)).toBe(false));
    playback.clear();
    await vi.waitFor(() => {
      expect(existsSync(files[2]!)).toBe(false);
      expect(existsSync(files[3]!)).toBe(false);
    });
  });

  it('上一首仍占用配额时，刚打开的下一首也能完成首次读取', async () => {
    const stateDirectory = directory();
    const root = join(stateDirectory, 'audio');
    mkdirSync(root);
    let sequence = 0;
    const playback = createApplePlayback({
      account: mockAccount(async (operation) => {
        if (operation === 'audio-stream') return { streamable: false };
        const path = join(root, `track-${++sequence}.m4a`);
        writeFileSync(path, 'abcdefgh');
        return { path };
      }),
      stateDirectory,
      maxAudioFiles: 1,
    });
    const first = await playback.open({ platform: 'am', id: '1' }, '320k', signal);
    const reader = first.read(0, 7, signal)[Symbol.asyncIterator]();
    try {
      await reader.next();
      const next = await playback.open({ platform: 'am', id: '2' }, '320k', signal);
      const bytes: Uint8Array[] = [];
      for await (const part of next.read(2, 5, signal)) bytes.push(part);
      expect(Buffer.concat(bytes).toString()).toBe('cdef');
    } finally {
      await reader.return?.();
      await playback.dispose();
    }
  });

  it('打开 mv_ 前缀 MV 曲目时路由至 mv-audio-stream 与 mv-audio，仅输出纯音频给 fb2k', async () => {
    const stateDirectory = directory();
    const audioDir = join(stateDirectory, 'audio');
    mkdirSync(audioDir, { recursive: true });
    const mvAudioFile = join(audioDir, 'audio-mv.m4a');
    writeFileSync(mvAudioFile, 'mv-audio-bytes');
    const calls: { operation: string; input: unknown }[] = [];
    const playback = createApplePlayback({
      account: mockAccount((operation, input) => {
        calls.push({ operation, input });
        if (operation === 'mv-audio-stream') return Promise.resolve({ streamable: false });
        if (operation === 'mv-audio') return Promise.resolve({ path: mvAudioFile });
        throw new Error(`unexpected ${operation}`);
      }),
      stateDirectory,
    });
    const opened = await playback.open({ platform: 'am', id: 'mv_155667788' }, '320k', signal);
    expect(calls).toEqual([
      { operation: 'mv-audio-stream', input: { id: '155667788' } },
      { operation: 'mv-audio', input: { id: '155667788' } },
    ]);
    const chunks: Uint8Array[] = [];
    for await (const chunk of opened.read(0, opened.size - 1, signal)) chunks.push(chunk);
    expect(Buffer.concat(chunks).toString('utf8')).toBe('mv-audio-bytes');
    await playback.dispose();
  });

  it('关闭后阻断新读取，最后一个读者退出后清理临时文件', async () => {
    const stateDirectory = directory();
    const audioDir = join(stateDirectory, 'audio');
    mkdirSync(audioDir, { recursive: true });
    let seq = 0;
    const created: string[] = [];
    const playback = createApplePlayback({
      account: mockAccount((operation) => {
        if (operation === 'audio-stream') return Promise.resolve({ streamable: false });
        const path = join(audioDir, `close-${++seq}.m4a`);
        writeFileSync(path, '0123456789');
        created.push(path);
        return Promise.resolve({ path });
      }),
      stateDirectory,
    });
    try {
      const idle = await playback.open({ platform: 'am', id: '1' }, '320k', signal);
      expect(existsSync(created[0]!)).toBe(true);
      await idle.close?.();
      expect(existsSync(created[0]!)).toBe(false);

      const busy = await playback.open({ platform: 'am', id: '2' }, '320k', signal);
      const reader = busy.read(0, 9, signal)[Symbol.asyncIterator]();
      await reader.next();
      await busy.close?.();
      // 已标记关闭时不再放行新的读取者，已有读者退出后立即删文件
      await expect(busy.read(0, 9, signal)[Symbol.asyncIterator]().next()).rejects.toMatchObject({
        code: 'upstream-unavailable',
      });
      expect(existsSync(created[1]!)).toBe(true);
      await reader.return?.();
      await vi.waitFor(() => expect(existsSync(created[1]!)).toBe(false));
    } finally {
      await playback.dispose();
    }
  });

  function streamFiles({ ignoredRange = false, largeParts = 0 } = {}) {
    const u32 = (values: readonly number[]) => {
      const buf = Buffer.alloc(values.length * 4);
      values.forEach((v, i) => buf.writeUInt32BE(v >>> 0, i * 4));
      return buf;
    };
    const box = (type: string, ...parts: readonly Uint8Array[]): Buffer => {
      const body = Buffer.concat(parts);
      const head = Buffer.alloc(8);
      head.writeUInt32BE(8 + body.length, 0);
      head.write(type, 4, 'ascii');
      return Buffer.concat([head, body]);
    };
    const key = Buffer.from('00112233445566778899aabbccddeeff', 'hex');
    const iv = Buffer.from('ffeeddccbbaa99887766554433221100', 'hex');
    const init = (() => {
      const ftyp = box('ftyp', Buffer.from('M4A \x00\x00\x00\x00M4A mp42isom', 'latin1'));
      const mvhd = box('mvhd', Buffer.alloc(100));
      mvhd.writeUInt32BE(44100, 8 + 12);
      const tkhd = box('tkhd', Buffer.alloc(84));
      tkhd.writeUInt32BE(1, 8 + 12);
      const mdhd = box('mdhd', Buffer.alloc(24));
      mdhd.writeUInt32BE(44100, 8 + 12);
      const hdlr = box(
        'hdlr',
        Buffer.concat([Buffer.alloc(8), Buffer.from('soun'), Buffer.alloc(12)]),
      );
      const smhd = box('smhd', Buffer.alloc(8));
      const dinf = box('dinf', box('dref', u32([0, 0])));
      const stsd = box('stsd', u32([0, 1]), box('mp4a', Buffer.alloc(28)));
      const moov = box(
        'moov',
        mvhd,
        box('trak', tkhd, box('mdia', mdhd, hdlr, box('minf', smhd, dinf, box('stbl', stsd)))),
        box('mvex', box('trex', u32([0, 1, 1, 1024, 0, 0]))),
      );
      return Buffer.concat([ftyp, moov]);
    })();
    const sample = Buffer.alloc(32, 0x5a);
    const cipher = createCipheriv('aes-128-cbc', key, iv);
    cipher.setAutoPadding(false);
    const encrypted = Buffer.concat([cipher.update(sample), cipher.final()]);
    const tfhd = box('tfhd', u32([0x020000, 1]));
    const trun = box('trun', u32([0x201, 1, 0, sample.length]));
    const moof = box('moof', box('traf', tfhd, trun));
    moof.writeInt32BE(moof.length + 8, 8 + 8 + tfhd.length + 8 + 8);
    const segment = Buffer.concat([moof, box('mdat', encrypted)]);
    const remote = Buffer.concat([init, segment, segment]);
    // 只打开文件时，后续分片只需提供索引，按声明的样本长度计算输出大小
    const partBytes = 32 * 1024 ** 2;
    const partLength = moof.length + 8 + partBytes;
    const segments = [0, 1].map((i) => ({
      offset: init.length + i * segment.length,
      length: segment.length,
      duration: 2,
    }));
    for (let i = 0; i < largeParts; i += 1)
      segments.push({ offset: remote.length + i * partLength, length: partLength, duration: 2 });

    const streamDir = directory();
    const streamPlayback = createApplePlayback({
      stateDirectory: streamDir,
      account: mockAccount(async (operation) => {
        if (operation !== 'audio-stream') throw new Error(`unexpected ${operation}`);
        return {
          streamable: true,
          codec: 'mp4a',
          actualQuality: '320k',
          mediaUrl: 'https://aod.itunes.apple.com/test/track.m4a',
          init: init.toString('base64'),
          key: key.toString('base64'),
          iv: iv.toString('base64'),
          segments,
        };
      }),
      fetchRange: async (_url, initReq) => {
        const header = new Headers(initReq?.headers).get('range') ?? '';
        const match = /^bytes=(\d+)-(\d+)$/.exec(header);
        const start = Number(match?.[1] ?? 0);
        const end = Number(match?.[2] ?? remote.length - 1);
        if (start >= remote.length) {
          const head = Buffer.alloc(end - start + 1);
          moof.copy(head);
          head.writeUInt32BE(partBytes, moof.length - 4);
          head.writeUInt32BE(partBytes + 8, moof.length);
          head.write('mdat', moof.length + 4, 'ascii');
          return new Response(head, { status: 206 });
        }
        if (ignoredRange && start === remote.length - sample.length)
          return new Response(null, { status: 200, headers: { 'content-length': '50000000' } });
        const slice = remote.subarray(start, end + 1);
        return new Response(slice, { status: 206 });
      },
    });
    return { streamDir, streamPlayback };
  }

  it('分片播放能打开超过 512 MiB 的单曲，输出超过 1 GiB 时回收临时文件', async () => {
    const ref = { platform: 'am', id: '3' } as const;
    const large = streamFiles({ largeParts: 17 });
    const oversized = streamFiles({ largeParts: 32 });
    try {
      const file = await large.streamPlayback.open(ref, '320k', signal);
      expect(file.size).toBeGreaterThan(512 * 1024 ** 2);
      await file.close?.();
      await expect(oversized.streamPlayback.open(ref, '320k', signal)).rejects.toMatchObject({
        code: 'audio-too-large',
      });
      expect(readdirSync(join(oversized.streamDir, 'audio'))).toEqual([]);
    } finally {
      await Promise.all([large.streamPlayback.dispose(), oversized.streamPlayback.dispose()]);
    }
  });

  it('索引成功后服务器忽略正文范围，按上游失败处理并释放临时文件', async () => {
    const { streamDir, streamPlayback } = streamFiles({ ignoredRange: true });
    const ref = { platform: 'am', id: '3' } as const;
    const target = join(streamDir, 'partial');
    try {
      const file = await streamPlayback.open(ref, '320k', signal, undefined, 'download');
      if (!file.stageDownload) throw new Error('缺少流式文件移交能力');
      await expect(file.stageDownload(target, signal, () => {})).rejects.toMatchObject({
        code: 'upstream-unavailable',
      });
      expect(existsSync(target)).toBe(false);
      expect(readdirSync(join(streamDir, 'audio'))).toEqual([]);
    } finally {
      await streamPlayback.dispose();
    }
  });

  it('流式文件移交后保留完整内容，清空和取消时等待读写结束再清理', async () => {
    const { streamDir, streamPlayback } = streamFiles();
    try {
      const streamed = await streamPlayback.open({ platform: 'am', id: '3' }, '320k', signal);
      const parts: Buffer[] = [];
      for await (const part of streamed.read(0, streamed.size - 1, signal))
        parts.push(Buffer.from(part));
      expect(Buffer.concat(parts).length).toBe(streamed.size);
      expect(readdirSync(join(streamDir, 'audio'))).toHaveLength(1);
      // 并发 clear 后再 await close，close 必须等到异步删除真正落盘完成后才兑现
      streamPlayback.clear();
      await streamed.close?.();
      expect(readdirSync(join(streamDir, 'audio'))).toEqual([]);

      const ref = { platform: 'am', id: '3' } as const;
      const saved = join(streamDir, 'saved.part');
      const download = await streamPlayback.open(ref, '320k', signal, undefined, 'download');
      if (!download.stageDownload) throw new Error('缺少流式文件移交能力');
      await download.stageDownload(saved, signal, () => {});
      await download.close?.();
      expect(readFileSync(saved)).toEqual(Buffer.concat(parts));
      expect(readdirSync(join(streamDir, 'audio'))).toEqual([]);

      const cancelled = await streamPlayback.open(ref, '320k', signal, undefined, 'download');
      if (!cancelled.stageDownload) throw new Error('缺少流式文件移交能力');
      const partial = join(streamDir, 'cancelled.part');
      await expect(
        cancelled.stageDownload(partial, signal, () => streamPlayback.clear()),
      ).rejects.toMatchObject({ code: 'cancelled' });
      expect(existsSync(partial)).toBe(false);
      expect(readdirSync(join(streamDir, 'audio'))).toEqual([]);
    } finally {
      await streamPlayback.dispose();
    }
  });
});
