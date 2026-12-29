import {
  createDarkTheme,
  createLightTheme,
  type BrandVariants,
  type Theme,
} from '@fluentui/react-components';
import { tealBrand } from './brand.ts';

export type ColorScheme = 'light' | 'dark';

/** 按 ramp 生成一份主题，每次都是新对象，调用方可以改它 */
export function createTheme(scheme: ColorScheme, ramp: BrandVariants): Theme {
  if (scheme === 'dark') return createDarkTheme(ramp);
  const theme = createLightTheme(ramp);
  // Fluent 浅色档的禁用字色是实色浅灰，半透明的菜单与面板底色偏暗时，字与底几乎同亮度。带透明度的前景色随底色变化
  theme.colorNeutralForegroundDisabled = `color-mix(in srgb, ${theme.colorNeutralForeground1} 45%, transparent)`;
  return theme;
}

/** 两档主题都由同一条青绿 ramp 生成；深浅跟随系统，按 `colorSchemeAtom` 选档 */
export const lightTheme: Theme = createTheme('light', tealBrand);
export const darkTheme: Theme = createTheme('dark', tealBrand);

export function themeFor(scheme: ColorScheme): Theme {
  return scheme === 'dark' ? darkTheme : lightTheme;
}

/**
 * 按指定的品牌 ramp 现生成一份主题，与主窗口跟随强调色的主题同源；每次都是新对象，调用方可以改它。
 * ramp 就是缺省的青绿时直接给 `themeFor` 的那一份，与它引用相同
 */
export function themeWithRamp(scheme: ColorScheme, ramp: BrandVariants): Theme {
  return ramp === tealBrand ? themeFor(scheme) : createTheme(scheme, ramp);
}
