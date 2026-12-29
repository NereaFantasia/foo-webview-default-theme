import { Button, makeStyles, mergeClasses, ToastTrigger, tokens } from '@fluentui/react-components';
import { Dismiss16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import type { HTMLAttributes, ReactNode, Ref } from 'react';
import { translateAtom } from '../i18n/locale.ts';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { useFloatSurface } from '../theme/MenuSurface.tsx';
import { roleVar } from '../theme/roles.ts';
import { NoticeIcon, type NoticeIntent } from './NoticeIcon.tsx';
import { Tooltip } from './Tooltip.tsx';

const useStyles = makeStyles({
  card: {
    display: 'flex',
    alignItems: 'center',
    columnGap: tokens.spacingHorizontalS,
    boxSizing: 'border-box',
    minHeight: '44px',
    padding: `${tokens.spacingVerticalXS} ${tokens.spacingHorizontalXS} ${tokens.spacingVerticalXS} ${tokens.spacingHorizontalM}`,
    borderRadius: roleVar('radius-overlay'),
    boxShadow: tokens.shadow16,
    color: tokens.colorNeutralForeground1,
    fontSize: tokens.fontSizeBase300,
    lineHeight: tokens.lineHeightBase300,
  },
  text: { flex: '1 1 auto', minWidth: 0, overflowWrap: 'anywhere' },
  action: {
    flexShrink: 0,
    minWidth: 'auto',
    whiteSpace: 'nowrap',
    color: tokens.colorBrandForeground1,
  },
  dismiss: { flexShrink: 0 },
});

export interface NoticeCardProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  readonly ref?: Ref<HTMLDivElement>;
  readonly intent: NoticeIntent;
  readonly children: ReactNode;
  /** 文字那一块的 id，外层用它作名称 */
  readonly textId?: string;
  readonly action?: { readonly label: string; run(): void } | undefined;
  /** 点关闭键时调用。放在 Fluent 的 `Toaster` 里时可以不给，由它收起并还回焦点 */
  readonly onDismiss?: () => void;
}

/** 浮在内容上的一条消息：图标、文字、至多一个动作键与关闭键。右下角的通知与队列页底部的提示共用 */
export function NoticeCard({
  intent,
  children,
  textId,
  action,
  onDismiss,
  className,
  style,
  ...rest
}: NoticeCardProps) {
  const t = useAtomValueRawSync(translateAtom);
  const classes = useStyles();
  const controls = useViewControlStyles();
  const surface = useFloatSurface();
  return (
    <div
      {...rest}
      className={mergeClasses(surface.className, classes.card, className)}
      style={{ ...surface.style, ...style }}
    >
      <NoticeIcon intent={intent} />
      <span id={textId} className={classes.text}>
        {children}
      </span>
      {action && (
        <Button
          appearance="subtle"
          className={mergeClasses(controls.icon, classes.action)}
          onClick={() => action.run()}
        >
          {action.label}
        </Button>
      )}
      <ToastTrigger>
        <Tooltip content={t('common.dismiss')} relationship="label">
          <Button
            appearance="subtle"
            className={mergeClasses(controls.icon, classes.dismiss)}
            icon={<Dismiss16Regular />}
            onClick={onDismiss}
          />
        </Tooltip>
      </ToastTrigger>
    </div>
  );
}
