import { ChevronDown16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useId, useRef, type ReactNode } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { useFlowFold } from '../../motion/useFlowFold.ts';
import { PANE_ONLY_ATTR } from './paneFades.ts';
import styles from './SidebarSection.module.css';

export interface SidebarSectionProps {
  readonly label: string;
  readonly expanded: boolean;
  onToggle(): void;
  /**
   * 为假时标题行只是标题、不能开合，节里的项一直画：图标态弹出的列表浮层就是这一节本身，不再收起
   * 缺省为真
   */
  readonly collapsible?: boolean;
  /** 标题行右端的工具键，例如播放列表节的放大镜 */
  readonly tools?: ReactNode;
  readonly className?: string;
  readonly children: ReactNode;
}

/**
 * 侧边栏的一个分节：标题行点了开合，开合由调用方持有并落盘
 *
 * 工具键与开合键是兄弟而不是嵌套：按钮里不能再放按钮，所以开合键铺满整行，工具键叠在它右端、
 * 箭头之前。收起播完后节里的项不渲染。图标态的窗格里没有标题行，侧边栏在展开与图标态之间切换时它淡出淡入
 * （`paneFades.ts`）
 */
export function SidebarSection({
  label,
  expanded,
  onToggle,
  collapsible = true,
  tools,
  className,
  children,
}: SidebarSectionProps) {
  const t = useAtomValueRawSync(translateAtom);
  const bodyId = useId();
  const open = !collapsible || expanded;
  const body = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const present = useFlowFold(open, body, toggle);
  return (
    <div
      className={className ? `${styles.section} ${className}` : styles.section}
      role="group"
      aria-label={label}
    >
      <div className={styles.head} {...{ [PANE_ONLY_ATTR]: true }}>
        {collapsible ? (
          <button
            ref={toggle}
            type="button"
            className={styles.toggle}
            aria-expanded={expanded}
            aria-controls={bodyId}
            aria-label={t('sidebar.toggleSection', { name: label })}
            onClick={onToggle}
          >
            <span className={styles.label}>{label}</span>
            <ChevronDown16Regular className={styles.chevron} />
          </button>
        ) : (
          <div className={styles.title}>
            <span className={styles.label}>{label}</span>
          </div>
        )}
        {tools && (
          <div className={collapsible ? styles.tools : `${styles.tools} ${styles.bare}`}>
            {tools}
          </div>
        )}
      </div>
      {present && (
        <div ref={body} id={bodyId} className={styles.body}>
          {children}
        </div>
      )}
    </div>
  );
}
