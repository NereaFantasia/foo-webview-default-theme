import { useAtomValueRawSync, useStore } from 'jotai/react';
import { translateAtom } from '../../i18n/locale.ts';
import { useService } from '../../kit/useService.ts';
import { AUTOPLAY } from '../autoplay.ts';
import { platformName } from '../musicPlatforms.ts';
import { onlineRadioKey } from '../onlineRadio.ts';
import { queueKey } from './queueServices.ts';

/**
 * 「自动播放」开关（`startAutoplay`）的状态。没有平台能取相似歌曲时为 null。`reason` 是此刻不起作用的原因，没有时为
 * null；放电台时由电台续取，开关不可用
 */
export function useAutoplay() {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const { deps } = useService(queueKey);
  const { ready, declared } = useAtomValueRawSync(useService(onlineRadioKey).platforms);
  const source = useAtomValueRawSync(deps.source);
  const order = useAtomValueRawSync(deps.order);
  const enabled = useAtomValueRawSync(AUTOPLAY.atom);
  const platform = declared[0];
  if (!platform) return null;
  const inRadio = source?.kind === 'radio';
  const reason = inRadio
    ? t('queue.autoplayRadio')
    : !enabled
      ? null
      : ready.length === 0
        ? t('home.stationSignIn', { platform: platformName(t, platform) })
        : order !== null && order !== 'default'
          ? t('queue.autoplayOrder')
          : null;
  return { enabled, inRadio, reason, toggle: () => AUTOPLAY.set(store, !enabled) };
}
