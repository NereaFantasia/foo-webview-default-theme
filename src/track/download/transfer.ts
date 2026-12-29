// 下载的大小与速率：速率按已收字节数的采样计算，两者按所选单位写成文字

import { numberFormat } from '../../i18n/formats.ts';

export const DOWNLOAD_UNITS = ['auto', 'kb', 'mb', 'mbit'] as const;
export type DownloadUnit = (typeof DOWNLOAD_UNITS)[number];

/** `bytes` 是该单位的 1 合多少字节。Mb 按网络带宽的习惯用十进制 */
export const UNIT_SCALES = {
  kb: { size: 'KB', speed: 'KB/s', bytes: 1024, digits: 0 },
  mb: { size: 'MB', speed: 'MB/s', bytes: 1024 ** 2, digits: 1 },
  gb: { size: 'GB', bytes: 1024 ** 3, digits: 1 },
  mbit: { size: 'Mb', speed: 'Mbps', bytes: 1e6 / 8, digits: 1 },
} as const;

/** 速率取最近这么久的平均，毫秒 */
const WINDOW_MS = 5000;

/** 返回的函数记下当前已收字节数，答最近一段时间的平均速率（字节每秒）；采样不足时为 null */
export function speedMeter(): (received: number) => number | null {
  const samples: (readonly [at: number, received: number])[] = [];
  return (received) => {
    const at = Date.now();
    samples.push([at, received]);
    while (at - samples[0]![0] > WINDOW_MS) samples.shift();
    const [since, base] = samples[0]!;
    return at > since ? ((received - base) * 1000) / (at - since) : null;
  };
}

function written(locale: string, value: number, digits: number): string {
  const options = { minimumFractionDigits: digits, maximumFractionDigits: digits };
  return numberFormat(locale, options).format(value);
}

/**
 * 写几个大小时共用的单位与数字写法。`auto` 按 `largest` 字节选单位，不到 1 GB 用 MB
 */
export function sizeScale(locale: string, unit: DownloadUnit, largest: number) {
  const auto = largest < UNIT_SCALES.gb.bytes ? 'mb' : 'gb';
  const { size, bytes, digits } = UNIT_SCALES[unit === 'auto' ? auto : unit];
  return { unit: size, number: (value: number) => written(locale, value / bytes, digits) };
}

export function sizeText(locale: string, unit: DownloadUnit, bytes: number): string {
  const scale = sizeScale(locale, unit, bytes);
  return `${scale.number(bytes)} ${scale.unit}`;
}

/** `auto` 时不到 1 MB/s 用 KB/s */
export function speedText(locale: string, unit: DownloadUnit, bytesPerSecond: number): string {
  const auto = bytesPerSecond < UNIT_SCALES.mb.bytes ? 'kb' : 'mb';
  const { speed, bytes, digits } = UNIT_SCALES[unit === 'auto' ? auto : unit];
  return `${written(locale, bytesPerSecond / bytes, digits)} ${speed}`;
}
