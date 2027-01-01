import type { Track } from 'foo-webview-sdk';
import { fb } from 'foo-webview-sdk/bridge';
import { settle } from '../../host/hostCall.ts';
import { serviceKey } from '../../kit/serviceKey.ts';
import type { AnalysisCacheClient } from '../../server/analysisCache.ts';
import { SPECTROGRAM_ENTRY_LIMIT } from '../../server/analysisCacheProtocol.ts';
import { SPECTROGRAM_COLUMNS as COLUMNS, type Spectrogram } from './spectrogram.ts';
import { infoFilePath } from './trackInfoModel.ts';

// 频谱算法或强度编码改变时递增。配色与显示范围不影响强度
const VERSION = 1;
const HEADER = 16;
const MAX_BYTES = HEADER + COLUMNS * 2048;

interface StampHost {
  file: Pick<typeof fb.file, 'getInfo'>;
}

interface Entry {
  readonly key: string;
  read(): Promise<Spectrogram | null>;
  save(data: Spectrogram): Promise<void>;
}

export interface SpectrogramCache extends Pick<AnalysisCacheClient, 'usage' | 'clear'> {
  readonly recent: Map<string, Spectrogram>;
  open(track: Track, signal: AbortSignal): Promise<Entry | null>;
}

export const spectrogramCacheKey = serviceKey<SpectrogramCache>('spectrogramCache');

async function identity(track: Track, host: StampHost): Promise<string | null> {
  const path = infoFilePath(track);
  // 外置索引不随它引用的音频一起更新，单凭索引的时间和大小无法判定音频是否变过
  if (!path || /\.cue$/i.test(path) || !(track.duration > 0)) return null;
  const file = await settle(() => host.file.getInfo(path));
  if (!file?.success || !file.exists || file.isDirectory || !file.size || !file.modified)
    return null;
  const values = [
    VERSION,
    track.handle,
    file.size,
    file.modified,
    track.duration,
    track.sampleRate,
  ];
  const bytes = new TextEncoder().encode(JSON.stringify(values));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function validSize(columns: number, rows: number, nyquist: number) {
  return (
    columns === COLUMNS &&
    (rows === 512 || rows === 1024 || rows === 2048) &&
    Number.isFinite(nyquist) &&
    nyquist > 0
  );
}

/** 图头保存列数、行数和最高频率。强度按列存储，时长来自已核对的曲目 */
async function pack(data: Spectrogram): Promise<string> {
  const { columns, rows, nyquist, levels } = data;
  const bytes = new Uint8Array(HEADER + levels.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, columns, true);
  view.setUint32(4, rows, true);
  view.setFloat64(8, nyquist, true);
  bytes.set(levels, HEADER);
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
  const result = await new Response(stream).blob();
  if (typeof FileReader !== 'undefined') {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const url = String(reader.result);
        resolve(url.slice(url.indexOf(',') + 1));
      };
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(result);
    });
  }
  const compressed = new Uint8Array(await result.arrayBuffer());
  let text = '';
  for (let i = 0; i < compressed.length; i += 0x8000)
    text += String.fromCharCode(...compressed.subarray(i, i + 0x8000));
  return btoa(text);
}

async function unpack(
  data: string,
  duration: number,
  signal: AbortSignal,
): Promise<Spectrogram | null> {
  if (data.length > SPECTROGRAM_ENTRY_LIMIT) return null;
  const raw = atob(data);
  const compressed = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) compressed[i] = raw.charCodeAt(i);
  const reader = new Blob([compressed])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'))
    .getReader();
  // 数据库内容可能损坏。读完图头才分配强度表，并限制解压总量
  const header = new Uint8Array(HEADER);
  const view = new DataView(header.buffer);
  let levels: Uint8ClampedArray | undefined;
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (signal.aborted) return null;
      if (done) break;
      if (size + value.length > MAX_BYTES) return null;
      const head = Math.min(value.length, Math.max(0, HEADER - size));
      if (head) header.set(value.subarray(0, head), size);
      size += head;
      if (!levels && size === HEADER) {
        const columns = view.getUint32(0, true);
        const rows = view.getUint32(4, true);
        if (!validSize(columns, rows, view.getFloat64(8, true))) return null;
        levels = new Uint8ClampedArray(columns * rows);
      }
      if (levels && value.length > head) {
        if (size + value.length - head > HEADER + levels.length) return null;
        levels.set(value.subarray(head), size - HEADER);
        size += value.length - head;
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  if (!levels || size !== HEADER + levels.length) return null;
  return {
    columns: COLUMNS,
    rows: view.getUint32(4, true),
    levels,
    nyquist: view.getFloat64(8, true),
    duration,
    filled: COLUMNS,
    complete: true,
  };
}

export function startSpectrogramCache(
  client: AnalysisCacheClient,
  host: StampHost = fb,
): SpectrogramCache {
  let recent = new Map<string, Spectrogram>();
  const pending = new Set<Promise<void>>();
  let clearing: Promise<void> | undefined;
  return {
    get recent() {
      return recent;
    },
    async open(track, signal) {
      const generation = recent;
      const key = await identity(track, host).catch(() => null);
      if (!key || signal.aborted || generation !== recent) return null;
      let writable = false;
      return {
        key,
        async read() {
          if (clearing || signal.aborted || generation !== recent) return null;
          try {
            const value = await client.get(key, signal);
            if (signal.aborted || generation !== recent) return null;
            writable = true;
            const data = value ? await unpack(value, track.duration, signal) : null;
            return signal.aborted || generation !== recent ? null : data;
          } catch {
            return null;
          }
        },
        async save(data) {
          if (
            !writable ||
            generation !== recent ||
            !data.complete ||
            data.duration !== track.duration ||
            data.filled !== data.columns ||
            !validSize(data.columns, data.rows, data.nyquist) ||
            data.levels.length !== data.columns * data.rows
          )
            return;
          const text = await pack(data);
          if (text.length > SPECTROGRAM_ENTRY_LIMIT || generation !== recent || clearing) return;
          // 解码期间可能改过标签或替换了文件，核对后再写入
          if ((await identity(track, host)) !== key || generation !== recent || clearing) return;
          const write = client.put(key, text);
          pending.add(write);
          try {
            await write;
          } finally {
            pending.delete(write);
          }
        },
      };
    },
    usage: () => client.usage(),
    async clear() {
      if (clearing) return clearing;
      // 旧请求即使晚到也只能接触原来的内存表。已发出的写入结束后再清盘
      recent = new Map();
      clearing = Promise.allSettled([...pending]).then(() => client.clear());
      try {
        await clearing;
      } finally {
        clearing = undefined;
      }
    },
  };
}
