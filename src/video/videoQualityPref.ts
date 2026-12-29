import type { Atom } from 'jotai/vanilla';
import { choiceCodec, defineLocalPref } from '../kit/localPref.ts';
import type { MusicPlatform } from '../server/musicObjects.ts';

/** 在线视频的默认画质，按画面高度记；`auto` 由来源挑，取账号能放的最高一档 */
export const VIDEO_QUALITIES = ['auto', '1080', '720', '480'] as const;
export type VideoQualityChoice = (typeof VIDEO_QUALITIES)[number];

export const VIDEO_QUALITY_KEY = 'default-theme.video.quality.v1';

const pref = defineLocalPref<VideoQualityChoice>({
  key: VIDEO_QUALITY_KEY,
  fallback: 'auto',
  ...choiceCodec(VIDEO_QUALITIES),
});

export const videoQualityAtom: Atom<VideoQualityChoice> = pref.atom;
export const loadVideoQuality = pref.load;
export const chooseVideoQuality = pref.set;

/** 哔哩哔哩的档位编号不是画面高度 */
const BILIBILI_TIERS = { 1080: 80, 720: 64, 480: 32 } as const;

/**
 * 默认画质在这个平台上的档位编号，自动或平台不分档时为 undefined。视频没有这一档时由来源另挑：
 * Apple Music 取低一档的，哔哩哔哩取能放的最高一档
 */
export function preferredTier(
  choice: VideoQualityChoice,
  platform: MusicPlatform,
): number | undefined {
  if (choice === 'auto') return undefined;
  if (platform === 'am') return Number(choice);
  return platform === 'bl' ? BILIBILI_TIERS[choice] : undefined;
}
