import {
  AriaLiveAnnouncer,
  FluentProvider,
  makeStaticStyles,
  makeStyles,
  mergeClasses,
  tokens,
  type Theme,
} from '@fluentui/react-components';
import { MotionBehaviourProvider } from '@fluentui/react-motion';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { localeAtom } from '../i18n/locale.ts';
import { reducedMotionAtom } from '../motion/reducedMotion.ts';
import { TextTips } from '../kit/TextTips.tsx';
import { watchTooltipPress } from '../kit/Tooltip.tsx';
import { PRESS_KEYS, watchPress } from '../motion/pressMotion.ts';
import {
  MOTION_VARIABLES,
  REDUCED_FLUENT_CSS,
  REDUCED_MOTION_VARIABLES,
} from '../motion/timing.ts';
import { materialAtom, windowTransparentAtom, type BackdropEffect } from './backdrop.ts';
import { colorSchemeAtom } from './colorScheme.ts';
import { fontChoiceAtom } from './fontChoice.ts';
import { fontStack, menuFontStack } from './fontStack.ts';
import { ACRYLIC_ROLES, DARK_SCHEME_ROLES, ROLE_VALUES, roleProperties } from './roles.ts';
import { accentRampAtom } from './accentState.ts';
import { backgroundParametersAtom, backgroundSourceAtom } from './background/windowBackground.ts';
import { backgroundAppearanceAtom, tintedSurface } from './background/backgroundAppearance.ts';
import { WindowBackground } from './background/WindowBackground.tsx';
import {
  CAPSULE_BAR_TINT,
  CAPSULE_BODY_TINT_PERCENT,
  CAPSULE_FILTER,
  CAPSULE_WINDOW_FILTER,
  CAPSULE_GRAIN,
  capsuleTint,
} from './capsuleMaterial.ts';
import { capsuleBlurAtom } from './playerBarStyle.ts';
import { themeBackgroundTintAtom } from './background/themeBackground.ts';
import { SCROLLBAR_CSS_RULES, SCROLLBAR_STYLES } from './scrollbarStyles.ts';
import { useScrollbarActivity } from './useScrollbarActivity.ts';
import { MenuBackgroundContext, WindowMenuThemeContext } from './MenuSurface.tsx';
import { PanelBackgroundContext } from './PopoverSurface.tsx';
import { surfaceTintAtom } from './surfaceTint.ts';
import { createTheme, type ColorScheme } from './themes.ts';
import { windowSurfaceAtom } from './windowSurface.ts';

/** 迷你窗口外框的亚克力着色浓度：比条栏的 45%、面板的 60% 实得多，透出场景的色调但压得住前景文字 */
const FRAME_ACRYLIC_PERCENT = 85;

// 按下由整个键往里收表示，底色停在悬停那一档：会缩的键上，Fluent 按下态取的底色变量改指悬停值
// 写成全局规则，菜单、对话框这些浮层与封面主题里的键才都覆盖得到
const usePressedFills = makeStaticStyles({
  [`:is(${PRESS_KEYS}):not([data-press="off"])`]: {
    '--colorBrandBackgroundPressed': 'var(--colorBrandBackgroundHover)',
    '--colorNeutralBackground1Pressed': 'var(--colorNeutralBackground1Hover)',
    '--colorSubtleBackgroundPressed': 'var(--colorSubtleBackgroundHover)',
  },
});

// 改 Fluent 组件自身的样式要用 makeStyles：它和组件内部的原子类合并时后者让位，
// CSS Modules 的类与之同优先级，谁生效取决于样式表的插入顺序
//
// FluentProvider 的 className 会原样抄到 Menu、Tooltip 这些浮层的挂载节点上，所以这里只放浮层里也该生效的：
// 字体、透明底、深浅、语义变量与动效变量。高度、内边距这类版式不能放：挂载节点是贴在 body 上、
// z-index 很高的绝对定位层，带上 `height: 100%` 就会盖住整个窗口、吞掉点击
const useStyles = makeStyles({
  root: {
    // 背景由宿主材质或独立背景层绘制，覆盖 FluentProvider 的缺省底色后才能透出
    backgroundColor: 'transparent',
    fontFamily: tokens.fontFamilyBase,
    ...roleProperties(ROLE_VALUES),
    ...MOTION_VARIABLES,
    '--surface-stroke': tokens.colorNeutralStroke2,
    '--reading-stroke': tokens.colorNeutralStrokeAlpha,
    // 浮在内容上的胶囊与显示屏，上沿的一线高光；浅色底上白色高光几乎看不见，不另分档
    '--edge-highlight': `color-mix(in srgb, ${tokens.colorNeutralForegroundStaticInverted} 10%, transparent)`,
    '--reading-edge-filter': 'none',
    '--reading-shadow': `${tokens.shadow4}, ${tokens.shadow8}`,
    '--surface-filter': 'none',
    '--capsule-filter': 'none',
    '--capsule-grain': '0',
    '--surface-grain': '0',
    '& *': SCROLLBAR_STYLES,
  },
  // 表单控件这类由浏览器自绘的部分跟着深浅走
  // 不可定位的进度线：浅色底上要比深色档的缺省值实
  light: { colorScheme: 'light', '--disabled-line-opacity': '0.55' },
  dark: { colorScheme: 'dark', ...roleProperties(DARK_SCHEME_ROLES) },
  reducedMotion: REDUCED_MOTION_VARIABLES,
  acrylicLight: roleProperties(ACRYLIC_ROLES.light),
  acrylicDark: roleProperties(ACRYLIC_ROLES.dark),
  solid: roleProperties({
    'bg-app': 'transparent',
    'bg-pane': tokens.colorNeutralBackgroundAlpha2,
  }),
  drawn: {
    ...roleProperties({
      'bg-app': 'transparent',
      'bg-pane': tokens.colorNeutralBackgroundAlpha2,
      'bg-surface': tokens.colorNeutralBackground1,
      'text-muted': tokens.colorNeutralForeground3,
    }),
    '--surface-stroke': 'transparent',
  },
  drawnDark: roleProperties({
    'bg-surface': `color-mix(in srgb, ${tokens.colorNeutralForeground1} 3%, ${tokens.colorNeutralBackground1})`,
    'bg-panel-overlay': tokens.colorNeutralBackground3,
  }),
});

export interface ThemeRootProps {
  children?: ReactNode;
}

/**
 * 系统材质本身的大致颜色。材质由宿主画，页面读不到，实际颜色随桌面与窗口是否聚焦浮动：
 * 深色 Acrylic 实测聚焦约 114、失焦约 84，取靠近聚焦的一档
 * 垫底用它，半透明的面模糊后与旁边直接叠在材质上的同一个面颜色一致；用面自己的底色会显出一条更实的色带
 */
function materialColor(theme: Theme, scheme: ColorScheme, material: BackdropEffect | null): string {
  if (scheme === 'light')
    return material === 'mica-alt' ? theme.colorNeutralBackground6 : theme.colorNeutralBackground3;
  if (material === 'acrylic') return theme.colorNeutralStroke1Selected;
  return material === 'mica-alt' ? theme.colorNeutralBackground4 : theme.colorNeutralBackground2;
}

const BLUR_BED_ID = 'blur-bed';

/** 接在背景模糊后面的滤镜：把模糊的结果合到不透明的 `color` 上。用处见 `CAPSULE_WINDOW_FILTER` */
function BlurBed({ color }: { readonly color: string }) {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden>
      <filter id={BLUR_BED_ID} x="0" y="0" width="1" height="1" colorInterpolationFilters="sRGB">
        <feFlood floodColor={color} result="bed" />
        <feMerge>
          <feMergeNode in="bed" />
          <feMergeNode in="SourceGraphic" />
        </feMerge>
      </filter>
    </svg>
  );
}

/**
 * 主题根：按系统深浅选档，挂上语义变量与动效变量，并按宿主实际用的材质调底色浓度
 * 页面语言跟着界面语言走：读屏按它选发音，中日韩文字按它选字形
 */
export function ThemeRoot({ children }: ThemeRootProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  useScrollbarActivity(rootRef);
  const store = useStore();
  useEffect(() => watchPress(document, () => store.get(reducedMotionAtom)), [store]);
  useEffect(() => watchTooltipPress(document), []);
  const panelScope = `panel-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const ramp = useAtomValueRawSync(accentRampAtom);
  const scheme = useAtomValueRawSync(colorSchemeAtom);
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const material = useAtomValueRawSync(materialAtom);
  const acrylic = material === 'acrylic';
  const source = useAtomValueRawSync(backgroundSourceAtom);
  const { drawn, themed, tone, tint, saturation, panelBackground, menuBackground } =
    useAtomValueRawSync(windowSurfaceAtom);
  const themeTint = useAtomValueRawSync(themeBackgroundTintAtom);
  const font = useAtomValueRawSync(fontChoiceAtom);
  const surfaceTint = useAtomValueRawSync(surfaceTintAtom);
  const { content, blur } = useAtomValueRawSync(backgroundParametersAtom);
  const appearance = useAtomValueRawSync(backgroundAppearanceAtom);
  const capsuleBlur = useAtomValueRawSync(capsuleBlurAtom);
  const transparent = useAtomValueRawSync(windowTransparentAtom);
  const locale = useAtomValueRawSync(localeAtom).active;
  const styles = useStyles();
  usePressedFills();
  const theme = useMemo(() => {
    const next = createTheme(scheme, ramp);
    next.fontFamilyBase = fontStack(font);
    if (drawn || themed) {
      const neutral =
        scheme === 'dark' ? next.colorNeutralBackground4 : next.colorNeutralBackground2;
      const surface = tintedSurface(neutral, tone, scheme, { tint, saturation });
      next.colorNeutralBackgroundAlpha2 = `color-mix(in srgb, ${surface} ${content}%, transparent)`;
    }
    return next;
  }, [scheme, ramp, drawn, themed, content, tone, tint, saturation, font]);
  // 盖在场景上的迷你窗口（浏览面板）用：内容卡是不透明的阅读面，深色取 Background4；外框深色取窗口底的
  // Background2，平时是不太透的亚克力，透出场景又不抢内容，性能降级或减弱透明度时回到不透明实底。层次与染色同主窗，
  // 单一中性灰会在饱和的背景上发脏。浅色沿用覆盖面板的实底，不做亚克力
  const solidTint = (neutral: string) =>
    surfaceTint.panels ? tintedSurface(neutral, tone, scheme, { tint, saturation }) : neutral;
  const frameSolid = scheme === 'dark' ? solidTint(theme.colorNeutralBackground2) : panelBackground;
  const cardSolid =
    scheme === 'dark' ? solidTint(theme.colorNeutralBackground4) : theme.colorNeutralBackground1;
  const frameAcrylic =
    scheme === 'dark' ? capsuleTint(frameSolid, FRAME_ACRYLIC_PERCENT) : frameSolid;
  const frameFilter = scheme === 'dark' ? CAPSULE_FILTER : 'none';
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  // 样式表里的循环动画与滚动动画没有时长可缩，按这个属性停下
  useLayoutEffect(() => {
    document.documentElement.toggleAttribute('data-reduced-motion', reduced);
  }, [reduced]);
  const className = mergeClasses(
    panelScope,
    styles.root,
    scheme === 'dark' ? styles.dark : styles.light,
    reduced && styles.reducedMotion,
    acrylic && (scheme === 'dark' ? styles.acrylicDark : styles.acrylicLight),
    themed && styles.solid,
    drawn && styles.drawn,
    drawn && scheme === 'dark' && styles.drawnDark,
  );
  const windowMenu = useMemo(
    () => ({ theme, className, background: menuBackground, panelBackground }),
    [theme, className, menuBackground, panelBackground],
  );
  const menuFont = menuFontStack(font);
  const style: CSSProperties & Record<`--${string}`, string | number> = {
    isolation: 'isolate',
    '--menu-font-family': menuFont,
  };
  // 背景本身已足够平滑时不加滤镜：再模糊一层看不出差别，而带 `backdrop-filter` 的半透明面在 Chromium
  // 局部重绘时会被叠画两次，菜单、浮层一展开，旁边的面板就闪
  const smooth = themed || source === 'palette' || blur >= 2 * appearance.surfaceBlur;
  const surfaceFilter = smooth ? 'none' : `blur(${appearance.surfaceBlur}px) saturate(1.1)`;
  if (capsuleBlur) {
    style['--bg-player-overlay'] = capsuleTint(theme.colorNeutralBackground1);
    style['--bg-capsule'] = capsuleTint(theme.colorNeutralBackground1, CAPSULE_BODY_TINT_PERCENT);
    style['--capsule-body-percent'] = `${CAPSULE_BODY_TINT_PERCENT}%`;
    // 播放栏关了取色时悬浮栏改用条栏的浅着色（`useCapsuleTint`）
    style['--bg-capsule-bar'] = CAPSULE_BAR_TINT;
    style['--capsule-grain'] = CAPSULE_GRAIN;
  }
  if (drawn || themed) {
    style['--surface-filter'] = surfaceFilter;
    style['--surface-grain'] = appearance.grain / 100;
  }
  style['--reading-edge-filter'] =
    scheme === 'dark' ? 'blur(6px) saturate(1.25) brightness(1.35)' : 'blur(6px)';
  return (
    <FluentProvider ref={rootRef} theme={theme} className={className} style={style}>
      {/* Portal 复制类名而不复制行内变量；挂在 Portal 里的面要用的变量写在这条作用域规则里 */}
      <style>{`.${panelScope}.${panelScope} { --bg-panel-overlay: ${panelBackground}; --bg-frame-solid: ${frameSolid}; --bg-frame-acrylic: ${frameAcrylic}; --acrylic-filter: ${frameFilter}; --bg-card-solid: ${cardSolid}; --menu-font-family: ${menuFont};${transparent ? ` --blur-bed: url(#${BLUR_BED_ID});` : ''}${capsuleBlur ? ` --capsule-filter: ${CAPSULE_WINDOW_FILTER};` : ''} }\n${SCROLLBAR_CSS_RULES}`}</style>
      {reduced && <style>{REDUCED_FLUENT_CSS}</style>}
      {transparent && <BlurBed color={materialColor(theme, scheme, material)} />}
      <WindowBackground
        solidColor={tintedSurface(tokens.colorNeutralBackground2, tone, scheme, {
          tint: themeTint,
          saturation: 100,
        })}
      />
      {/* MessageBar 经 useAnnounce 播报，要有这个播报器才生效 */}
      <AriaLiveAnnouncer>
        <PanelBackgroundContext value={panelBackground}>
          <MenuBackgroundContext value={menuBackground}>
            <WindowMenuThemeContext value={windowMenu}>
              <MotionBehaviourProvider value={reduced ? 'skip' : 'default'}>
                {children}
              </MotionBehaviourProvider>
            </WindowMenuThemeContext>
            <TextTips />
          </MenuBackgroundContext>
        </PanelBackgroundContext>
      </AriaLiveAnnouncer>
    </FluentProvider>
  );
}
