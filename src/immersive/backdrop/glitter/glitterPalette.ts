import type { CoverProfile, CoverTone } from '../../../theme/coverPalette.ts';
import { oklchOf, rgbOf, type Oklch, type Rgb } from './oklch.ts';

/** 「流动亮片」对应一张封面的配色 */
export interface GlitterPaints {
  /** 依次为主色的暗部与亮部，以及三种辅色 */
  readonly pigments: readonly [Rgb, Rgb, Rgb, Rgb, Rgb];
  /** 三种辅色的阈值，着色器中噪声高于阈值的区域使用该颜色，见 `cutFor` */
  readonly cuts: readonly [number, number, number];
  /** 未被颜料覆盖处的底色 */
  readonly base: Rgb;
  /** 色块边缘的描边颜色 */
  readonly rim: Rgb;
  /** 多数闪光亮片的颜色，取自主色 */
  readonly glint: Rgb;
  /** 其余闪光亮片的颜色，取自面积最大的彩色辅色；没有时与 `glint` 相同 */
  readonly ember: Rgb;
}

/** 封面中的一种颜色；`weight` 是面积乘以可辨认程度 */
interface Shade extends Oklch {
  readonly weight: number;
}
/** 辅色，`area` 是它占颜料面积的比例 */
interface Island extends Oklch {
  readonly area: number;
}

const RAD = Math.PI / 180;
/** 明度低于 `dark` 的颜色难以辨认色相，不计入；达到 `clear` 时完全计入 */
const SEEN = { dark: 0.14, clear: 0.26 };
/**
 * 中间调能分辨较淡的颜色。接近黑色或白色时，提高饱和度（彩度除以明度）门槛，
 * 避免将阴影中的偏色或米白纸色铺成独立色块
 */
const GRAY = {
  chroma: 0.035,
  saturation: 0.07,
  deep: 0.2,
  paper: 0.1,
  dark: 0.3,
  mid: 0.45,
  light: 0.68,
  white: 0.85,
};
/** 同一色相的可辨认面积低于此比例时，不用于色块与闪光，避免放大零星杂色 */
const MIN_HUE_SHARE = 0.005;
/** 黑白灰占主导时对彩色辅色的补偿倍率。露出的底色会降低彩色在画面中的占比 */
const HUE_WEIGHT = 1.8;
/** 黑白灰的饱和度放大倍数与上限。大片浅色的偏色在封面上看得出来，压暗后需要加强 */
const CAST = { boost: 1.8, most: 0.085 };
/**
 * 未被颜料覆盖处约占画面的一半，明度跟随封面的平均明度，由 `dark` 到 `light`；平均明度在 `from` 到 `to` 之间过渡。
 * 主色与中性色的暗部（明度低于 `deep`）超过 `share` 时，取其色调，避免少量深色点缀染满背景
 */
const GROUND = { dark: 0.2, light: 0.36, from: 0.45, to: 0.9, deep: 0.42, share: 0.12 };
/** 没有明显彩色的封面取强调色的饱和度（彩度除以明度），放大 `boost` 倍，不超过 `most` */
const TINT = { boost: 1.25, most: 0.09 };
/** 色相差小于此角度的彩色合并为一种，度 */
const SAME_HUE = 30;
/** 旧档案未记录强调色的面积时，按此比例计入 */
const ACCENT_WEIGHT = 0.02;
/** 占比低于 `small` 的色块最多放大到 `lift` 倍。辅色合计不超过颜料面积的 `total` */
const ISLANDS = { small: 0.05, lift: 3, total: 0.62 };
/** 颜料与封面饱和度的比例。背景较暗，略微提高后看起来与封面相当 */
const VIVID = 1.2;
/** 颜料彩度的上限 */
const RICHEST = 0.17;
/** 噪声始终低于此阈值，表示不使用该辅色 */
const NEVER = 2;
/** 入场暗调相对封面底色的亮度。亮片受光照与压暗影响，画面比颜料暗，因此取值较高，使两者衔接 */
const NIGHT = { ground: 0.6, flake: 1.15 };

const clamp = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value));
const hueGap = (a: number, b: number): number => Math.abs(((a - b + 540) % 360) - 180);

/**
 * 使第 `index` 种辅色占比为 `area` 的阈值。第一种使用颜料图中较粗的噪声，后两种使用较细的噪声，色块更小更密。
 * 系数由颜料图稳定后的实际分布拟合，适用范围为 0.03 到 0.35。更大的色块以 0.5 估算噪声中值，插值至两色等分
 */
function cutFor(index: number, area: number): number {
  const end = 0.35;
  const fit = Math.min(area, end);
  const cut = index === 0 ? 1 - 0.607 * fit ** 0.433 : 1 - 0.623 * fit ** 0.336;
  return cut + (0.5 - cut) * clamp((area - end) / (0.5 - end), 0, 1);
}

function paint(lightness: number, chroma: number, hue: number): Rgb {
  // 低明度的黄色在视觉上偏绿，因此明度越低，色相越偏向橙色
  const yellow = hue > 78 && hue < 125 && chroma > 0.02;
  const shift = yellow ? Math.min(hue - 74, Math.max(0, 0.8 - lightness) * 60) : 0;
  return rgbOf({ lightness, chroma, hue: hue - shift });
}

function shadesOf(profile: CoverProfile): Shade[] {
  const palette = [...(profile.palette ?? []), ...(profile.paletteTail ?? [])];
  const total = palette.reduce((sum, one) => sum + one.population, 0) || 1;
  const listed = palette.map(({ color, population }) => {
    const shade = oklchOf(color.argb);
    const seen = clamp((shade.lightness - SEEN.dark) / (SEEN.clear - SEEN.dark), 0, 1);
    return { ...shade, weight: (population / total) * seen };
  });
  const accents = [profile.accent, ...profile.secondary]
    .filter((color) => color !== null)
    .filter((color) => !palette.some((one) => one.color.argb === color.argb))
    .map((color) => ({ ...oklchOf(color.argb), weight: ACCENT_WEIGHT }));
  return [...listed, ...accents].filter((one) => one.weight > 0);
}

/** 相近颜色的平均值。明度按面积加权，色相与彩度另按彩度加权，避免低彩度颜色影响结果 */
function average(shades: readonly Shade[]): Shade {
  let [weight, lightness, vivid, chroma, x, y] = [0, 0, 0, 0, 0, 0];
  for (const one of shades) {
    const pull = one.weight * one.chroma;
    weight += one.weight;
    lightness += one.weight * one.lightness;
    vivid += pull;
    chroma += pull * one.chroma;
    x += pull * Math.cos(one.hue * RAD);
    y += pull * Math.sin(one.hue * RAD);
  }
  return {
    weight,
    lightness: weight > 0 ? lightness / weight : 0,
    chroma: vivid > 0 ? chroma / vivid : 0,
    hue: (Math.atan2(y, x) / RAD + 360) % 360,
  };
}

/** 将彩色按色相合并，按面积与彩度由高到低排列 */
function huesOf(shades: readonly Shade[]): Shade[] {
  const groups: Shade[][] = [];
  const strongest = [...shades].sort((a, b) => b.weight * b.chroma - a.weight * a.chroma);
  for (const one of strongest) {
    const near = groups.find((group) => hueGap(average(group).hue, one.hue) < SAME_HUE);
    if (near) near.push(one);
    else groups.push([one]);
  }
  return groups
    .map(average)
    .filter((one) => one.weight >= MIN_HUE_SHARE)
    .sort((a, b) => b.weight - a.weight || b.chroma - a.chroma);
}

/** 黑白灰合为一种。各自的色调相互抵消，只保留整体的偏色 */
function grayOf(shades: readonly Shade[]): Shade {
  const mean = average(shades);
  let [x, y] = [0, 0];
  for (const { weight, chroma, hue } of shades) {
    x += weight * chroma * Math.cos(hue * RAD);
    y += weight * chroma * Math.sin(hue * RAD);
  }
  const chroma = mean.weight > 0 ? Math.hypot(x, y) / mean.weight : 0;
  return { ...mean, chroma: Math.min(chroma * CAST.boost, CAST.most * mean.lightness) };
}

/** 看起来是否属于黑白灰，见 `GRAY` */
function pale({ lightness, chroma }: Oklch): boolean {
  const dark = clamp((GRAY.mid - lightness) / (GRAY.mid - GRAY.dark), 0, 1);
  const light = clamp((lightness - GRAY.light) / (GRAY.white - GRAY.light), 0, 1);
  const least =
    GRAY.saturation + (GRAY.deep - GRAY.saturation) * dark + (GRAY.paper - GRAY.saturation) * light;
  return chroma < GRAY.chroma || chroma / lightness < least;
}

/** 封面中的颜色按明度 `lightness` 作为颜料时的取值。饱和度跟随封面，浅色压暗后不会变成另一种颜色 */
const toned = (one: Shade, lightness: number, vivid = VIVID): Oklch => ({
  lightness,
  chroma: Math.min((one.chroma / one.lightness) * lightness * vivid, RICHEST),
  hue: one.hue,
});

/** 主色以外面积最大的三种颜色，面积按它们与主色在封面中的比例分配 */
function islandsOf(main: Shade, others: readonly Shade[], gray: Shade): Island[] {
  const largest = [...others].sort((a, b) => b.weight - a.weight).slice(0, 3);
  const all = main.weight + largest.reduce((sum, one) => sum + one.weight, 0);
  const weights = largest.map(({ weight }) => {
    const share = weight / all;
    // 两色面积接近时不再放大辅色。小色块的增幅随面积递减，保留它们之间的大小差异
    const boost = main === gray ? 1 + (HUE_WEIGHT - 1) * (1 - weight / main.weight) : 1;
    const small = Math.max(0, 1 - share / ISLANDS.small);
    return weight * (boost + (ISLANDS.lift - boost) * small ** 2);
  });
  const sum = weights.reduce((total, weight) => total + weight, 0);
  const total = Math.max(main.weight + sum, sum / ISLANDS.total);
  return largest.map((one, index) => {
    const area = weights[index] / total;
    if (one === gray) return { ...toned(one, clamp(one.lightness, 0.5, 0.72)), area };
    const tone = toned(one, clamp(one.lightness, 0.42, 0.66), 1);
    return { ...tone, chroma: Math.min(tone.chroma, one.chroma), area };
  });
}

/** 没有明显彩色时只沿用整体偏色，避免让面积不足的鲜艳强调色染满背景 */
function neutralPaints(accent: CoverTone | null): GlitterPaints {
  const tint = accent && oklchOf(accent.argb);
  const { lightness, chroma, hue } =
    tint && tint.lightness > SEEN.dark && pale(tint) ? tint : { lightness: 1, chroma: 0, hue: 0 };
  const saturation = Math.min((chroma / lightness) * TINT.boost, TINT.most);
  const tone = (value: number): Rgb => paint(value, value * saturation, hue);
  return {
    pigments: [tone(0.36), tone(0.52), tone(0.66), tone(0.8), tone(0.8)],
    cuts: [cutFor(0, 0.16), cutFor(1, 0.08), NEVER],
    base: tone(0.2),
    rim: tone(0.42),
    glint: tone(0.88),
    ember: tone(0.88),
  };
}

/** 由封面的取色档案生成配色；没有封面时传入 `null`，返回无彩色的配色 */
export function glitterPaints(profile: CoverProfile | null): GlitterPaints {
  const shades = profile ? shadesOf(profile) : [];
  const hues = huesOf(shades.filter((one) => !pale(one)));
  const [first] = hues;
  if (!first) return neutralPaints(profile?.accent ?? null);
  const gray = grayOf(shades.filter(pale));
  const main = gray.weight > first.weight ? gray : first;
  const others = [...hues, gray].filter((one) => one !== main && one.weight > 0);
  const islands = islandsOf(main, others, gray);
  // 封面只有一种颜色时，以更亮的主色作为辅色，增加明暗层次
  if (islands.length === 0) islands.push({ ...toned(main, 0.64, 1), area: 0.12 });
  const [, second, third] = islands;
  const color = ({ lightness, chroma, hue }: Oklch): Rgb => paint(lightness, chroma, hue);
  const island = (index: number): Rgb => color(islands[index] ?? toned(main, 0.5));
  const cut = (index: number): number => {
    const one = islands[index];
    if (!one) return NEVER;
    // 后两种盖在第一种上面，第一种按被盖住的比例放大
    const covered = index === 0 ? (second?.area ?? 0) + (third?.area ?? 0) : 0;
    return cutFor(index, one.area / (1 - covered));
  };
  const accent = others.filter((one) => one !== gray).sort((a, b) => b.weight - a.weight)[0];
  const spark = (one: Shade): Rgb => {
    const tone = toned(one, 0.84, 0.8);
    return color({ ...tone, chroma: Math.min(tone.chroma, 0.09) });
  };
  const { lightness } = main;
  const whole = average(shades);
  const deep = shades.filter(
    (one) =>
      one.lightness < GROUND.deep &&
      (pale(one) || (main !== gray && hueGap(one.hue, main.hue) < SAME_HUE)),
  );
  const shadow = average(deep);
  const light = clamp((whole.lightness - GROUND.from) / (GROUND.to - GROUND.from), 0, 1);
  const ground = shadow.weight > whole.weight * GROUND.share ? shadow : main;
  const base = toned(ground, GROUND.dark + (GROUND.light - GROUND.dark) * light, 1);
  const [dark, bright] =
    main === gray
      ? [clamp(lightness * 0.5, 0.3, 0.44), clamp(lightness * 0.72, 0.46, 0.66)]
      : [clamp(lightness * 0.8, 0.3, 0.42), clamp(lightness * 1.15, 0.48, 0.6)];
  return {
    pigments: [
      color(toned(main, dark)),
      color(toned(main, bright)),
      island(0),
      island(1),
      island(2),
    ],
    cuts: [cut(0), cut(1), cut(2)],
    base: color({ ...base, chroma: Math.min(base.chroma, 0.06) }),
    rim: color(toned(main, 0.42, 1)),
    glint: spark(main),
    ember: spark(accent ?? main),
  };
}

const dim = ([r, g, b]: Rgb, by: number): Rgb => [r * by, g * by, b * by];

/** 渲染器出现之前铺底的颜色，取封面底色的暗调 */
export const glitterGround = ({ base }: GlitterPaints): Rgb => dim(base, NIGHT.ground);

/** 入场时亮片正面的配色：整片接近 `glitterGround`，只留很弱的明暗，亮片由此翻到封面的颜色 */
export function glitterNight({ base, cuts }: GlitterPaints): GlitterPaints {
  const night = dim(base, NIGHT.flake);
  return {
    pigments: [dim(night, 0.8), dim(night, 1.2), night, night, night],
    cuts,
    base: night,
    rim: night,
    glint: night,
    ember: night,
  };
}
