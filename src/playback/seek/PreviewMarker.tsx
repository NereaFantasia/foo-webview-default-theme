import { useState } from 'react';
import styles from './PreviewMarker.module.css';

/** 预览位置的竖线。预览结束时在原位淡出，指针移动过程中位置变化不播放过渡 */
export function PreviewMarker({ fraction }: { readonly fraction: number | null }) {
  const [shown, setShown] = useState(0);
  if (fraction !== null && fraction !== shown) setShown(fraction);
  return (
    <span
      className={styles.marker}
      data-seek-preview
      data-visible={fraction !== null || undefined}
      style={{ left: `${shown * 100}%` }}
      aria-hidden
    />
  );
}
