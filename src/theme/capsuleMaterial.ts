import { makeStyles, tokens } from '@fluentui/react-components';

/**
 * 悬浮半透明界面材质规范
 *
 * 基础参数：高斯模糊 24px、饱和度 1.1、中性底色 45% 着色浓度与 0.02 噪点透明度；
 * 供底栏播放胶囊与沉浸视图的悬浮播放栏统一复用；侧栏列等纯模糊区域单独引用 CAPSULE_BLUR
 * 浮在内容卡上的播放胶囊要压住下面的封面与文字，底色另取 CAPSULE_BODY_TINT_PERCENT
 */
export const CAPSULE_BLUR = 'blur(24px)';
export const CAPSULE_FILTER = `${CAPSULE_BLUR} saturate(1.1)`;
/**
 * 主窗口里的悬浮界面用这一个。`--blur-bed` 只在透明窗口里有值（主题根给），把模糊的结果合到不透明的底上：
 * 透明窗口里模糊的结果也是半透明的，盖不住下面清晰的原内容，文字会透出重影
 * 自带不透明底的画面（沉浸视图、视频）用 `CAPSULE_FILTER`
 */
export const CAPSULE_WINDOW_FILTER = `${CAPSULE_FILTER} var(--blur-bed,)`;
export const CAPSULE_GRAIN = 0.02;
const CAPSULE_TINT_PERCENT = 45;
/** 播放胶囊自己的底色着色浓度，高于其余悬浮界面 */
export const CAPSULE_BODY_TINT_PERCENT = 75;
/** 菜单的亚克力底里底色占的百分比，其余透出模糊后的背景。主窗口的菜单与托盘菜单共用 */
export const MENU_TINT_PERCENT = 68;

/** 背景色按 `percent`（缺省 45）着色，其余透明 */
export function capsuleTint(background: string, percent = CAPSULE_TINT_PERCENT): string {
  return `color-mix(in srgb, ${background} ${percent}%, transparent)`;
}

/** 条栏与控制键的着色：中性底色 45% */
export const CAPSULE_BAR_TINT = capsuleTint(tokens.colorNeutralBackground1);
/** 性能降级或减弱透明度时的近实底：中性底色 94%，不叠噪点 */
export const CAPSULE_SOLID_FILL = capsuleTint(tokens.colorNeutralBackground1, 94);
/** 条栏的阴影；沉浸视图给了 `--scene-shadow` 时用它 */
export const CAPSULE_SHADOW = `0 8px 24px var(--scene-shadow, ${tokens.colorNeutralShadowKeyDarker})`;
/** 噪点层：叠在着色之上、内容之下，宿主元素要 `isolation: isolate` */
export const CAPSULE_GRAIN_LAYER = {
  content: '""',
  position: 'absolute',
  inset: 0,
  zIndex: -1,
  borderRadius: 'inherit',
  backgroundImage: "url('/cover-grain.png')",
  mixBlendMode: 'soft-light',
  opacity: CAPSULE_GRAIN,
  pointerEvents: 'none',
} as const;

/**
 * 浮在画面上的条栏（沉浸视图的 Coverflow 播放栏、视频页的控制条）：`bar` 是浅着色的亚克力，
 * 减弱透明度时自己换成近实底；`solid` 是近实底，给判定背景扛不住的场合
 */
export const useCapsuleBarStyles = makeStyles({
  bar: {
    backgroundColor: CAPSULE_BAR_TINT,
    boxShadow: CAPSULE_SHADOW,
    isolation: 'isolate',
    backdropFilter: CAPSULE_FILTER,
    '::before': CAPSULE_GRAIN_LAYER,
    '@media (prefers-reduced-transparency: reduce)': {
      backgroundColor: CAPSULE_SOLID_FILL,
      backdropFilter: 'none',
      '::before': { display: 'none' },
    },
  },
  solid: {
    backgroundColor: CAPSULE_SOLID_FILL,
    boxShadow: CAPSULE_SHADOW,
    backdropFilter: 'none',
  },
  /**
   * 上沿一条高光，中间亮、向两端淡出，画在 `::after`（`::before` 是噪点），宿主要定位。
   * 系统强制颜色时底与高光都没了，改画一圈系统色细线保住轮廓
   */
  edge: {
    '::after': {
      content: '""',
      position: 'absolute',
      inset: `0 ${tokens.spacingHorizontalL} auto`,
      height: tokens.strokeWidthThin,
      background: 'linear-gradient(90deg, transparent, var(--edge-highlight), transparent)',
      pointerEvents: 'none',
    },
    '@media (forced-colors: active)': {
      border: `${tokens.strokeWidthThin} solid CanvasText`,
      '::after': { display: 'none' },
    },
  },
});
