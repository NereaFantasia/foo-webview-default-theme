import type { MessageKey } from '../i18n/en.ts';
import type { Translate } from '../i18n/translate.ts';
import type { MusicPlatform, MusicQuality } from '../server/musicObjects.ts';

/** 平台名称对应的文案多语言键 */
export const PLATFORM_LABELS = {
  wy: 'online.platform.wy',
  tx: 'online.platform.tx',
  kw: 'online.platform.kw',
  kg: 'online.platform.kg',
  mg: 'online.platform.mg',
  bl: 'online.platform.bl',
  am: 'online.platform.am',
} as const satisfies Record<MusicPlatform, MessageKey>;

/** 获取用于界面展示的平台名称文案 */
export function platformName(t: Translate, platform: MusicPlatform): string {
  return t(PLATFORM_LABELS[platform]);
}

const LOSSY_KBPS: Readonly<Partial<Record<MusicQuality, number>>> = { '128k': 128, '320k': 320 };
/** 有损档的比特率与通用档位不同的平台：Apple Music 是 256k AAC，B 站是 192k AAC，各只有一档有损 */
const PLATFORM_KBPS: Readonly<Partial<Record<MusicPlatform, number>>> = { am: 256, bl: 192 };

/** 有损档位的比特率，kbps；无损的两档为 null */
export function lossyKbps(platform: MusicPlatform, quality: MusicQuality): number | null {
  const kbps = LOSSY_KBPS[quality];
  return kbps === undefined ? null : (PLATFORM_KBPS[platform] ?? kbps);
}

/** 一档音质的短写法：有损写比特率，无损写「无损」「Hi-Res」 */
export function qualityLabel(t: Translate, platform: MusicPlatform, quality: MusicQuality): string {
  if (quality === 'flac' || quality === 'flac24bit') return t(`online.quality.${quality}`);
  return `${lossyKbps(platform, quality)}k`;
}

const TIERS: Readonly<Partial<Record<MusicQuality, string>>> = {
  '320k': 'HQ',
  flac: 'SQ',
  flac24bit: 'Hi-Res',
};
const APPLE_TIERS: Readonly<Record<MusicQuality, string>> = {
  '128k': 'AAC',
  '320k': 'AAC',
  flac: 'Lossless',
  flac24bit: 'Hi-Res Lossless',
};

/** 音质徽章上写的名称，不翻译；标准档写比特率 */
export function tierName(platform: MusicPlatform, quality: MusicQuality): string {
  if (platform === 'am') return APPLE_TIERS[quality];
  return TIERS[quality] ?? `${lossyKbps(platform, quality)}k`;
}
