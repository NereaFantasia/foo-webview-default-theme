import {
  blueFromArgb,
  greenFromArgb,
  Hct,
  linearized,
  redFromArgb,
} from '@material/material-color-utilities';
import { coverAccentOf, type CoverProfile, type CoverSeed } from '../theme/coverPalette.ts';
import type { ColorScheme } from '../theme/themes.ts';

/** 一盏灯照在墙上的光：中心的亮度，以及灯离墙的距离（以封面边长为 1），越远铺得越开 */
interface Pool {
  readonly level: number;
  readonly height: number;
}

interface Look {
  /** 亮芯、铺开的光与环境光，三者同心。环境光托起封面四周，投影才看得出来 */
  readonly pools: readonly Pool[];
  /** 光的彩度为 `base + gain × 封面彩度`，不超过 `max`，再收进明度 `tone` 的色域 */
  readonly chroma: { readonly base: number; readonly gain: number; readonly max: number };
  readonly tone: number;
}

const LOOKS: Readonly<Record<ColorScheme, Look>> = {
  dark: {
    pools: [
      { level: 0.3, height: 0.3 },
      { level: 0.66, height: 0.5 },
      { level: 0.11, height: 1.5 },
    ],
    chroma: { base: 18, gain: 1.35, max: 90 },
    tone: 39,
  },
  light: {
    pools: [
      { level: 0.3, height: 0.36 },
      { level: 0.7, height: 0.7 },
      { level: 0.11, height: 1.5 },
    ],
    chroma: { base: 14, gain: 1.15, max: 80 },
    tone: 84,
  },
};

/** 照到多远为止（以封面边长为 1），与 `CoverGlow.module.css` 里光层的半边长一致 */
const REACH = 4;
/** 渐变的取点数，靠近灯处取得密。曲线由折线近似，取点过少会显出折痕 */
const STOPS = 36;

/** 低于此彩度的封面视为黑白，光保持中性，不补颜色 */
const GRAY_CHROMA = 5;
/**
 * 封面整体的平均彩度达到 `full` 时，光的彩度不打折；越接近黑白，光越淡，最低到 `least` 倍。
 * 大片米白里的少量彩色不至于染出一整片浓光
 */
const COLORFUL = { full: 9, least: 0.5 };
/** 黄色的色相与影响范围（度）。黄色压暗后呈橄榄绿，深色模式下转向琥珀 */
const YELLOW = { hue: 97, width: 20, turn: 22 };

/** 封面整体有多彩，0 到 1，按面积最大的几种颜色估算。没有这项数据时为 1 */
function colorfulness({ palette }: CoverProfile): number {
  const area = palette?.reduce((sum, swatch) => sum + swatch.population, 0);
  if (!palette || !area) return 1;
  const mean = palette.reduce((sum, { color, population }) => sum + color.chroma * population, 0);
  return Math.min(1, Math.max(COLORFUL.least, mean / area / COLORFUL.full));
}

/** 光的颜色，色域内最接近的一个 */
function lampColor({ hue, chroma }: CoverSeed, scheme: ColorScheme, colorful: number): Hct {
  const { chroma: scale, tone } = LOOKS[scheme];
  const vivid =
    chroma < GRAY_CHROMA
      ? chroma
      : Math.min(scale.max, scale.base + chroma * scale.gain) * colorful;
  const gap = Math.abs(((hue - YELLOW.hue + 540) % 360) - 180);
  const amber = scheme === 'dark' ? YELLOW.turn * Math.exp(-((gap / YELLOW.width) ** 2)) : 0;
  return Hct.from(hue - amber, vivid, tone);
}

/** 同色相下另一明度的 sRGB 三通道，0 到 1 */
function channels(color: Hct, tone: number, gain = 1): number[] {
  const argb = Hct.from(color.hue, color.chroma * gain, tone).toInt();
  return [redFromArgb(argb), greenFromArgb(argb), blueFromArgb(argb)].map((value) => value / 255);
}

/** 线性光转 sRGB。取色库里的同类函数取整到 8 位，渐变会显出色阶 */
function encoded(value: number): number {
  return value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
}

function css(color: readonly number[], alpha: number): string {
  return `color(srgb ${color.map((value) => value.toFixed(6)).join(' ')} / ${alpha.toFixed(6)})`;
}

/** 深色页面上是自发光：在线性光里求亮度并向上收敛，亮处自然偏浅。再亮，压在光上的图标键就看不清 */
function emitted(color: Hct): (level: number) => string {
  const linear = channels(color, 46).map((value) => linearized(value * 255) / 100);
  return (level) => {
    const light = linear.map((value) => encoded(1 - Math.exp(-1.45 * value * level)));
    const alpha = Math.max(...light, 1e-4);
    return css(
      light.map((value) => value / alpha),
      alpha,
    );
  };
}

/** 浅色页面不能更亮，光表现为染色，越近越浓 */
function tinted(color: Hct): (level: number) => string {
  const near = channels(color, 74, 1.25);
  const far = channels(color, 82, 1.1);
  return (level) =>
    css(
      far.map((value, index) => value + (near[index]! - value) * Math.min(1, level)),
      1 - Math.exp(-0.95 * level),
    );
}

/**
 * 藏在封面背后的一盏灯照在页面上的光，返回 CSS `background` 的值：以灯为圆心的渐变，在边缘降到全透明。
 * 亮度按贴墙的点光源计算，离灯 r、灯离墙 h 处为 (1 + r²/h²)^-1.5。
 * 几处光合成一层渐变：各画一层时每层分别取整，浅色模式下会显出圈纹
 */
export function lampLight(profile: CoverProfile, scheme: ColorScheme): string | null {
  const seed = coverAccentOf(profile);
  if (!seed) return null;
  const color = lampColor(seed, scheme, colorfulness(profile));
  const paint = scheme === 'dark' ? emitted(color) : tinted(color);
  const level = (distance: number) =>
    LOOKS[scheme].pools.reduce(
      (sum, pool) => sum + pool.level * (1 + (distance / pool.height) ** 2) ** -1.5,
      0,
    );
  const stops = Array.from({ length: STOPS + 1 }, (_, index) => {
    const at = (index / STOPS) ** 2;
    const light = (level(at * REACH) - level(REACH)) * (1 - at ** 4);
    return `${paint(Math.max(0, light))} ${(100 * at).toFixed(3)}%`;
  });
  return `radial-gradient(closest-side, ${stops.join(', ')})`;
}
