import { Hct, hexFromArgb } from '@material/material-color-utilities';
import type { CoverTone } from './coverPalette.ts';
import type { ColorScheme } from './themes.ts';

/** 彩度低于它的封面没有可用的色相，与 `tintedSurface` 的判断一致 */
export const TINT_CHROMA_MIN = 8;

export type TintVariables = Readonly<Record<`--${string}`, string>>;

export interface TintPalette {
  /** 胶囊的底 */
  readonly surface: string;
  /** 嵌在胶囊里的 LCD 显示屏的底，比胶囊更亮一档，像显示屏的背光 */
  readonly nested: string;
  /** 直接放在窗口背景上的 LCD 显示屏的底 */
  readonly free: string;
  readonly primary: string;
  readonly secondary: string;
  readonly muted: string;
  readonly icon: string;
}

function hex(hue: number, chroma: number, tone: number): string {
  return hexFromArgb(Hct.from(hue, chroma, tone).toInt());
}

function mix(color: string, percent: number): string {
  return `color-mix(in srgb, ${color} ${percent}%, transparent)`;
}

/** 黄到黄绿的色相在低亮度下发棕发浊，面色的彩度收到 16，其余色相到 28 */
function surfaceChroma(accent: CoverTone): number {
  return Math.min(accent.chroma, accent.hue >= 60 && accent.hue <= 130 ? 16 : 28);
}

/**
 * 同一色相取各用途的颜色，亮度按对比度定：深色档面 22、次要文字 80、弱化文字 74，浅色档面 93、次要文字 35、
 * 弱化文字 40，嵌入的显示屏比面更亮，文字在各种面上都不低于 4.5。深色档的弱化文字提到 74，
 * 是为了让嵌入的显示屏能亮到 29
 */
export function tintPalette(accent: CoverTone, scheme: ColorScheme): TintPalette {
  const { hue } = accent;
  const chroma = surfaceChroma(accent);
  if (scheme === 'dark') {
    return {
      surface: hex(hue, chroma, 22),
      nested: hex(hue, chroma, 29),
      free: hex(hue, chroma, 19),
      primary: hex(hue, 6, 96),
      secondary: hex(hue, 14, 80),
      muted: hex(hue, 12, 74),
      icon: hex(hue, 10, 88),
    };
  }
  return {
    surface: hex(hue, chroma, 93),
    nested: hex(hue, chroma, 98),
    free: hex(hue, chroma, 91),
    primary: hex(hue, 8, 10),
    secondary: hex(hue, 14, 35),
    muted: hex(hue, 12, 40),
    icon: hex(hue, 10, 28),
  };
}

/**
 * 胶囊与 LCD 的主题色变量，挂在胶囊根与标题栏的显示屏根上，子树里的文字、图标、线与状态底都跟着变。
 * 封面有色相：整体染成这一色相。没有色相（灰、白、黑封面，或关闭封面取色）：面与文字保持中性，强调色改用
 * 前景色；浅色档的未播轨道也改用前景色，白底上不再看不见
 */
export function playerTintVars(accent: CoverTone | null, scheme: ColorScheme): TintVariables {
  const dark = scheme === 'dark';
  if (!accent) {
    const text = 'var(--text-primary)';
    return {
      '--accent': text,
      '--bg-selected': mix(text, 14),
      '--cover-edge': mix(text, 12),
      '--lcd-bg-nested': dark
        ? mix('var(--colorNeutralForeground1)', 10)
        : mix('var(--colorNeutralBackground1)', 85),
      ...(scheme === 'light' ? { '--player-rail': mix(text, 18) } : {}),
    };
  }
  const color = tintPalette(accent, scheme);
  return {
    '--bg-player-overlay': color.surface,
    // 胶囊底的浓度沿用主题根给的（`--capsule-body-percent`），没给就是不透明
    '--bg-capsule': `color-mix(in srgb, ${color.surface} var(--capsule-body-percent, 100%), transparent)`,
    '--lcd-bg': mix(color.free, dark ? 40 : 45),
    '--lcd-bg-nested': mix(color.nested, 90),
    '--text-primary': color.primary,
    '--text-secondary': color.secondary,
    '--text-muted': color.muted,
    '--colorNeutralForeground1': color.primary,
    '--colorNeutralForeground2': color.icon,
    '--colorNeutralForeground3': color.secondary,
    '--colorNeutralForeground4': color.muted,
    '--line': mix(color.icon, 16),
    '--reading-stroke': mix(color.icon, 18),
    '--state-hover': mix(color.icon, dark ? 12 : 10),
    // 变量在声明的那一层取值：只换悬停色，按下色会停在主题根的那一份
    '--state-pressed': mix(color.icon, dark ? 12 : 10),
    '--player-rail': mix(color.primary, dark ? 26 : 18),
    '--cover-edge': mix(color.primary, 12),
  };
}
