import type { ReactNode } from 'react';
import styles from './HeadTools.module.css';

/** 列表节头右侧的几件（队列页的键、播放历史的查找框）。与歌词工具条同在列顶，随控制层一起淡出 */
export function HeadTools({ children }: { readonly children: ReactNode }) {
  return <span className={styles.tools}>{children}</span>;
}
