import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../i18n/locale.ts';
import { useService } from '../kit/useService.ts';
import { platformName } from '../playback/musicPlatforms.ts';
import { onlineRadioKey } from '../playback/onlineRadio.ts';
import { PREFERRED_PLATFORM } from '../playback/preferredPlatform.ts';
import { stationOrder, type StationSeed } from '../playback/radioSeed.ts';
import type { TrackStation } from './trackMenuEntries.ts';

/**
 * 「创建电台」与「恢复原队列」两个命令。没有平台能开种子电台或 `seed` 为 null 时两项都不出；能开的平台都没登录时
 * 「创建电台」置灰，写明登录哪家
 */
export function useCreateStation(seed: StationSeed | null): TrackStation | null {
  const t = useAtomValueRawSync(translateAtom);
  const radio = useService(onlineRadioKey);
  const { ready, declared } = useAtomValueRawSync(radio.platforms);
  const canReturn = useAtomValueRawSync(radio.canReturn);
  const preferred = useAtomValueRawSync(PREFERRED_PLATFORM.atom);
  const platform = seed && stationOrder(declared, seed, preferred)[0];
  if (!platform) return null;
  return {
    run: () => radio.createStation(seed),
    reason: ready.length ? null : t('home.stationSignIn', { platform: platformName(t, platform) }),
    restore: canReturn ? () => void radio.returnBack() : null,
  };
}
