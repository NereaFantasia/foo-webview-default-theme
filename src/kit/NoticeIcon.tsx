import { makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import {
  CheckmarkCircle16Filled,
  DismissCircle16Filled,
  Info16Filled,
  Warning16Filled,
} from '@fluentui/react-icons';

export type NoticeIntent = 'error' | 'warning' | 'info' | 'success';

const ICONS = {
  error: DismissCircle16Filled,
  warning: Warning16Filled,
  info: Info16Filled,
  success: CheckmarkCircle16Filled,
} as const;

/** 各种意图的颜色：图标用它，页内提示条的底与边线也由它调淡 */
export const NOTICE_COLORS = {
  error: tokens.colorStatusDangerForeground1,
  warning: tokens.colorStatusWarningForeground3,
  info: tokens.colorNeutralForeground2,
  success: tokens.colorStatusSuccessForeground1,
} as const satisfies Record<NoticeIntent, string>;

const useStyles = makeStyles({
  icon: { display: 'block', flexShrink: 0 },
  error: { color: NOTICE_COLORS.error },
  warning: { color: NOTICE_COLORS.warning },
  info: { color: NOTICE_COLORS.info },
  success: { color: NOTICE_COLORS.success },
});

/** 通知、页内提示条与队列提示行首的图标 */
export function NoticeIcon({ intent }: { readonly intent: NoticeIntent }) {
  const classes = useStyles();
  const Icon = ICONS[intent];
  return <Icon className={mergeClasses(classes.icon, classes[intent])} />;
}
