import type { Theme } from '@fluentui/react-components';
import type { Store } from '../kit/store.ts';
import { PRESS_SPRING, RELEASE_SPRING } from '../motion/pressMotion.ts';
import { reducedMotionAtom } from '../motion/reducedMotion.ts';
import { spring, type SpringShape } from '../motion/spring.ts';
import { CURVE, DURATION_MS } from '../motion/timing.ts';
import { accentRampAtom, globalAccentToneAtom } from '../theme/accentState.ts';
import { nativeMaterialsAllowedAtom } from '../theme/backdrop.ts';
import { capsuleTint, MENU_TINT_PERCENT } from '../theme/capsuleMaterial.ts';
import { colorSchemeAtom } from '../theme/colorScheme.ts';
import { fontChoiceAtom } from '../theme/fontChoice.ts';
import { menuFontStack } from '../theme/fontStack.ts';
import { playButtonColors, type PlayButtonStates } from '../theme/playButtonColors.ts';
import { playButtonStyleAtom } from '../theme/playButtonStyle.ts';
import { LINE_PERCENT, lineMix } from '../theme/roles.ts';
import { themeWithRamp } from '../theme/themes.ts';
import { menuBackgroundAtom } from '../theme/windowSurface.ts';
import { TRAY_IDS } from './trayMenu.ts';

export interface TrayMenuLook {
  readonly theme: Theme;
  /** 菜单的不透明底色，与主窗口的菜单同一个 */
  readonly background: string;
  readonly dark: boolean;
  readonly font: string;
  /** 播放键的颜色，跟随用户选的播放键样式 */
  readonly play: PlayButtonStates;
  /** 窗口用系统亚克力。没有时菜单自己给不透明的底与描边 */
  readonly acrylic: boolean;
  /** 主题的动效已减弱 */
  readonly reducedMotion: boolean;
}

/**
 * 按主窗口此刻的深浅、强调色、字体与材质取一份。菜单是宿主单开的文档，到不了主窗口的 CSS 变量，颜色要在这里现算
 */
export function trayMenuLookOf(store: Store): TrayMenuLook {
  const scheme = store.get(colorSchemeAtom);
  return {
    theme: themeWithRamp(scheme, store.get(accentRampAtom)),
    background: store.get(menuBackgroundAtom),
    dark: scheme === 'dark',
    acrylic: store.get(nativeMaterialsAllowedAtom),
    reducedMotion: store.get(reducedMotionAtom),
    font: menuFontStack(store.get(fontChoiceAtom)),
    play: playButtonColors(store.get(globalAccentToneAtom), scheme, store.get(playButtonStyleAtom)),
  };
}

/** 根面板的宽，与上半部（歌曲卡、播放键、音量条）的高，像素 */
const WIDTH = 272;
const HERO_HEIGHT = 146;
/** 封面底从这个高度开始变淡，到上半部的下沿淡完 */
const FADE_START = 36;
/** 封面底往外多画一圈，模糊后变淡的边缘落在菜单外面 */
const BLEED = 72;
/**
 * 封面底最浓处盖住菜单底色的比例，与压暗或提亮封面的滤镜。纯黑、纯白的封面上，曲名与艺人仍看得清
 */
const COVER_WASH = {
  dark: { peak: 1, filter: 'blur(32px) saturate(2.4) brightness(.45)' },
  light: { peak: 0.7, filter: 'blur(32px) contrast(.5) brightness(1.4) saturate(2.4)' },
} as const;
/** 选中项的浅底占前景色的百分比，与主窗口的菜单一致 */
const SELECTED_PERCENT = 14;
const FADE_STEPS = 8;

/**
 * 有封面时菜单自己的底：封面底越浓的地方底色越淡，两层叠起来处处都是 `fill`（0–1），
 * 上半部与下面的菜单行因此一样透
 */
function underCover(color: string, fill: number, peak: number): string {
  const stops = Array.from({ length: FADE_STEPS + 1 }, (_, index) => {
    const cover = fill * peak * (1 - index / FADE_STEPS);
    const own = cover < 1 ? 1 - (1 - fill) / (1 - cover) : 1;
    const top = FADE_START + ((HERO_HEIGHT - FADE_START) * index) / FADE_STEPS;
    return `${capsuleTint(color, Number((own * 100).toFixed(2)))} ${top}px`;
  });
  return `linear-gradient(${stops.join(', ')})`;
}

const scaleOver = ({ damping, response }: SpringShape) => {
  const { ms, easing } = spring(damping, response);
  return `scale ${ms}ms ${easing}`;
};

/**
 * 宿主弹出菜单的整份样式，托盘菜单与迷你播放器的菜单共用。上半部只有托盘菜单有，以模糊的封面作底；菜单行与
 * 主窗口的菜单（`theme/menuStyles.ts`）同一套几何、悬停底与选中项画法
 *
 * 菜单是宿主单开的一张顶层文档：主窗口的 CSS 变量到不了那里，`cssReplace` 又关掉了宿主的缺省样式，
 * 所以字体、颜色、圆角与间距都写进这一串，取值按当前深浅从主题对象现算，源码里不出现字面色值
 * 尺寸（宽高、线宽、焦点环）不是 token，照写像素
 * 窗口紧贴内容，亚克力、圆角、描边与投影都由系统画在窗口上，菜单自己不再画圆角与投影
 *
 * 选择器只用宿主公开的挂载点（`.fb-menu`、`.fb-item`、`.fb-item-ico`、`.fb-sep`、`.fb-zone[data-zone]`、
 * `.fb-np-*`、`data-kind`、`data-item-id`、`.fb-slider-*`）。标签元素的 `[part="item-label"]` 不在公开清单上，
 * 是宿主菜单脚本建标签时设的，宿主改名不会有提示
 */
export function trayMenuCss(look: TrayMenuLook): string {
  const { theme, background, dark, font, play, acrylic, reducedMotion } = look;
  const veil = (percent: number) => lineMix(theme.colorNeutralForeground1, percent);
  const line = veil(LINE_PERCENT);
  // 上沿的一线高光，两端渐隐，取值同主窗口菜单的底板
  const highlight = `linear-gradient(90deg, transparent 10%, ${lineMix(theme.colorNeutralForegroundStaticInverted, 22)} 50%, transparent 90%)`;
  const fill = acrylic ? MENU_TINT_PERCENT / 100 : 1;
  const wash = COVER_WASH[dark ? 'dark' : 'light'];
  const opaque = theme.colorNeutralForeground1;
  const top = '.fb-zone[data-zone="top"]';
  const playback = '.fb-zone[data-zone="playback"]';
  const key = `${playback} .fb-item[data-kind="normal"]`;
  const playPause = `${key}[data-item-id="${TRAY_IDS.playPause}"]`;
  const mute = `${key}[data-item-id="${TRAY_IDS.mute}"]`;
  return `
:root { color-scheme: ${dark ? 'dark' : 'light'}; }
#menu, .fb-menu {
  font-family: ${font};
  font-size: ${theme.fontSizeBase300};
  line-height: ${theme.lineHeightBase300};
  color: ${theme.colorNeutralForeground1};
}
.fb-menu {
  box-sizing: border-box;
  padding: ${theme.spacingVerticalXS} 0;
  background: ${capsuleTint(background, fill * 100)};
  background-image: ${highlight};
  background-size: 100% ${theme.strokeWidthThin};
  background-repeat: no-repeat;
  ${acrylic ? '' : `box-shadow: inset 0 0 0 ${theme.strokeWidthThin} ${line};`}
}
/* 上半部的歌曲卡与播放区叠在同一格里 */
#menu:has(> .fb-zone) { display: grid; grid-template-columns: ${WIDTH}px; align-content: start; padding-top: 0; }
${top}, ${playback} { grid-area: 1 / 1; }
/* 宿主只在取到封面时才写内联样式 */
#menu:has(.fb-np-cover[style]) { background: ${underCover(background, fill, wash.peak)}; }
/* 宿主页尾的调试探针在独立的子菜单窗里没被藏住，cssReplace 下会露出一行字 */
#probe { display: none !important; }
#menu.in { animation: fb-fade-in ${DURATION_MS.faster}ms ${CURVE.linear.timing}; }
@keyframes fb-fade-in { from { opacity: 0; } to { opacity: 1; } }
.fb-zone { display: flex; flex-direction: column; min-width: 0; }
/* 行高 32，底色只画里面的 28 高。四周让出的一圈是透明边框，仍属于这一行，指针在两行之间不会落空 */
.fb-item {
  position: relative;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: ${theme.spacingHorizontalM};
  min-height: 32px;
  padding: ${theme.spacingVerticalXS} ${theme.spacingHorizontalM};
  border: solid transparent;
  border-width: ${theme.strokeWidthThick} ${theme.strokeWidthThickest};
  border-radius: ${theme.borderRadiusXLarge} / ${theme.borderRadiusLarge};
  background-clip: padding-box;
  cursor: default;
  user-select: none;
}
/* 最小宽写在行上：宿主给菜单本身写了内联的 min-width: 0 !important */
.fb-menu > .fb-item { min-width: 180px; }
.fb-item > [part="item-label"] { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fb-item.active, .fb-item:hover, .fb-item[aria-expanded="true"] { background-color: ${veil(7)}; }
.fb-item:active { background-color: ${veil(5)}; }
/* 宿主打开菜单、展开子菜单时都把焦点放到第一项，指针打开也一样，浏览器据此画出缺省的焦点框，
   指针移到别的项它还留在原处。键盘走到哪一项由宿主加的 .active 底色表示，焦点框不画 */
.fb-item:focus { outline: none; }
.fb-item.disabled { color: ${theme.colorNeutralForegroundDisabled}; }
.fb-item-ico { display: inline-flex; width: 16px; height: 16px; flex: 0 0 16px; }
.fb-item-ico svg { width: 16px; height: 16px; fill: currentColor; }
.fb-menu:not(.fb-submenu) .fb-item.checked .fb-item-ico { color: ${theme.colorBrandForeground1}; }
/* 箭头不用宿主给的字符，用两条边画成折线 */
.fb-arrow {
  width: 5px;
  height: 5px;
  margin: 0 ${theme.spacingHorizontalXS} 0 auto;
  border: solid currentColor;
  border-width: ${theme.strokeWidthThin} ${theme.strokeWidthThin} 0 0;
  rotate: 45deg;
  font-size: 0;
}
.fb-sep { height: 1px; margin: ${theme.spacingVerticalXXS} 0; background: ${line}; }
.fb-zone-separator[data-zone="top"] { display: none; }
/* 歌曲卡铺满上半部并裁掉封面底的外圈，自己不出悬停底 */
.fb-item.fb-np, .fb-item.fb-np:hover, .fb-item.fb-np:active {
  isolation: isolate;
  align-items: flex-start;
  height: ${HERO_HEIGHT}px;
  padding: ${theme.spacingVerticalL} ${theme.spacingHorizontalL} 0;
  overflow: hidden;
  border: 0;
  border-radius: 0;
  background: none;
}
/* 宿主用内联的 background-image 画封面，不是 <img>：缩放、位置、重复要写进这条简写，缺了就按原尺寸只露出左上角
   这个元素不能定位，也不能加滤镜、变换或透明度：封面底要以整张歌曲卡为准 */
.fb-np-cover {
  width: 76px;
  height: 76px;
  flex: 0 0 76px;
  border-radius: ${theme.borderRadiusLarge};
  background: ${veil(7)} center / cover no-repeat;
}
.fb-np-cover[style] { box-shadow: ${theme.shadow4}; }
.fb-np:hover .fb-np-cover, .fb-np.active .fb-np-cover { outline: ${theme.strokeWidthThin} solid ${veil(45)}; }
.fb-np-cover[style]::before {
  position: absolute;
  inset: -${BLEED}px;
  z-index: -1;
  background: inherit;
  filter: ${wash.filter};
  opacity: ${Number((fill * wash.peak).toFixed(4))};
  mask-image: linear-gradient(${opaque} ${BLEED + FADE_START}px, transparent ${BLEED + HERO_HEIGHT}px);
  content: '';
}
.fb-np-text { min-width: 0; overflow: hidden; }
.fb-np-title { font-weight: ${theme.fontWeightSemibold}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
/* 底是半透明的，次要文字要取第二级前景色才看得清 */
.fb-np-sub {
  color: ${theme.colorNeutralForeground2};
  font-size: ${theme.fontSizeBase200};
  line-height: ${theme.lineHeightBase200};
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
/* 播放区两行：三键在封面右侧、与封面下沿对齐，静音与音量条在下面通栏
   空着的地方让指针落到歌曲卡上 */
${playback} {
  position: relative;
  align-self: end;
  display: grid;
  grid-template: 32px 40px / 88px repeat(3, 32px) 1fr;
  gap: ${theme.spacingVerticalM} ${theme.spacingHorizontalS};
  align-items: center;
  pointer-events: none;
}
${playback} .fb-item { pointer-events: auto; }
${playback} .fb-item[data-item-id="${TRAY_IDS.previous}"] { grid-column: 2; }
/* 只有图标的键：悬停、按下不出底，只改图标的明暗，按下时缩小 */
${key} {
  justify-content: center;
  width: 32px;
  height: 32px;
  min-height: 0;
  padding: 0;
  border: 0;
  border-radius: 50%;
  color: ${theme.colorNeutralForeground2};
  will-change: transform;
  transition: ${scaleOver(RELEASE_SPRING)};
}
${key} [part="item-label"] { display: none; }
${key} .fb-item-ico, ${key} .fb-item-ico svg { width: 20px; height: 20px; flex-basis: 20px; }
${key}:hover, ${key}.active { background-color: transparent; color: ${theme.colorNeutralForeground1}; }
${key}:active { color: ${theme.colorNeutralForeground2}; scale: .93; transition: ${scaleOver(PRESS_SPRING)}; }
/* 指针不在菜单上时，走到这些键上的是键盘，只变亮看不出来，补上底 */
#menu:not(:hover) ${key}.active { background-color: ${veil(10)}; }
${playPause} { background-color: ${play.rest.background}; color: ${play.rest.icon}; }
${playPause}:hover, #menu ${playPause}.active { background-color: ${play.hover.background}; color: ${play.hover.icon}; }
${playPause}:active { background-color: ${play.pressed.background}; color: ${play.pressed.icon}; }
/* 静音键与音量条同一行，图标与下面各行的图标对齐 */
${mute} { grid-area: 2 / 1; width: 28px; height: 28px; margin-left: ${theme.spacingHorizontalMNudge}; }
${mute} .fb-item-ico, ${mute} .fb-item-ico svg { width: 16px; height: 16px; flex-basis: 16px; }
.fb-item.fb-slider {
  grid-area: 2 / 1 / auto / -1;
  justify-self: end;
  width: ${WIDTH - 40}px;
  padding: 0 ${theme.spacingHorizontalL} 0 ${theme.spacingHorizontalXS};
  border: 0;
}
.fb-item.fb-slider:hover, .fb-item.fb-slider.active, .fb-item.fb-slider:active { background-color: transparent; }
#menu:not(:hover) .fb-item.fb-slider.active { background-color: ${veil(7)}; }
.fb-slider-label { display: none; }
.fb-slider-track { position: relative; flex: 1 1 auto; height: 4px; border-radius: ${theme.borderRadiusMedium}; background: ${veil(18)}; }
.fb-slider.disabled .fb-slider-track { opacity: ${dark ? '.4' : '.55'}; }
.fb-slider-fill { position: absolute; top: 0; left: 0; height: 100%; border-radius: ${theme.borderRadiusMedium}; background: ${theme.colorBrandForeground1}; }
/* 滑块是一圈描边的圆，中间一点强调色 */
.fb-slider-thumb {
  position: absolute;
  box-sizing: border-box;
  width: 12px;
  height: 12px;
  border: ${theme.strokeWidthThin} solid ${line};
  border-radius: 50%;
  background: radial-gradient(circle closest-side, ${theme.colorBrandForeground1} 60%, ${theme.colorNeutralBackground1} 70%);
  transform: translate(-50%, -50%);
}
/* 命中区比轨道高，好按 */
.fb-slider-control { position: absolute; inset: -8px 0; }
/* 键盘进入编辑时焦点落在盖住轨道的透明控件上；焦点环改画在滑块上，指针拖动不出环 */
.fb-slider-control:focus-visible { outline: none; }
.fb-slider-track:has(> .fb-slider-control:focus-visible) .fb-slider-thumb {
  outline: ${theme.strokeWidthThick} solid ${theme.colorStrokeFocus2};
  outline-offset: ${theme.strokeWidthThin};
}
.fb-slider-val {
  flex: 0 0 auto;
  min-width: 3ch;
  color: ${theme.colorNeutralForeground2};
  font-size: ${theme.fontSizeBase200};
  font-variant-numeric: tabular-nums;
  text-align: right;
}
/* 播放顺序是几选一：选中项用浅底加左侧竖条，不出对勾 */
.fb-submenu .fb-item.checked { background-image: linear-gradient(${veil(SELECTED_PERCENT)}, ${veil(SELECTED_PERCENT)}); }
.fb-submenu .fb-item.checked::before {
  position: absolute;
  top: calc(50% - 8px);
  left: 0;
  width: 3px;
  height: 16px;
  border-radius: ${theme.borderRadiusCircular};
  background: ${theme.colorCompoundBrandForeground1};
  content: '';
}
@media ${reducedMotion ? 'all' : '(prefers-reduced-motion: reduce)'} {
  #menu.in { animation: none; }
  ${key}, ${key}:active { transition: none; }
}
/* 系统强制颜色时半透明的底与浅色都会被换掉：撤掉封面底，当前项、轨道与选中竖条改用系统色 */
@media (forced-colors: active) {
  #menu:has(.fb-np-cover[style]) { background: Canvas; }
  .fb-np-cover[style]::before { display: none; }
  .fb-item { border-color: Canvas; }
  .fb-item.active, .fb-item:hover { outline: ${theme.strokeWidthThin} solid Highlight; outline-offset: -2px; }
  .fb-slider-track { outline: ${theme.strokeWidthThin} solid CanvasText; }
  .fb-slider-fill, .fb-slider-thumb, .fb-submenu .fb-item.checked::before { background: Highlight; forced-color-adjust: none; }
}
`;
}
