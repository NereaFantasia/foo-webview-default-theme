import { Body1, Button, Subtitle2 } from '@fluentui/react-components';
import type { ReactNode } from 'react';
import styles from './EmptyState.module.css';

/**
 * 页面级的空状态：图标、标题、可选的说明与一个主操作，在可用区域里居中。栏内与面板内的空状态写一行文字，
 * 不用它。`data-*` 属性加在外层上
 */
export function EmptyState({
  icon,
  title,
  detail,
  action,
  children,
  ...rest
}: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly detail?: string;
  readonly action?: { readonly label: string; readonly run: () => void };
  readonly children?: ReactNode;
}) {
  return (
    <div {...rest} className={styles.root} role="status">
      <span className={styles.icon} aria-hidden>
        {icon}
      </span>
      <Subtitle2 align="center">{title}</Subtitle2>
      {detail && (
        <Body1 align="center" className={styles.detail}>
          {detail}
        </Body1>
      )}
      {children}
      {action && (
        <Button appearance="primary" onClick={action.run}>
          {action.label}
        </Button>
      )}
    </div>
  );
}
