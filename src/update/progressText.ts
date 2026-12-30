import { numberFormat } from '../i18n/formats.ts';
import type { Translate } from '../i18n/translate.ts';
import { sizeScale } from '../track/download/transfer.ts';
import type { StepProgress } from './releaseFetch.ts';
import type { UpdateStatus } from './updater.ts';

/** 下载写已收与总大小，其余写百分比 */
export function amountText(locale: string, { done, total }: StepProgress, bytes: boolean): string {
  if (!bytes) return numberFormat(locale, { style: 'percent' }).format(total ? done / total : 0);
  const scale = sizeScale(locale, 'mb', total);
  return `${scale.number(done)} / ${scale.number(total)} ${scale.unit}`;
}

/** 正在下载、安装的主题更新写成一句；其他状态答 null */
export function themeProgressText(
  t: Translate,
  locale: string,
  status: UpdateStatus,
): string | null {
  if (status.phase !== 'downloading' && status.phase !== 'installing') return null;
  const { version, progress } = status;
  const downloading = status.phase === 'downloading';
  // 运行时已装好时没有分块可数，只写在做什么
  if (!progress?.total) {
    if (downloading) return t('update.downloading', { version });
    return status.backend ? t('update.preparingService') : t('update.installing', { version });
  }
  const amount = amountText(locale, progress, downloading);
  if (downloading) return t('update.downloadingAmount', { version, amount });
  return status.backend
    ? t('update.preparingServiceAmount', { amount })
    : t('update.installingAmount', { version, amount });
}
