import { useAtomValueRawSync } from 'jotai/react';
import { useRef, useState } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { QueueRowHeightContext } from '../../playback/queue/queueRowHeight.ts';
import { QueueStatusMarksContext } from '../../playback/queue/QueueRow.tsx';
import { HistoryFind } from '../../playback/queue/review/HistoryFind.tsx';
import { QueueHistory } from '../../playback/queue/review/QueueHistory.tsx';
import { CARD_VARIABLES } from '../scene/cardVariables.ts';
import { CardColumn } from '../scene/CardColumn.tsx';
import { HeadTools } from '../scene/HeadTools.tsx';
import { LocateKey } from '../scene/LocateKey.tsx';
import styles from './HistoryPage.module.css';

/** 历史行高（CSS 像素），与队列页相同 */
export const HISTORY_ROW_HEIGHT = 56;

interface HistoryPageProps {
  /** 列的上沿与高（CSS 像素），与封面列对齐 */
  readonly top: number;
  readonly height: number;
}

const ignore = () => {};

/**
 * 沉浸视图的播放历史页：内容与右侧卡的是同一份（`QueueHistory`），最近的在最上面，按天分段。
 * 行、粘住的节头与定位键的画法与队列页相同，查找框在节头右侧
 */
export function HistoryPage({ top, height }: HistoryPageProps) {
  const t = useAtomValueRawSync(translateAtom);
  const scroller = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  return (
    <CardColumn
      element="history"
      top={top}
      height={height}
      fade={HISTORY_ROW_HEIGHT}
      scrollerRef={scroller}
      toolbar={
        <LocateKey
          scroller={scroller}
          slack={HISTORY_ROW_HEIGHT}
          label={t('queue.review.locateLatest')}
        />
      }
    >
      <QueueRowHeightContext value={HISTORY_ROW_HEIGHT}>
        <QueueStatusMarksContext value>
          <QueueHistory
            query={query}
            headTools={
              <HeadTools>
                <span className={styles.find}>
                  <HistoryFind query={query} onQuery={setQuery} />
                </span>
              </HeadTools>
            }
            variables={CARD_VARIABLES}
            onBack={ignore}
          />
        </QueueStatusMarksContext>
      </QueueRowHeightContext>
    </CardColumn>
  );
}
