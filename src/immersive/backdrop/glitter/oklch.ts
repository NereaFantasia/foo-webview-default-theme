/** 线性 RGB，每个通道 0 到 1 */
export type Rgb = readonly [number, number, number];

/**
 * OKLCh 颜色：明度 0 到 1，彩度约 0 到 0.3，色相角（度）
 *
 * 调整明度时视觉色相保持稳定；HCT 的蓝色提亮后偏紫，大面积使用时差异明显
 */
export interface Oklch {
  readonly lightness: number;
  readonly chroma: number;
  readonly hue: number;
}

const RAD = Math.PI / 180;

/** `argb` 是 0xAARRGGBB 格式的 sRGB 颜色，忽略透明度 */
export function oklchOf(argb: number): Oklch {
  const linear = (shift: number): number => {
    const value = ((argb >> shift) & 255) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = [linear(16), linear(8), linear(0)];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const x = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const y = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return {
    lightness: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    chroma: Math.hypot(x, y),
    hue: (Math.atan2(y, x) / RAD + 360) % 360,
  };
}

/** 换算为线性 RGB；超出 sRGB 色域时降低彩度，明度与色相不变 */
export function rgbOf({ lightness, chroma, hue }: Oklch): Rgb {
  for (let c = chroma; c > 0.001; c *= 0.94) {
    const x = c * Math.cos(hue * RAD);
    const y = c * Math.sin(hue * RAD);
    const l = (lightness + 0.3963377774 * x + 0.2158037573 * y) ** 3;
    const m = (lightness - 0.1055613458 * x - 0.0638541728 * y) ** 3;
    const s = (lightness - 0.0894841775 * x - 1.291485548 * y) ** 3;
    const r = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
    const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
    const b = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
    if (Math.min(r, g, b) > -0.0005 && Math.max(r, g, b) < 1.0005) {
      return [Math.max(0, r), Math.max(0, g), Math.max(0, b)];
    }
  }
  const gray = lightness ** 3;
  return [gray, gray, gray];
}
