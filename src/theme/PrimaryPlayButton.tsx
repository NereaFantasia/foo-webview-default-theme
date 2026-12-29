import {
  Button,
  makeStyles,
  mergeClasses,
  shorthands,
  tokens,
  type ButtonProps,
} from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { useContext, useMemo, useState, type MouseEvent } from 'react';
import { KeySpinner } from '../kit/KeySpinner.tsx';
import { SPIN_AFTER_MS } from '../kit/spinDelay.ts';
import { durationVar } from '../motion/timing.ts';
import { AccentContext } from './accentContext.ts';
import { globalAccentToneAtom } from './accentState.ts';
import { colorSchemeAtom } from './colorScheme.ts';
import { ENABLED_CONTROL } from './controlStyles.ts';
import { ELEVATION_RING, TOP_HIGHLIGHT } from './keyTray.ts';
import { playButtonColors } from './playButtonColors.ts';
import { playButtonStyleAtom } from './playButtonStyle.ts';

const white = (percent: number) =>
  `color-mix(in srgb, ${tokens.colorNeutralForegroundStaticInverted} ${percent}%, transparent)`;
/** 下沿的描边：自己的底色压暗一档，浅色底上不出灰线。`base` 是当前状态的底色 */
const shade = (base: string) => `color-mix(in oklab, ${base}, var(--play-button-shade) 20%)`;

const useStyles = makeStyles({
  colored: {
    '@media (forced-colors: none)': {
      backgroundColor: 'var(--play-button-bg)',
      color: 'var(--play-button-fg)',
      '& .fui-Button__icon': { color: 'var(--play-button-icon)' },
      ':hover': {
        backgroundColor: 'var(--play-button-hover-bg)',
        color: 'var(--play-button-hover-fg)',
        '& .fui-Button__icon': { color: 'var(--play-button-hover-icon)' },
      },
      ':active,:hover:active,:active:focus-visible': {
        backgroundColor: 'var(--play-button-pressed-bg)',
        color: 'var(--play-button-pressed-fg)',
        '& .fui-Button__icon': { color: 'var(--play-button-pressed-icon)' },
      },
    },
  },
  /**
   * 描边与上沿的高光压在底色上，按下时撤掉。不留 Fluent 的边框（原因见 `ELEVATION_RING`），键盘焦点改用 2px 的内描边。
   * 投影取祖先挂的 `--key-lift`，没有挂的页头不投影：同排的键是平的
   */
  raised: {
    position: 'relative',
    // 去掉的边框原来占 2px 高，这里补回缺省的 32
    minHeight: '32px',
    transitionProperty: 'background-color, color, scale',
    transitionDuration: durationVar('faster'),
    transitionTimingFunction: tokens.curveLinear,
    '@media (forced-colors: none)': {
      ...shorthands.borderWidth('0'),
      [ENABLED_CONTROL]: {
        '--ring-top': white(8),
        '--ring': white(8),
        '--ring-bottom': shade('var(--play-button-bg)'),
        '--key-highlight': white(60),
        boxShadow: `var(--key-lift, 0 0 transparent), ${ELEVATION_RING}`,
        '::before': TOP_HIGHLIGHT,
        ':hover': { '--ring-bottom': shade('var(--play-button-hover-bg)') },
        '&[data-fui-focus-visible]': {
          boxShadow: `inset 0 0 0 ${tokens.strokeWidthThick} ${tokens.colorStrokeFocus2}`,
        },
        ':active,:hover:active,:active:focus-visible': {
          '--key-highlight': 'transparent',
          boxShadow: 'none',
        },
      },
    },
  },
});

/** 逐个成员去掉 `onClick`，保留按钮与链接两种形态各自的属性 */
type WithoutClick<T> = T extends unknown ? Omit<T, 'onClick'> : never;

export type PrimaryPlayButtonProps = WithoutClick<ButtonProps> & {
  /** 带描边与高光：页头与详情页带文字的播放键用，封面图块与迷你播放器的圆形播放键不用 */
  readonly raised?: boolean;
  /** 答 Promise 时，图标在它完成之前换成转圈，期间不再响应单击 */
  readonly onClick?: (event: MouseEvent<HTMLElement>) => unknown;
};

export function PrimaryPlayButton({
  raised,
  className,
  style,
  icon,
  onClick,
  ...props
}: PrimaryPlayButtonProps) {
  const local = useContext(AccentContext);
  const global = useAtomValueRawSync(globalAccentToneAtom);
  const scheme = useAtomValueRawSync(colorSchemeAtom);
  const mode = useAtomValueRawSync(playButtonStyleAtom);
  const classes = useStyles();
  const [opening, setOpening] = useState(false);
  const press = (event: MouseEvent<HTMLElement>) => {
    if (opening) return;
    const result = onClick?.(event);
    if (!(result instanceof Promise)) return;
    const timer = setTimeout(() => setOpening(true), SPIN_AFTER_MS);
    const settle = () => {
      clearTimeout(timer);
      setOpening(false);
    };
    void result.then(settle, settle);
  };
  const colors = useMemo(
    () => playButtonColors(local ?? global, scheme, mode),
    [local, global, scheme, mode],
  );
  const variables = {
    '--play-button-shade':
      scheme === 'dark' ? tokens.colorNeutralForegroundInverted : tokens.colorNeutralForeground1,
    '--play-button-bg': colors.rest.background,
    '--play-button-fg': colors.rest.foreground,
    '--play-button-icon': colors.rest.icon,
    '--play-button-hover-bg': colors.hover.background,
    '--play-button-hover-fg': colors.hover.foreground,
    '--play-button-hover-icon': colors.hover.icon,
    '--play-button-pressed-bg': colors.pressed.background,
    '--play-button-pressed-fg': colors.pressed.foreground,
    '--play-button-pressed-icon': colors.pressed.icon,
  };
  return (
    <Button
      {...props}
      icon={opening ? <KeySpinner /> : icon}
      aria-busy={opening || undefined}
      onClick={press}
      appearance="primary"
      className={mergeClasses(
        !props.disabled && !props.disabledFocusable && classes.colored,
        raised && classes.raised,
        className,
      )}
      style={{ ...variables, ...style }}
    />
  );
}
