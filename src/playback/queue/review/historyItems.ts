import type { MusicTrack } from '../../../server/musicObjects.ts';
import { trackDisplayTitle } from '../../../track/trackDisplayTitle.ts';
import { withOnlineTrack } from '../../onlineTracks.ts';
import type { ReviewTrack } from './queueReviewModel.ts';

/** 历史页里的一格：一天的标题（`at` 是那天零点），或一首曲目与它在全部曲目里的序号 */
export type HistoryItem =
  | { readonly kind: 'day'; readonly at: number }
  | { readonly kind: 'track'; readonly row: ReviewTrack; readonly index: number };

const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0);

/**
 * 按界面上写的曲名、艺人与专辑查找，不分大小写与全角半角。空格隔开的几个词都要出现，不限在同一栏；没有词时原样交回
 */
export function searchHistory(
  rows: readonly ReviewTrack[],
  query: string,
  online: ReadonlyMap<string, MusicTrack | null>,
  locale: string,
): readonly ReviewTrack[] {
  const fold = (text: string) => text.normalize('NFKC').toLocaleLowerCase(locale);
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return rows;
  return rows.filter(({ track }) => {
    const shown = withOnlineTrack(track, online);
    const text = fold([trackDisplayTitle(shown), shown.artist, shown.album].join('\n'));
    return words.every((word) => text.includes(word));
  });
}

/** 从新到旧的历史按天分段，每段前面加一格标题 */
export function historyItems(rows: readonly ReviewTrack[]): HistoryItem[] {
  const items: HistoryItem[] = [];
  let day: number | null = null;
  rows.forEach((row, index) => {
    const next = midnight(row.at);
    if (next !== day) items.push({ kind: 'day', at: next });
    day = next;
    items.push({ kind: 'track', row, index });
  });
  return items;
}

/** 一天的标题：今天、昨天，更早写日期，不是今年的带年份 */
export function historyDayLabel(at: number, now: number, locale: string): string {
  const days = Math.round((midnight(now) - midnight(at)) / 86_400_000);
  if (days <= 1)
    return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(
      -Math.max(0, days),
      'day',
    );
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return new Intl.DateTimeFormat(locale, {
    ...(sameYear ? {} : { year: 'numeric' }),
    month: 'long',
    day: 'numeric',
  }).format(at);
}
