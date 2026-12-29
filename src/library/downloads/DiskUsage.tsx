import { useAtomValueRawSync } from 'jotai/react';
import { localeAtom, translateAtom } from '../../i18n/locale.ts';
import { pluralAtom } from '../../i18n/plural.ts';
import { sizeText } from '../../track/download/transfer.ts';
import type { DownloadUsage } from '../../track/download/usage.ts';
import styles from './DiskUsage.module.css';

/** 下载位置所在磁盘的占用条：已下载、媒体库的其他曲目、其他文件与剩余空间。读不出磁盘容量时不画 */
export function DiskUsage({ usage }: { readonly usage: DownloadUsage }) {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const { active: locale } = useAtomValueRawSync(localeAtom);
  const { count, bytes, library, volume } = usage;
  if (!volume) return null;
  const { total, free } = volume;
  // 磁盘容量不跟随下载页的显示单位
  const text = (value: number) => sizeText(locale, 'auto', value);
  const other = Math.max(0, total - free - bytes - library);
  const parts = [
    {
      id: 'downloads',
      value: bytes,
      detail: t(
        plural(count, 'download.usage.downloadsDetailOne', 'download.usage.downloadsDetail'),
        { count, size: text(bytes) },
      ),
    },
    {
      id: 'library',
      value: library,
      detail: t('download.usage.libraryDetail', { size: text(library) }),
    },
    { id: 'other', value: other, detail: `${t('download.usage.other')} ${text(other)}` },
    {
      id: 'free',
      value: free,
      detail: t('download.usage.freeDetail', { size: text(free), total: text(total) }),
    },
  ] as const;
  return (
    <div className={styles.root} role="group" aria-label={t('download.usage')}>
      <div className={styles.bar} aria-hidden>
        {parts.map(({ id, value, detail }) =>
          value > 0 ? (
            <span
              key={id}
              className={styles.part}
              data-part={id}
              data-tip={detail}
              style={{ flexGrow: value }}
            />
          ) : null,
        )}
      </div>
      <ul className={styles.legend}>
        {parts.map(({ id, value, detail }) => (
          <li key={id} data-tip={detail}>
            <span className={styles.swatch} data-part={id} aria-hidden />
            {t(`download.usage.${id}`)} <span className={styles.value}>{text(value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
