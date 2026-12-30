import { setTimeout as delay } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { createAppleMediaFetch } from '../appleMediaFetch.ts';

const MEDIA_URL = 'https://aod-ssl.itunes.apple.com/recording.mp4';
const DATA = Buffer.alloc(4096, 42);

function response(start: number, tag: string, body: ConstructorParameters<typeof Response>[0]) {
  return new Response(body, {
    status: 206,
    headers: {
      'Content-Range': 'bytes ' + start + '-4095/8192',
      ETag: tag,
    },
  });
}

function stalled(signal: AbortSignal, resume?: (finish: () => void) => void) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
      resume?.(() => {
        if (signal.aborted) return;
        controller.enqueue(DATA.subarray(0, 100));
        controller.close();
      });
    },
  });
}

describe('音频范围请求的备用连接', () => {
  it.each(['"A"', '"B"'])('用实际提供前缀的连接验证续传响应 %s', async (tag) => {
    let resume: (() => void) | undefined;
    const read = createAppleMediaFetch(async (_url, init) => {
      const signal = init?.signal;
      if (!signal) throw new Error('缺少中止信号');
      const range = new Headers(init?.headers).get('range');
      if (range === 'bytes=100-4095') return response(100, tag, DATA.subarray(100));
      if (!resume)
        return response(
          0,
          '"A"',
          stalled(signal, (finish) => {
            resume = finish;
          }),
        );
      // 备用连接先送到文件标识，主连接随后才送来前缀并断开
      setImmediate(resume);
      return response(0, '"B"', stalled(signal));
    }, MEDIA_URL);
    const bytes = read(MEDIA_URL, 0, DATA.length, AbortSignal.timeout(4000), { probe: true });
    if (tag === '"A"') expect(Buffer.from(await bytes)).toEqual(DATA);
    else await expect(bytes).rejects.toMatchObject({ code: 'invalid-upstream' });
  });

  it('同时等待补读的索引从取得连接后才开始计时', { timeout: 10000 }, async () => {
    const held = new Set<string>();
    const read = createAppleMediaFetch(async (url, init) => {
      const signal = init?.signal;
      if (!signal) throw new Error('缺少中止信号');
      const name = String(url);
      if (!held.has(name)) {
        held.add(name);
        return response(0, '"A"', stalled(signal));
      }
      await delay(700, undefined, { signal });
      return response(0, '"A"', DATA);
    }, MEDIA_URL);
    const signal = AbortSignal.timeout(7500);
    const requests = Array.from({ length: 6 }, (_, index) =>
      read(MEDIA_URL + '?part=' + index, 0, DATA.length, signal, { probe: true }),
    );
    for (const data of await Promise.all(requests)) expect(Buffer.from(data)).toEqual(DATA);
  });
});

describe('独立视频分片的范围请求', () => {
  it('索引传到一半断开且重试又从头答 200 时，前缀不会重复', async () => {
    const bytes = Buffer.from('0123456789abcdefghij');
    let cut = true;
    const read = createAppleMediaFetch(
      async () => {
        if (!cut) return new Response(bytes);
        cut = false;
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(bytes.subarray(0, 5));
            },
            pull(controller) {
              controller.error(new Error('模拟分片中断'));
            },
          }),
        );
      },
      MEDIA_URL,
      'video',
    );
    const index = await read(MEDIA_URL + '?part=1', 0, 12, new AbortController().signal, {
      probe: true,
      allowShorter: true,
    });
    expect(Buffer.from(index)).toEqual(bytes.subarray(0, 12));
  });
});

describe('视频正文复原', () => {
  it('连续三次断流后仍能交出整片，已经用于首片索引的前缀不从头重读', async () => {
    const bytes = Buffer.from(Array.from({ length: 4096 }, (_, i) => i % 251));
    let available = 0;
    const read = createAppleMediaFetch(
      async (_url, init) => {
        const range = new Headers(init?.headers).get('range');
        const start = Number(/^bytes=(\d+)-/.exec(range ?? '')?.[1]);
        if (start !== available) return new Response(null, { status: 416 });
        available = start < 768 ? start + 256 : bytes.length;
        return response(start, '"A"', bytes.subarray(start, available));
      },
      MEDIA_URL,
      'video',
    );
    let first: Uint8Array | null = null;
    const packet = await read(MEDIA_URL, 0, bytes.length, new AbortController().signal, {
      inspect: (part) => {
        first ??= part.slice();
        return part.length;
      },
    });
    expect(first).toEqual(Uint8Array.from(bytes.subarray(0, 256)));
    expect(Buffer.from(packet)).toEqual(bytes);
  });

  it.each(['前缀', '长度', '版本'])(
    '已交出的首片索引不能被重传时返回的另一份文件替换（%s）',
    async (change) => {
      let served = false;
      const read = createAppleMediaFetch(
        async (_url, init) => {
          if (new Headers(init?.headers).get('range') === 'bytes=1024-4095')
            return response(1024, '"A"', DATA.subarray(1024));
          if (served)
            return new Response(
              Buffer.alloc(change === '长度' ? 8193 : 8192, change === '前缀' ? 7 : 42).fill(
                7,
                1024,
              ),
              {
                headers: { ETag: change === '版本' ? '"B"' : '"A"' },
              },
            );
          served = true;
          return response(0, '"A"', DATA.subarray(0, 100));
        },
        MEDIA_URL,
        'video',
      );
      const signal = new AbortController().signal;
      await expect(
        read(MEDIA_URL, 0, 4096, signal, { inspect: (prefix) => prefix.length }),
      ).rejects.toMatchObject({
        code: 'invalid-upstream',
      });
      expect(Buffer.from(await read(MEDIA_URL, 1024, 3072, signal))).toEqual(DATA.subarray(1024));
    },
  );

  it('另一读者先收到整文件时，不能复用与已出索引冲突的数据，原读取可继续', async () => {
    let release!: () => void;
    const prefix = new Promise<void>((resolve) => {
      release = resolve;
    });
    const read = createAppleMediaFetch(
      async (_url, init) => {
        const range = new Headers(init?.headers).get('range');
        if (range === 'bytes=0-4095') return response(0, '"A"', DATA.subarray(0, 100));
        if (range === 'bytes=100-4095') return response(100, '"A"', DATA.subarray(100));
        return new Response(Buffer.alloc(8192, 7));
      },
      MEDIA_URL,
      'video',
    );
    const signal = AbortSignal.timeout(4000);
    const first = read(MEDIA_URL, 0, 4096, signal, {
      inspect: (part) => {
        release();
        return part.length;
      },
    });
    await prefix;
    const other = read(MEDIA_URL, 1024, 3072, signal);
    const [file, seek] = await Promise.allSettled([first, other]);
    expect(seek).toMatchObject({ status: 'rejected', reason: { code: 'invalid-upstream' } });
    expect(file).toEqual({ status: 'fulfilled', value: Uint8Array.from(DATA) });
  });

  it.each(['相同', '版本冲突', '前缀冲突'])(
    '整文件先到时，首片要在交出索引前核对已有版本（%s）',
    async (change) => {
      let arrive!: () => void;
      let release!: () => void;
      const started = new Promise<void>((resolve) => {
        arrive = resolve;
      });
      const remaining = new Promise<void>((resolve) => {
        release = resolve;
      });
      const read = createAppleMediaFetch(
        async (_url, init) => {
          if (new Headers(init?.headers).get('range') !== 'bytes=0-4095') {
            const file = Buffer.alloc(8192, 42);
            if (change === '前缀冲突') file[1] = 7;
            return new Response(file, { headers: { ETag: change === '版本冲突' ? '"B"' : '"A"' } });
          }
          return response(
            0,
            '"A"',
            new ReadableStream<Uint8Array>({
              async start(controller) {
                controller.enqueue(DATA.subarray(0, 4));
                await remaining;
                controller.enqueue(DATA.subarray(4));
                controller.close();
              },
            }),
          );
        },
        MEDIA_URL,
        'video',
      );
      const signal = AbortSignal.timeout(4000);
      let published = false;
      const first = read(MEDIA_URL, 0, DATA.length, signal, {
        inspect: (prefix) => {
          if (prefix.length < 100) {
            arrive();
            return 0;
          }
          published = true;
          return 100;
        },
      });
      await started;
      try {
        expect(Buffer.from(await read(MEDIA_URL, 4096, 100, signal))).toEqual(
          DATA.subarray(0, 100),
        );
      } finally {
        release();
      }
      if (change === '相同') {
        expect(Buffer.from(await first)).toEqual(DATA);
        expect(published).toBe(true);
      } else {
        await expect(first).rejects.toMatchObject({ code: 'invalid-upstream' });
        expect(published).toBe(false);
      }
    },
  );

  it('首片返回后仍校验共享整文件的样本表，后续读者能复用正确版本', async () => {
    const original = Buffer.alloc(8192, 42);
    let changed = true;
    const read = createAppleMediaFetch(
      async (_url, init) => {
        const range = new Headers(init?.headers).get('range');
        if (range === 'bytes=0-4095') return response(0, '"A"', original.subarray(0, 4096));
        const file = Buffer.from(original);
        if (changed) file[0] = 7;
        return new Response(file);
      },
      MEDIA_URL,
      'video',
    );
    const signal = new AbortController().signal;
    const first = await read(MEDIA_URL, 0, 4096, signal, { inspect: () => 100 });
    first.fill(0);
    await expect(read(MEDIA_URL, 4096, 2048, signal)).rejects.toMatchObject({
      code: 'invalid-upstream',
    });
    changed = false;
    expect(Buffer.from(await read(MEDIA_URL, 4096, 2048, signal))).toEqual(
      original.subarray(4096, 6144),
    );
  });

  it('首片续传持续没有进展时放弃，不会从头拼另一份内容，其他片仍可读', async () => {
    let served = false;
    const read = createAppleMediaFetch(
      async (_url, init) => {
        const range = new Headers(init?.headers).get('range');
        if (range === 'bytes=0-4095') {
          if (served) return response(0, '"B"', Buffer.alloc(4096, 7));
          served = true;
          return response(0, '"A"', DATA.subarray(0, 100));
        }
        if (range === 'bytes=100-4095') return new Response(null, { status: 503 });
        return response(1024, '"A"', DATA.subarray(1024));
      },
      MEDIA_URL,
      'video',
    );
    const signal = AbortSignal.timeout(3500);
    await expect(
      read(MEDIA_URL, 0, 4096, signal, { inspect: (prefix) => prefix.length }),
    ).rejects.toMatchObject({
      code: 'upstream-unavailable',
    });
    expect(Buffer.from(await read(MEDIA_URL, 1024, 3072, signal))).toEqual(DATA.subarray(1024));
  });
});
