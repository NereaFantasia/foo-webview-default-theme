import { ArrowDown16Regular, ArrowUp16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import type { MessageKey } from '../../i18n/en.ts';
import { translateAtom } from '../../i18n/locale.ts';
import type { Translate } from '../../i18n/translate.ts';
import { platformName } from '../../playback/musicPlatforms.ts';
import { MUSIC_QUALITIES } from '../../server/musicObjects.ts';
import type { DownloadItem } from '../../track/download/records.ts';
import styles from './DownloadsPage.module.css';

export type DownloadSortKey = 'title' | 'platform' | 'quality' | 'size' | 'time';

export interface DownloadSort {
  readonly key: DownloadSortKey;
  readonly descending: boolean;
}

export const DEFAULT_DOWNLOAD_SORT: DownloadSort = { key: 'time', descending: true };

/** 首次点击某一列时的默认排序方向 */
const DESCENDING_FIRST = new Set<DownloadSortKey>(['time', 'size', 'quality']);

export function toggleDownloadSort(current: DownloadSort, key: DownloadSortKey): DownloadSort {
  if (current.key === key) return { key, descending: !current.descending };
  return { key, descending: DESCENDING_FIRST.has(key) };
}

/** 按当前列头顺序排列已完成记录，相等项以完成时间倒序保持稳定 */
export function sortDownloads(
  items: readonly DownloadItem[],
  sort: DownloadSort,
  locale: string,
  t: Translate,
  titleOf: (item: DownloadItem) => string,
): DownloadItem[] {
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' });
  const direction = sort.descending ? -1 : 1;
  const qualityRank = (item: DownloadItem) =>
    item.quality ? MUSIC_QUALITIES.indexOf(item.quality) : -1;
  return [...items].sort((a, b) => {
    let diff = 0;
    switch (sort.key) {
      case 'title':
        diff = collator.compare(titleOf(a), titleOf(b));
        break;
      case 'platform':
        diff = collator.compare(
          platformName(t, a.track.ref.platform),
          platformName(t, b.track.ref.platform),
        );
        break;
      case 'quality':
        diff = qualityRank(a) - qualityRank(b);
        break;
      case 'size':
        diff = (a.bytes ?? -1) - (b.bytes ?? -1);
        break;
      case 'time':
        diff = a.at - b.at;
        break;
    }
    return diff !== 0 ? diff * direction : b.at - a.at;
  });
}

const COLUMNS: readonly {
  readonly key: DownloadSortKey;
  readonly label: MessageKey;
  readonly className: string;
}[] = [
  { key: 'title', label: 'table.title', className: styles.names! },
  { key: 'platform', label: 'download.col.platform', className: styles.platform! },
  { key: 'quality', label: 'online.quality', className: styles.quality! },
  { key: 'size', label: 'download.col.size', className: styles.size! },
  { key: 'time', label: 'download.col.time', className: styles.time! },
];

/** 「已完成」列表的可排序列头，列宽与行对齐并随滚动吸顶 */
export function DownloadHeader({
  sort,
  onSort,
}: {
  readonly sort: DownloadSort;
  onSort(key: DownloadSortKey): void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const Arrow = sort.descending ? ArrowDown16Regular : ArrowUp16Regular;
  return (
    <div className={styles.listHeader}>
      <span className={styles.coverSpace} aria-hidden />
      {COLUMNS.map(({ key, label, className }) => {
        const text = t(label);
        const active = sort.key === key;
        return (
          <button
            key={key}
            type="button"
            className={`${styles.sortable} ${className}`}
            aria-label={text}
            data-download-sort={key}
            data-active={active || undefined}
            onClick={() => onSort(key)}
          >
            {text}
            {active && <Arrow className={styles.arrow} />}
          </button>
        );
      })}
      <span className={styles.keys} aria-hidden />
    </div>
  );
}
