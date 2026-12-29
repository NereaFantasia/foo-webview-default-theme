import type { IncomingMessage, ServerResponse } from 'node:http';
import { SILENT_SECONDS } from '../../src/server/onlineAddress.ts';
import { rangeOf } from './byteRange.ts';

/** 打开失败后的这段时间里，同一首直接答静音，毫秒。fb2k 打开一首要发四五次请求，不必每次都向上游重试 */
const KEPT_MS = 5000;
const HEADER_BYTES = 44;
const SAMPLE_RATE = 44_100;
/** 16 位立体声一帧的字节数 */
const FRAME_BYTES = 4;

function silentWav(): Buffer {
  const size = Math.round(SAMPLE_RATE * SILENT_SECONDS) * FRAME_BYTES;
  const wav = Buffer.alloc(HEADER_BYTES + size);
  wav.write('RIFF', 0, 'latin1');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8, 'latin1');
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(SAMPLE_RATE, 24);
  wav.writeUInt32LE(SAMPLE_RATE * FRAME_BYTES, 28);
  wav.writeUInt16LE(FRAME_BYTES, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36, 'latin1');
  wav.writeUInt32LE(size, 40);
  return wav;
}

/** 代替打不开的曲目答一小段静音，原因见 `SILENT_SECONDS` */
export function createSilence() {
  const wav = silentWav();
  /** 曲目与停止答静音的时刻 */
  const kept = new Map<string, number>();

  function send(request: IncomingMessage, response: ServerResponse): void {
    const range = rangeOf(request.headers.range, wav.length);
    if (range === 416) {
      response.writeHead(416, {
        'Content-Range': `bytes */${wav.length}`,
        'Cache-Control': 'no-store',
      });
      response.end();
      return;
    }
    const { start, end } = range ?? { start: 0, end: wav.length - 1 };
    response.writeHead(range ? 206 : 200, {
      'Content-Type': 'audio/wav',
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      'Content-Length': end - start + 1,
      ...(range ? { 'Content-Range': `bytes ${start}-${end}/${wav.length}` } : {}),
    });
    response.end(wav.subarray(start, end + 1));
  }

  return {
    /** 这一首打开失败。从中间续读的请求接的是真正的音频，不能换成静音，答 502 */
    start(key: string, request: IncomingMessage, response: ServerResponse): void {
      const range = rangeOf(request.headers.range, wav.length);
      if (range === 416 || (range && range.start > 0)) {
        response.writeHead(502, { 'Cache-Control': 'no-store' });
        response.end();
        return;
      }
      const now = Date.now();
      for (const [old, until] of kept) if (until <= now) kept.delete(old);
      kept.set(key, now + KEPT_MS);
      send(request, response);
    },
    /** 刚打开失败过的曲目接着答静音，返回 true；其余返回 false，由调用方照常打开 */
    repeat(key: string, request: IncomingMessage, response: ServerResponse): boolean {
      if ((kept.get(key) ?? 0) <= Date.now()) return false;
      send(request, response);
      return true;
    },
    /** 已确认能打开，下一次请求不再答静音 */
    forget(key: string): void {
      kept.delete(key);
    },
  };
}
