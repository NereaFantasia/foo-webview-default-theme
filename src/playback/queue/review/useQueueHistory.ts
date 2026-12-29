import { useAtomValueRawSync } from 'jotai/react';
import { useMemo } from 'react';
import { localeAtom } from '../../../i18n/locale.ts';
import { onlineTracksAtom } from '../../onlineTracks.ts';
import { searchHistory } from './historyItems.ts';
import { queueHistoryAtom } from './queueReview.ts';
import type { ReviewTrack } from './queueReviewModel.ts';

/** 播放历史里与 `query` 匹配的各行，从新到旧；没有要查找的词时是全部 */
export function useQueueHistory(query: string): readonly ReviewTrack[] {
  const rows = useAtomValueRawSync(queueHistoryAtom);
  const online = useAtomValueRawSync(onlineTracksAtom);
  const locale = useAtomValueRawSync(localeAtom).active;
  return useMemo(() => searchHistory(rows, query, online, locale), [rows, query, online, locale]);
}
