import {
  Button,
  makeStyles,
  mergeClasses,
  MessageBar,
  MessageBarActions,
  MessageBarBody,
  shorthands,
  tokens,
} from '@fluentui/react-components';
import { Dismiss16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import type { ReactNode } from 'react';
import { translateAtom } from '../i18n/locale.ts';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { NOTICE_COLORS, NoticeIcon } from './NoticeIcon.tsx';
import { Tooltip } from './Tooltip.tsx';

const wash = (color: string) => ({
  backgroundColor: `color-mix(in srgb, ${color} 10%, transparent)`,
  ...shorthands.borderColor(`color-mix(in srgb, ${color} 22%, transparent)`),
});

// 提示条贴在页面上，不浮在内容上方：底只取一层淡色，露出所在的面，不加模糊
const useStyles = makeStyles({
  bar: { width: 'fit-content', minHeight: '40px', whiteSpace: 'normal' },
  text: { paddingBlock: tokens.spacingVerticalXS },
  error: wash(NOTICE_COLORS.error),
  warning: wash(NOTICE_COLORS.warning),
  info: wash(NOTICE_COLORS.info),
  key: { minWidth: 'auto', whiteSpace: 'nowrap' },
});

interface NoticeAction {
  readonly label: string;
  readonly run: () => void;
  readonly disabled?: boolean;
}

/**
 * 页内提示条，宽度跟着文字走，最宽到整行，放不下时文字折行。几秒后自己收起的提示用 `briefNoticeAtom`。本页的数据读取失败用 `error` 并带重试；命令没办成、内容不全或过期用 `warning`；
 * 不是失败的持续状态用 `info`。链接写在正文里，`action` 是操作位上的按钮，`secondary` 排在它后面，给了 `onDismiss` 才出关闭键。
 * `className` 与 `data-*` 属性加在 `MessageBar` 上
 */
export function PageNotice({
  intent,
  children,
  action,
  secondary,
  onDismiss,
  className,
  ...rest
}: {
  readonly intent: 'error' | 'warning' | 'info';
  readonly children: ReactNode;
  readonly action?: NoticeAction;
  readonly secondary?: NoticeAction;
  readonly onDismiss?: () => void;
  readonly className?: string;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const viewControls = useViewControlStyles();
  const classes = useStyles();
  const actions = [action, secondary].filter((item) => item !== undefined);
  return (
    <MessageBar
      {...rest}
      className={mergeClasses(classes.bar, classes[intent], className)}
      intent={intent}
      // 缺省布局按窄时量到的整行宽度决定要不要换回一行，宽度跟着文字走时换不回来；改由文字自己折行
      layout="singleline"
      icon={<NoticeIcon intent={intent} />}
    >
      <MessageBarBody className={classes.text}>{children}</MessageBarBody>
      {(actions.length > 0 || onDismiss) && (
        <MessageBarActions
          containerAction={
            onDismiss && (
              <Tooltip content={t('common.dismiss')} relationship="label">
                <Button
                  appearance="subtle"
                  className={viewControls.icon}
                  icon={<Dismiss16Regular />}
                  onClick={onDismiss}
                />
              </Tooltip>
            )
          }
        >
          {actions.map(({ label, run, disabled }) => (
            <Button
              key={label}
              appearance="subtle"
              className={mergeClasses(viewControls.icon, classes.key)}
              disabled={disabled}
              onClick={run}
            >
              {label}
            </Button>
          ))}
        </MessageBarActions>
      )}
    </MessageBar>
  );
}
