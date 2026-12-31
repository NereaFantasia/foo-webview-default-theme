import {
  Tab,
  TabList,
  makeStyles,
  mergeClasses,
  shorthands,
  tokens,
} from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import type { CSSProperties, ReactElement, ReactNode } from 'react';
import { PRESS_SPRING, RELEASE_SPRING } from '../motion/pressMotion.ts';
import { reducedMotionAtom } from '../motion/reducedMotion.ts';
import { spring } from '../motion/spring.ts';
import { REDUCED_MOTION_MS } from '../motion/timing.ts';
import { colorSchemeAtom } from '../theme/colorScheme.ts';
import { ELEVATION_RING, useKeyTrayVarStyles } from '../theme/keyTray.ts';
import { ReasonTooltip } from './ReasonTooltip.tsx';

const tint = (color: string, percent: number) =>
  `color-mix(in srgb, ${color} ${percent}%, transparent)`;
const FOREGROUND = tokens.colorNeutralForeground1;
const SHADE = tokens.colorBackgroundOverlay;
const INSET = `calc(${tokens.spacingHorizontalXXS} + ${tokens.strokeWidthThin})`;
const SLIDE = spring(0.82, 0.32);
const DOWN = spring(PRESS_SPRING.damping, PRESS_SPRING.response);
const UP = spring(RELEASE_SPRING.damping, RELEASE_SPRING.response);
const HELD = '&:has(> [aria-selected="true"]:enabled:active)::before';

// 底由滑块画，页签自己各状态都不铺底
const PLAIN = {
  backgroundColor: 'transparent',
  ...shorthands.borderColor('transparent'),
};
const LIT = { ...PLAIN, color: FOREGROUND };

const useStyles = makeStyles({
  // 等宽列：在按内容收缩的容器里，每列取最宽那一项的宽度，字多的一项不会被挤到折行。滑块的宽度与位置也因此
  // 只由项数和第几项决定，不用量尺寸
  list: {
    position: 'relative',
    isolation: 'isolate',
    display: 'grid',
    gridAutoFlow: 'column',
    gridAutoColumns: '1fr',
    gap: 0,
    padding: INSET,
    borderRadius: tokens.borderRadiusCircular,
    // 滑块画在各项的文字下面
    '::before': {
      content: '""',
      position: 'absolute',
      zIndex: -1,
      top: INSET,
      bottom: INSET,
      left: INSET,
      width: `calc((100% - 2 * ${INSET}) / var(--segment-count))`,
      borderRadius: 'inherit',
      translate: 'calc(var(--segment-index) * 100%)',
      willChange: 'transform',
      transitionProperty: 'translate, scale',
      transitionDuration: `${SLIDE.ms}ms, ${UP.ms}ms`,
      transitionTimingFunction: `${SLIDE.easing}, ${UP.easing}`,
    },
    // 按住选中的一项时，滑块跟着文字往里收
    [HELD]: {
      scale: '0.96',
      transitionDuration: `${SLIDE.ms}ms, ${DOWN.ms}ms`,
      transitionTimingFunction: `${SLIDE.easing}, ${DOWN.easing}`,
    },
    '&:has(> :disabled)::before': { opacity: 0.4 },
    '@media (forced-colors: none)': {
      backgroundColor: 'var(--segment-groove)',
      boxShadow: 'var(--segment-groove-shadow)',
      '::before': {
        backgroundColor: 'var(--segment-thumb)',
        // 上沿一线高光，两端渐隐
        backgroundImage:
          'linear-gradient(90deg, transparent 10%, var(--key-highlight) 50%, transparent 90%)',
        backgroundSize: `100% ${tokens.strokeWidthThin}`,
        backgroundRepeat: 'no-repeat',
        boxShadow: `var(--segment-lift), ${ELEVATION_RING}`,
        '--ring-top': 'var(--key-stroke-top)',
        '--ring': 'var(--key-stroke)',
        '--ring-bottom': 'var(--key-stroke-bottom)',
      },
    },
    // 底与投影在强制颜色模式下都不画，选中的一项由 Fluent 用系统色标出
    '@media (forced-colors: active)': {
      ...shorthands.outline(tokens.strokeWidthThin, 'solid', 'CanvasText'),
    },
  },
  still: {
    '::before': { transitionDuration: `${REDUCED_MOTION_MS}ms` },
    [HELD]: { transitionDuration: `${REDUCED_MOTION_MS}ms` },
  },
  // 槽比所在的面暗一档，滑块浮在槽里
  light: {
    '&:has(> :disabled)::before': { opacity: 0.55 },
    '--segment-groove': tint(FOREGROUND, 7),
    '--segment-groove-shadow': `inset 0 0 0 1px ${tint(FOREGROUND, 5)}, inset 0 1px 2px ${tint(FOREGROUND, 7)}`,
    '--segment-thumb': `color-mix(in srgb, var(--accent) 6%, ${tint(tokens.colorNeutralForegroundStaticInverted, 92)})`,
    '--segment-lift': `0 1px 2px ${tint(FOREGROUND, 16)}, 0 2px 6px ${tint(FOREGROUND, 8)}`,
  },
  dark: {
    '--segment-groove': tint(SHADE, 75),
    '--segment-groove-shadow': `inset 0 0 0 1px ${tint(FOREGROUND, 12)}, inset 0 1px 2px ${tint(SHADE, 60)}`,
    '--segment-thumb': `color-mix(in srgb, var(--accent) 24%, ${tint(FOREGROUND, 6)})`,
    '--segment-lift': `0 1px 3px ${tint(SHADE, 80)}`,
  },
  // Fluent 的圆角分段在悬停、按下与选中时画 1px 边框；边框宽度留着、颜色透明，各状态下尺寸不变，
  // 强制颜色模式下 Fluent 照常把系统色画在这条边上
  tab: {
    minWidth: 0,
    minHeight: '26px',
    borderRadius: tokens.borderRadiusCircular,
    justifyContent: 'center',
    padding: `0 ${tokens.spacingHorizontalM}`,
    '@media (forced-colors: none)': {
      '&:enabled': {
        color: tokens.colorNeutralForeground2,
        ...PLAIN,
        ':hover': LIT,
        // 逗号后不能带空格：Griffel 会把空格后的几段当成后代选择器，按下时里面的文字另起一块底
        ':active,:hover:active,:active:focus-visible': LIT,
        '&[aria-selected="true"]': LIT,
        // Fluent 把悬停与选中的图标染成强调色，这里跟着文字
        '& .fui-Tab__icon': { color: 'inherit' },
      },
      // 禁用来自外层的 fieldset，Fluent 不知道，仍按可用的样子上色
      '&:disabled': {
        color: tokens.colorNeutralForegroundDisabled,
        ...PLAIN,
        '& .fui-Tab__icon': { color: 'inherit' },
      },
    },
  },
  tabMedium: { minHeight: '30px', padding: `0 ${tokens.spacingHorizontalL}` },
  muted: {
    '@media (forced-colors: none)': {
      '&:enabled': { color: tokens.colorNeutralForegroundDisabled },
    },
  },
  unavailable: {
    cursor: 'not-allowed',
    '@media (forced-colors: none)': {
      '&:enabled': {
        ':hover': { color: tokens.colorNeutralForegroundDisabled },
        ':active,:hover:active,:active:focus-visible': {
          color: tokens.colorNeutralForegroundDisabled,
        },
      },
    },
  },
  // 列宽不够时文字往两侧的留白里伸，不折行，也不缩到自己的宽度以下被截断
  content: {
    flexShrink: 0,
    overflow: 'visible',
    fontSize: tokens.fontSizeBase200,
    whiteSpace: 'nowrap',
  },
  contentMedium: { fontSize: tokens.fontSizeBase300, lineHeight: tokens.lineHeightBase300 },
});

export interface SegmentedTabsProps<T extends string> {
  readonly label: string;
  readonly value: T;
  /** `icon` 画在文字前，20 像素；同一组要么每项都有，要么都没有 */
  readonly options: readonly {
    readonly value: T;
    readonly label: ReactNode;
    readonly icon?: ReactElement;
    /** 名字之外要读给读屏的内容，如个数 */
    readonly description?: string | undefined;
    /** 这一项下面没有内容：字变淡，仍然可选 */
    readonly muted?: boolean;
    /** 暂时选不上的原因，写在提示里；字变淡，点了不换 */
    readonly unavailable?: string | undefined;
  }[];
  /** `medium` 与页面里的其他胶囊同高（36 像素），用在页面的分类行；缺省是面板与设置里的小号 */
  readonly size?: 'small' | 'medium';
  onChange(value: T): void;
  /**
   * 不挂 Fluent 的方向键组，每个页签各占一个原生 Tab 停靠点。要自己接管 Tab 的浮层用：
   * 方向键组在 Tab 被忽略的环境里会把焦点弹回页签，Tab 走不出这一组
   */
  readonly nativeTabOrder?: boolean;
  /** 固定用这一档配色，用在深浅与主窗口不同的画面里；缺省跟随主窗口 */
  readonly scheme?: 'light' | 'dark';
}

/** 分段选项：凹下的胶囊槽里一块浮起的滑块，换选时滑到新的一项。方向键、焦点与强制颜色状态由 Fluent 保留 */
export function SegmentedTabs<T extends string>({
  label,
  value,
  options,
  onChange,
  size = 'small',
  nativeTabOrder = false,
  scheme,
}: SegmentedTabsProps<T>) {
  const classes = useStyles();
  const vars = useKeyTrayVarStyles();
  const followed = useAtomValueRawSync(colorSchemeAtom);
  const dark = (scheme ?? followed) === 'dark';
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const at = options.findIndex((option) => option.value === value);
  const place: CSSProperties & Record<`--${string}`, number> = {
    '--segment-count': options.length,
    '--segment-index': Math.max(0, at),
  };
  return (
    <TabList
      aria-label={label}
      className={mergeClasses(
        dark ? vars.dark : vars.light,
        classes.list,
        dark ? classes.dark : classes.light,
        reduced && classes.still,
      )}
      style={place}
      appearance="subtle-circular"
      size="small"
      selectedValue={value}
      {...(nativeTabOrder ? { 'data-tabster': '{}' } : undefined)}
      onTabSelect={(_, data) => {
        const next = options.find((option) => option.value === data.value);
        if (next && !next.unavailable) onChange(next.value);
      }}
    >
      {options.map((option) => (
        <ReasonTooltip key={option.value} reason={option.unavailable}>
          <Tab
            value={option.value}
            className={mergeClasses(
              classes.tab,
              size === 'medium' && classes.tabMedium,
              (option.muted || option.unavailable) && classes.muted,
              option.unavailable && classes.unavailable,
            )}
            content={{
              className: mergeClasses(classes.content, size === 'medium' && classes.contentMedium),
            }}
            icon={option.icon}
            aria-description={option.description}
            aria-disabled={option.unavailable ? true : undefined}
          >
            {option.label}
          </Tab>
        </ReasonTooltip>
      ))}
    </TabList>
  );
}
