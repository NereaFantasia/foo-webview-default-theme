import { makeStyles, shorthands, tokens } from '@fluentui/react-components';
import { ENABLED_CONTROL } from './controlStyles.ts';
import { roleVar } from './roles.ts';

// 浮起的键（详情页页头的圆键、标题栏的悬浮按钮组）共用的质感。描边照 Win11 按钮的画法
// （WinUI 的 ControlElevationBorderBrush），上沿内侧再加一线两端渐隐的高光。底与描边取强调色，
// 与所在页面同一色调；浅色下靠投影浮起，深色下靠外圈一道 1px 的暗线与背景分开

const WHITE = tokens.colorNeutralForegroundStaticInverted;
const ACCENT = 'var(--accent)';
const tint = (color: string, percent: number) =>
  `color-mix(in srgb, ${color} ${percent}%, transparent)`;

/**
 * 浮起的描边：1px 一圈，上下沿各再压一线，用内阴影画，圆角处跟着弯。三段颜色由宿主的 `--ring-top`、
 * `--ring`、`--ring-bottom` 给。放进宿主自己的 `box-shadow`，宿主不留边框：缩放不是整数倍时，1px 的
 * 边框会被取整成整数个设备像素，另画的一圈对不齐，一侧就压到边外去了
 */
export const ELEVATION_RING = [
  `inset 0 ${tokens.strokeWidthThin} 0 var(--ring-top)`,
  `inset 0 calc(-1 * ${tokens.strokeWidthThin}) 0 var(--ring-bottom)`,
  `inset 0 0 0 ${tokens.strokeWidthThin} var(--ring)`,
].join(', ');

/**
 * 上沿的一线高光：1px 的内阴影沿上沿走，圆角处跟着弯，不会像直线那样戳出圆外；左右两端渐隐。
 * 颜色由宿主的 `--key-highlight` 给；画在 `::before` 上，宿主要定位、不留边框
 */
export const TOP_HIGHLIGHT = {
  content: '""',
  position: 'absolute',
  zIndex: 1,
  inset: 0,
  borderRadius: 'inherit',
  boxShadow: `inset 0 ${tokens.strokeWidthThin} 0 var(--key-highlight)`,
  maskImage: `linear-gradient(90deg, transparent 10%, ${tokens.colorNeutralForeground1} 50%, transparent 90%)`,
  pointerEvents: 'none',
} as const;

/**
 * 托盘的底、描边、高光与投影，放进宿主的 `@media (forced-colors: none)` 里。宿主要定位、给圆角，
 * 不留边框（高对比模式另给透明边框，由系统上色）；浮在滚动内容上的托盘把底换成 `--key-float-fill`，
 * 面积大、里面有小字的（顶部播放栏展开后的卡片）换成更厚的 `--key-panel-fill`
 */
export const TRAY_SURFACE = {
  backgroundColor: 'var(--key-fill)',
  boxShadow: `var(--tray-shadow), ${ELEVATION_RING}`,
  '--ring-top': 'var(--key-stroke-top)',
  '--ring': 'var(--key-stroke)',
  '--ring-bottom': 'var(--key-stroke-bottom)',
  '::before': TOP_HIGHLIGHT,
} as const;

// 选中、已收藏与已关注的键用自己的颜色标记状态，不随悬停换色
const UNMARKED = `${ENABLED_CONTROL}:not([aria-pressed="true"]):not([data-favorite]):not([data-followed])`;
const LIT = { color: roleVar('text-primary') } as const;
const DOWN = { color: tokens.colorNeutralForeground2 } as const;
const PRESSED = ':active,:hover:active,:active:focus-visible';
const GLYPH = {
  color: `var(--key-glyph, ${roleVar('text-secondary')})`,
  // Fluent 的 Subtle 键悬停时把图标染成强调色，强调色暗时反而更暗；这里图标一律跟着键的文字色
  '& .fui-Button__icon': { color: 'inherit' },
  ':hover': LIT,
  [PRESSED]: DOWN,
  '&[aria-haspopup][aria-expanded="true"]': LIT,
} as const;

/**
 * 自带底的浮起图标键：图标静止时用次级文字色，悬停与菜单打开时亮到主文字色，按下时比悬停暗一档；底色不变。
 * 静止时要更亮的键（如播放键）用 `--key-glyph` 另给颜色
 */
export const KEY_GLYPH_STATES = { [UNMARKED]: GLYPH } as const;

/** 放在共用底上的图标键：图标的明暗同 `KEY_GLYPH_STATES`，悬停、按下都不出底 */
export const FLAT_KEY_STATES = {
  [UNMARKED]: {
    ...GLYPH,
    ':hover': { ...LIT, backgroundColor: 'transparent' },
    [PRESSED]: { ...DOWN, backgroundColor: 'transparent' },
  },
} as const;

/**
 * 托盘里的键，状态见 `FLAT_KEY_STATES`；选中的键图标不变色，悬停、按下各叠一层强调色。放进宿主的
 * `@media (forced-colors: none)` 里。选择器与 `useViewControlStyles` 的同名状态一致，合并类名时后给的这一份覆盖它；选中底是那边的背景图，照常保留
 */
export const TRAY_KEY_STATES = {
  ...FLAT_KEY_STATES,
  [ENABLED_CONTROL]: {
    backgroundColor: 'transparent',
    ':hover': { backgroundColor: 'var(--key-hover)' },
    ':active': { backgroundColor: 'var(--key-pressed)' },
    ':hover:active,:active:focus-visible': { backgroundColor: 'var(--key-pressed)' },
  },
} as const;

/**
 * 单独浮在滚动内容上的键，如表格的定位键。底用较厚的 `--key-panel-fill`，压在文字上时图标仍清楚；悬停、按下只改
 * 图标的明暗。变量由 `useKeyTrayVarStyles` 挂在同一个元素上
 */
export const useFloatKeyStyles = makeStyles({
  key: {
    position: 'relative',
    minHeight: '32px',
    '@media (forced-colors: none)': {
      ...shorthands.borderWidth(0),
      ...TRAY_SURFACE,
      ...KEY_GLYPH_STATES,
      boxShadow: `${tokens.shadow8}, var(--tray-shadow), ${ELEVATION_RING}`,
      [ENABLED_CONTROL]: {
        backgroundColor: 'var(--key-panel-fill)',
        ':hover': { backgroundColor: 'var(--key-panel-fill)' },
        ':hover:active,:active:focus-visible': { backgroundColor: 'var(--key-panel-fill)' },
      },
    },
  },
});

const SHARED = {
  '--key-hover': tint(ACCENT, 16),
  '--key-pressed': 'var(--key-hover)',
  '--key-stroke-bottom': 'var(--key-stroke)',
} as const;

/**
 * 以上各件取的变量，按深浅两档挂在托盘的祖先上。变量在挂的那一层取值：挂在封面主题里，强调色就是封面的。
 * `--key-lift` 也给同一页里单独浮起的键用；它要和描边并列写进一条 `box-shadow`，所以没有投影时也不写 `none`
 */
export const useKeyTrayVarStyles = makeStyles({
  light: {
    ...SHARED,
    '--key-fill': `color-mix(in srgb, ${ACCENT} 10%, ${tint(WHITE, 78)})`,
    '--key-float-fill': 'var(--key-fill)',
    '--key-panel-fill': 'var(--key-fill)',
    '--key-stroke': tint(tokens.colorNeutralForeground1, 6),
    '--key-stroke-top': 'var(--key-stroke)',
    '--key-highlight': tint(WHITE, 95),
    '--key-lift': `0 1px 2px ${tint(tokens.colorNeutralShadowAmbient, 33)}, 0 4px 12px ${tint(tokens.colorBackgroundOverlay, 25)}`,
    '--tray-shadow': 'var(--key-lift)',
  },
  dark: {
    ...SHARED,
    '--key-fill': tint(ACCENT, 18),
    '--key-float-fill': `color-mix(in srgb, ${ACCENT} 18%, ${tint(roleVar('bg-player-overlay'), 60)})`,
    // 压在纯白的封面上时，次要文字与图标的对比度仍有 3
    '--key-panel-fill': `color-mix(in srgb, ${ACCENT} 18%, ${tint(roleVar('bg-panel-overlay'), 85)})`,
    '--key-stroke': tint(ACCENT, 12),
    '--key-stroke-top': tint(ACCENT, 20),
    '--key-highlight': tint(WHITE, 30),
    '--key-lift': '0 0 transparent',
    '--tray-shadow': `0 0 0 ${tokens.strokeWidthThin} ${tint(tokens.colorBackgroundOverlay, 50)}`,
  },
});
