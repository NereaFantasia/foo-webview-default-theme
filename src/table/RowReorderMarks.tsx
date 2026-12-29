import { Portal } from '@fluentui/react-components';
import styles from './TrackTable.module.css';
import type { RowReorderDrag } from './useRowReorder.ts';

/** 落点线：画在行带里，纵坐标相对行带；为 null 时不画 */
export function RowReorderLine({ top }: { readonly top: number | null }) {
  if (top === null) return null;
  return <div className={styles['drop-line']} style={{ top }} data-table-drop-line />;
}

/** 跟随指针的提示块：显示按下那一行的标题，拖动多行时另显示行数 */
export function RowReorderGhost({ drag }: { readonly drag: RowReorderDrag | null }) {
  if (!drag) return null;
  return (
    <Portal>
      <div
        className={styles.ghost}
        style={{ left: drag.ghostX, top: drag.ghostY, width: drag.width }}
        data-table-drag-preview
        aria-hidden
      >
        <span className={styles['ghost-title']}>{drag.title}</span>
        {drag.count > 1 && <span className={styles['ghost-count']}>{drag.count}</span>}
      </div>
    </Portal>
  );
}
