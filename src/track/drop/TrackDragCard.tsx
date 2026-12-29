import { Portal } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { draggedBatchAtom } from './drops.ts';
import styles from './TrackDragCard.module.css';

/** 小卡上封面的边长，CSS 像素 */
export const DRAG_COVER_SIZE = 36;
export const DRAG_CARD_ATTR = 'data-track-drag-card';

/** 拖着曲目时跟着指针的小卡：浏览器在拖动开始时截下它，自身停在视口之外。封面由 `beginTrackDrag` 画上 */
export function TrackDragCard() {
  const batch = useAtomValueRawSync(draggedBatchAtom);
  if (!batch) return null;
  return (
    <Portal>
      <div className={styles.card} {...{ [DRAG_CARD_ATTR]: true }} aria-hidden>
        <canvas className={styles.cover} />
        <span className={styles.title}>{batch.title}</span>
        {batch.count !== null && batch.count > 1 && (
          <span className={styles.count}>{batch.count}</span>
        )}
      </div>
    </Portal>
  );
}
