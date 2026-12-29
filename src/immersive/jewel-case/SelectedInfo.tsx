import { useAtomValueRawSync } from 'jotai/react';
import { useState } from 'react';
import { caseSelectedAtom, type CaseEntry } from './JewelCase.tsx';
import styles from './SelectedInfo.module.css';

export interface SelectedInfoProps {
  readonly entries: readonly CaseEntry[];
  /** 显示在舞台的左上角或右上角，位于控制层按键行的下方。省略时由外层布局决定位置 */
  readonly corner?: 'left' | 'right';
  /** 是否隐藏。选中的盒子处于查看状态时应为 true */
  readonly hidden?: boolean;
}

type Shown = CaseEntry['info'];

/**
 * 选中项不是正在播放的条目时，显示其标题与副信息。
 * 更换选中项时直接替换文字，不使用过渡，以适应快速滚动。淡出期间保留最后一次的文字。
 * 此组件对读屏软件隐藏，相关信息由舞台的列表提供
 */
export function SelectedInfo({ entries, corner, hidden = false }: SelectedInfoProps) {
  const index = useAtomValueRawSync(caseSelectedAtom);
  const entry = entries[index];
  const now: Shown | null = entry && !entry.current ? entry.info : null;
  const [kept, setKept] = useState<Shown | null>(null);
  if (now && (now.title !== kept?.title || now.detail !== kept.detail)) setKept(now);
  const text = now ?? kept;
  return (
    <div
      className={styles.info}
      data-corner={corner}
      data-shown={(now !== null && !hidden) || undefined}
      data-scene-element="selected-info"
      aria-hidden
    >
      <div className={styles.title}>{text?.title}</div>
      <div className={styles.detail}>{text?.detail}</div>
    </div>
  );
}
