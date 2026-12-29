import { makeStyles, mergeClasses, shorthands, tokens } from '@fluentui/react-components';
import type { CSSProperties } from 'react';
import { ELEVATION_RING, TOP_HIGHLIGHT } from '../theme/keyTray.ts';

const ACCENT = 'var(--accent)';
const WHITE = tokens.colorNeutralForegroundStaticInverted;
const tint = (color: string, percent: number) =>
  `color-mix(in srgb, ${color} ${percent}%, transparent)`;

const useStyles = makeStyles({
  bone: {
    position: 'relative',
    display: 'block',
    boxSizing: 'border-box',
    minWidth: 0,
    maxWidth: '100%',
    borderRadius: tokens.borderRadiusCircular,
    '@media (forced-colors: none)': { backgroundColor: tint(ACCENT, 14) },
    '@media (forced-colors: active)': shorthands.border(
      tokens.strokeWidthThin,
      'solid',
      'CanvasText',
    ),
  },
  raised: {
    '@media (forced-colors: none)': {
      boxShadow: ELEVATION_RING,
      '--ring-top': tint(ACCENT, 20),
      '--ring': tint(ACCENT, 12),
      '--ring-bottom': 'var(--ring)',
      // 深浅取自所在表面的 `color-scheme`：沉浸视图与视频页的深浅可以和主窗口不同
      '--key-highlight': `light-dark(${tint(WHITE, 95)}, ${tint(WHITE, 30)})`,
      // 底淡，白色高光压在描边上会像缺了一口，往里让一线
      '::before': { ...TOP_HIGHLIGHT, inset: tokens.strokeWidthThin },
    },
  },
  breathing: {
    ':global(:root:not([data-reduced-motion]))': {
      animationName: { '50%': { opacity: 0.5 } },
      animationDuration: `calc(${tokens.durationUltraSlow} * 4)`,
      animationTimingFunction: tokens.curveEasyEase,
      animationIterationCount: 'infinite',
      animationDelay: `calc(var(--bone-order, 0) * ${tokens.durationNormal})`,
    },
  },
});

/** 排在第几个的占位，写在一行的外层上：各行依次明暗，看得出是一批在等的内容 */
export const boneOrder = (order: number): CSSProperties & { '--bone-order': number } => ({
  '--bone-order': order,
});

/**
 * 载入中的占位块，质感同浮起的胶囊，一明一暗地呼吸；尺寸由调用处按读到后的版式给。缺省两端全圆，
 * 当一行文字用；封面与头像另给圆角。只给眼睛看，读屏由外层的 `aria-busy` 或名称说明正在载入
 */
export function Bone({
  width = '100%',
  height,
  radius,
  flat = false,
  still = false,
  style,
}: {
  readonly width?: CSSProperties['width'];
  readonly height: CSSProperties['height'];
  readonly radius?: CSSProperties['borderRadius'];
  /** 不画描边与高光：铺满画框的占位，加了会像框里又套一张卡片 */
  readonly flat?: boolean;
  /** 不呼吸：表格快速滚动时同时有上百格 */
  readonly still?: boolean;
  /** 在外层里的位置 */
  readonly style?: CSSProperties;
}) {
  const classes = useStyles();
  return (
    <span
      aria-hidden
      className={mergeClasses(classes.bone, !flat && classes.raised, !still && classes.breathing)}
      style={{ ...style, width, height, borderRadius: radius }}
    />
  );
}
