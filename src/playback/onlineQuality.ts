import { fb } from 'foo-webview-sdk/bridge';
import {
  defineConfigPref,
  oneOf,
  registerConfigPersistence,
  startConfigPrefs,
  type ConfigPersistence,
  type ConfigPrefFace,
} from '../host/configPref.ts';
import type { ConfigWriter } from '../host/configWrite.ts';
import { serviceKey } from '../kit/serviceKey.ts';
import type { Store } from '../kit/store.ts';
import { MUSIC_QUALITIES, type MusicQuality } from '../server/musicObjects.ts';
import { AUDIO_MIXES, type AudioMix } from '../server/musicMix.ts';

/** 在线曲目加入队列或起播时请求的档位。只影响之后加入的曲目，已在队列里的保持加入时的档位 */
export const ONLINE_QUALITY = defineConfigPref<MusicQuality>(
  'defaultTheme.music.quality',
  '320k',
  oneOf(MUSIC_QUALITIES),
);

/** 只对新加入的 Apple Music 歌曲生效，切换本曲的混音不修改默认值 */
export const APPLE_MIX = defineConfigPref<AudioMix>(
  'defaultTheme.music.appleMix',
  'stereo',
  oneOf(AUDIO_MIXES),
);

/** 只决定新加入的 Apple Music 歌曲是否携带增益信息。实际处理方式由 foobar2000 决定 */
export const APPLE_LOUDNESS = defineConfigPref<boolean>(
  'defaultTheme.music.appleLoudness',
  false,
  (raw) => (typeof raw === 'boolean' ? raw : undefined),
);

export interface OnlineQualityService {
  /** 保存状态与重试，设置页的保存反馈读它 */
  readonly persistence: Pick<ConfigPersistence, 'state' | 'retry'>;
  /** 立即生效，持久化成功答 true；保存失败时当前值照用 */
  set(quality: MusicQuality): Promise<boolean>;
  setMix(mix: AudioMix): Promise<boolean>;
  setLoudness(enabled: boolean): Promise<boolean>;
  dispose(): void;
}

export function startOnlineQuality(
  store: Store,
  writer: Pick<ConfigWriter, 'set'>,
  host: ConfigPrefFace = fb,
): OnlineQualityService {
  const prefs = startConfigPrefs(store, [ONLINE_QUALITY, APPLE_MIX, APPLE_LOUDNESS], host, writer);
  const unregister = registerConfigPersistence(store, prefs);
  return {
    persistence: prefs,
    set: (quality) => prefs.set(ONLINE_QUALITY, quality),
    setMix: (mix) => prefs.set(APPLE_MIX, mix),
    setLoudness: (enabled) => prefs.set(APPLE_LOUDNESS, enabled),
    dispose() {
      unregister();
      prefs.dispose();
    },
  };
}

export const onlineQualityKey = serviceKey<OnlineQualityService>('onlineQuality');
