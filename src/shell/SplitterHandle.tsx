import type { ComponentProps } from 'react';
import { Grip } from '../kit/Grip.tsx';
import styles from './SplitterHandle.module.css';

interface SplitterHandleProps extends Pick<
  ComponentProps<'div'>,
  | 'ref'
  | 'className'
  | 'aria-label'
  | 'aria-valuenow'
  | 'aria-valuemin'
  | 'aria-valuemax'
  | 'onPointerDown'
  | 'onDoubleClick'
> {
  readonly dragging: boolean;
  /** 分栏开合时跟着主视图的哪条边走 */
  readonly anchor: 'start' | 'end';
}

/** 外壳分栏手柄共用焦点、拖动反馈与外观，定位由所属栏位决定 */
export function SplitterHandle({ className, dragging, anchor, ...props }: SplitterHandleProps) {
  return (
    <div
      {...props}
      className={`${styles.handle} ${className ?? ''}`}
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      data-dragging={dragging || undefined}
      data-pane-anchor={anchor}
    >
      <Grip className={styles.grip} />
    </div>
  );
}
