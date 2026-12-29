import { APPLE_DYNAMICS_KEY } from './analysisCacheProtocol.ts';
import { isRecord, type MusicRef } from './musicObjects.ts';

/** 空间混音与立体声音质分开选。两种空间混音交给播放器的都是双声道音频 */
export const SPATIAL_MIXES = ['binaural', 'downmix'] as const;
export type SpatialMix = (typeof SPATIAL_MIXES)[number];
export const AUDIO_MIXES = ['stereo', ...SPATIAL_MIXES] as const;
export type AudioMix = (typeof AUDIO_MIXES)[number];

export function supportsMix(ref: MusicRef): boolean {
  return ref.platform === 'am' && /^\d{1,20}$/.test(ref.id);
}

/** 来源已经选定的混音。预取、尚未打开、记录已淘汰或旧版来源没有报告时均为 null */
export interface AudioMixReport {
  readonly actualMix: AudioMix | null;
  /** 当前主清单里可选的混音。空数组是确认没有，省略是未知 */
  readonly availableMixes?: readonly SpatialMix[];
  /** 后端按实际混音和媒体样本表区分的整曲读数键 */
  readonly dynamicsKey?: string;
}

export function readAudioMixReport(value: unknown): AudioMixReport | null {
  if (!isRecord(value)) return null;
  if (value.actualMix === null) return { actualMix: null };
  const actualMix = AUDIO_MIXES.find((mix) => mix === value.actualMix);
  if (!actualMix) return null;
  const dynamicsKey = value.dynamicsKey;
  const report = {
    actualMix,
    ...(typeof dynamicsKey === 'string' && APPLE_DYNAMICS_KEY.test(dynamicsKey) && { dynamicsKey }),
  };
  const list = value.availableMixes;
  if (!Array.isArray(list)) return report;
  const availableMixes = SPATIAL_MIXES.filter((mix) => list.includes(mix));
  if (
    availableMixes.length !== list.length ||
    (actualMix !== 'stereo' && !availableMixes.includes(actualMix))
  )
    return report;
  return { ...report, availableMixes };
}
