import type { ReactNode } from 'react';
import styles from './SlantTag.module.css';

export interface SlantTagProps {
  /** `small` 高 16，配 14 号字的行；`medium` 高 18，配 16 号字的标题 */
  readonly size: 'small' | 'medium';
  /** 底与文字取强调色，缺省是中性色 */
  readonly accent?: boolean;
  /** 悬停时的说明；字面已说清时不给 */
  readonly title?: string | undefined;
  readonly children: ReactNode;
}

/** 名称后面的文字徽章：左边斜切的浅底块，与 `FormatBadge` 的 Hi-Res 块同形，不描边；相邻的几枚沿斜边拼成一条 */
export function SlantTag({ size, accent = false, title, children }: SlantTagProps) {
  return (
    <span
      className={styles.tag}
      data-size={size}
      data-accent={accent || undefined}
      data-tip={title}
    >
      {children}
    </span>
  );
}
