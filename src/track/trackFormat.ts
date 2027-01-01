import type { Track } from 'foo-webview-sdk';
import type { MusicPlatform, MusicQuality } from '../server/musicObjects.ts';

/**
 * 交给 `titleformat.eval` 的式子：编码方式（fb2k 的 `lossless` / `lossy`）与位深，一次取回、以 `|` 分开
 * 不带路径时求的是正在播放的那一首
 */
export const FORMAT_PATTERN = '%__encoding%|%__bitspersample%';

/** 曲目行里没有、要另外求值才知道的两项。取不到的项为 null */
export interface FormatDetail {
  readonly lossless: boolean | null;
  /** 位深；解码器没报或不是正整数时为 null */
  readonly bits: number | null;
}

/** 格式细节此刻的样子：还在取、取不到，或取到了 */
export type FormatReading = FormatDetail | 'pending' | 'failed';

/** 拆开 `FORMAT_PATTERN` 的求值结果；认不出的项记为 null */
export function parseFormatDetail(result: string): FormatDetail {
  const [encoding = '', bits = ''] = result.split('|');
  const normalized = encoding.trim().toLowerCase();
  const depth = Number(bits.trim());
  return {
    lossless: normalized === 'lossless' ? true : normalized === 'lossy' ? false : null,
    bits: Number.isInteger(depth) && depth > 0 ? depth : null,
  };
}

/** 采样率写成千赫，至多一位小数，去掉尾零：44100 → `44.1`，48000 → `48` */
export function kiloHertz(sampleRate: number): string {
  return String(Math.round(sampleRate / 100) / 10);
}

/** 规格里的采样率。DSD 以兆赫计，按惯例舍去第二位小数：2822400 → `2.8 MHz`，11289600 → `11.2 MHz` */
function rateText(sampleRate: number): string {
  if (!(sampleRate > 0)) return '';
  return sampleRate >= 1_000_000
    ? `${Math.floor(sampleRate / 100_000) / 10} MHz`
    : `${kiloHertz(sampleRate)} kHz`;
}

/** 格式标记：编码名与后面的规格 */
export interface FormatBadge {
  readonly codec: string;
  readonly detail: string;
}

/**
 * 格式标记的取值。编码一律大写；无损写位深与采样率（`16 bit / 44.1 kHz`），有损写比特率（`320 kbps`）。位深或编码方式
 * 取不到时只写采样率；还在取时只写编码，免得换曲后先闪一下采样率再换成比特率。编码也不知道时不出标记
 */
export function formatBadge(
  track: Pick<Track, 'codec' | 'sampleRate' | 'bitrate'>,
  reading: FormatReading,
): FormatBadge | null {
  const codec = track.codec.trim().toUpperCase();
  if (!codec) return null;
  if (reading === 'pending') return { codec, detail: '' };
  const rate = rateText(track.sampleRate);
  if (reading !== 'failed' && reading.lossless === false && track.bitrate > 0) {
    return { codec, detail: `${track.bitrate} kbps` };
  }
  // DSD 的位深恒为 1，不写
  if (reading !== 'failed' && reading.lossless === true && (reading.bits ?? 0) > 1 && rate) {
    return { codec, detail: `${reading.bits} bit / ${rate}` };
  }
  return { codec, detail: rate };
}

/** 高解析度无损：位深大于 16 或采样率高于 48 kHz。有损、编码方式取不到或还在取时为 false */
export function isHiRes(track: Pick<Track, 'sampleRate'>, reading: FormatReading): boolean {
  if (typeof reading === 'string' || reading.lossless !== true) return false;
  return (reading.bits ?? 0) > 16 || track.sampleRate > 48_000;
}

/**
 * 文件或在线流的实际档位：无损按 `isHiRes` 分两档，Apple Music 只以 48 kHz 为界，24 位、48 kHz 以内仍是 Lossless；
 * 有损 320k 或 AAC 240k 以上归入高音质档。还在取或取不到时为 null。本地文件不给 `platform`
 */
export function measuredQuality(
  track: Pick<Track, 'bitrate' | 'sampleRate'> & Partial<Pick<Track, 'codec'>>,
  reading: FormatReading,
  platform?: MusicPlatform,
): MusicQuality | null {
  if (reading === 'pending' || reading === 'failed') return null;
  if (reading.lossless === true) {
    const hiRes = platform === 'am' ? track.sampleRate > 48_000 : isHiRes(track, reading);
    return hiRes ? 'flac24bit' : 'flac';
  }
  if (reading.lossless !== false || !(track.bitrate > 0)) return null;
  const high = track.bitrate >= 320 || (/aac/i.test(track.codec ?? '') && track.bitrate >= 240);
  return high ? '320k' : '128k';
}
