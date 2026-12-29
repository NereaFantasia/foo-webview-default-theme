import {
  argbFromLinrgb,
  argbFromRgb,
  blueFromArgb,
  greenFromArgb,
  Hct,
  linearized,
  lstarFromArgb,
  QuantizerCelebi,
  redFromArgb,
  Score,
  yFromLstar,
} from '@material/material-color-utilities';

export interface CoverSeed {
  /** HCT 色相角（度） */
  hue: number;
  /** HCT 彩度，与 OKLCH 彩度不同 */
  chroma: number;
}

export interface CoverTone extends CoverSeed {
  readonly argb: number;
  readonly tone: number;
}

export interface CoverSwatch {
  readonly color: CoverTone;
  readonly population: number;
}

const PALETTE_SIZE = 16;
const QUANTIZED_COLORS = 64;

export interface CoverProfile {
  readonly accent: CoverTone | null;
  readonly dominant: CoverTone | null;
  readonly secondary: readonly CoverTone[];
  readonly gray: boolean;
  readonly pixelCount: number;
  /** 有效像素的 HCT 明度，范围为 0 到 100。没有有效像素时为 null */
  readonly lightness: { readonly min: number; readonly max: number; readonly mean: number } | null;
  /** 占比最大的颜色，按面积降序排列。早期保存的数据没有此项 */
  readonly palette?: readonly CoverSwatch[];
  /** 其余量化色，仅在内存中保留。按色相统计面积时，同一色相的多个小色块也要计入 */
  readonly paletteTail?: readonly CoverSwatch[];
}

/** 彩度为 0 的中灰，用作黑白封面的强调色 */
export const MONOCHROME_TONE: CoverTone = { hue: 0, chroma: 0, tone: 50, argb: 0xff777777 };

/** 跟随这张封面时使用的强调色，黑白封面为中性灰。没有封面、读取失败或图像完全透明时为 null，由调用方使用基础强调色 */
export function coverAccentOf(profile: CoverProfile | null): CoverTone | null {
  if (!profile || profile.pixelCount === 0) return null;
  return profile.accent ?? MONOCHROME_TONE;
}

function isTone(value: unknown): value is CoverTone {
  return (
    typeof value === 'object' &&
    value !== null &&
    'argb' in value &&
    typeof value.argb === 'number' &&
    Number.isInteger(value.argb) &&
    value.argb >= 0xff000000 &&
    value.argb <= 0xffffffff &&
    'hue' in value &&
    typeof value.hue === 'number' &&
    value.hue >= 0 &&
    value.hue <= 360 &&
    'chroma' in value &&
    typeof value.chroma === 'number' &&
    Number.isFinite(value.chroma) &&
    value.chroma >= 0 &&
    'tone' in value &&
    typeof value.tone === 'number' &&
    value.tone >= 0 &&
    value.tone <= 100
  );
}

export function isCoverProfile(value: unknown): value is CoverProfile {
  if (typeof value !== 'object' || value === null) return false;
  if (!('accent' in value) || (value.accent !== null && !isTone(value.accent))) return false;
  if (!('dominant' in value) || (value.dominant !== null && !isTone(value.dominant))) return false;
  if (
    !('secondary' in value) ||
    !Array.isArray(value.secondary) ||
    value.secondary.length > 3 ||
    !value.secondary.every(isTone)
  )
    return false;
  if (!('gray' in value) || typeof value.gray !== 'boolean') return false;
  if (
    !('pixelCount' in value) ||
    typeof value.pixelCount !== 'number' ||
    !Number.isInteger(value.pixelCount) ||
    value.pixelCount < 0 ||
    value.pixelCount > 4096
  )
    return false;
  if (!('lightness' in value)) return false;
  if ('paletteTail' in value && !('palette' in value)) return false;
  if ('palette' in value) {
    if (!Array.isArray(value.palette) || value.palette.length > PALETTE_SIZE) return false;
    const tail = 'paletteTail' in value ? value.paletteTail : [];
    if (!Array.isArray(tail) || tail.length > QUANTIZED_COLORS - PALETTE_SIZE) return false;
    if (tail.length && value.palette.length !== PALETTE_SIZE) return false;
    let population = 0;
    for (const swatch of [...value.palette, ...tail]) {
      if (
        typeof swatch !== 'object' ||
        swatch === null ||
        !('color' in swatch) ||
        !isTone(swatch.color) ||
        !('population' in swatch) ||
        typeof swatch.population !== 'number' ||
        !Number.isInteger(swatch.population) ||
        swatch.population <= 0
      )
        return false;
      population += swatch.population;
    }
    if (population > value.pixelCount) return false;
  }
  if (value.pixelCount === 0) {
    return (
      value.lightness === null &&
      value.dominant === null &&
      value.accent === null &&
      value.secondary.length === 0 &&
      value.gray
    );
  }
  const stats = value.lightness;
  return (
    value.dominant !== null &&
    typeof stats === 'object' &&
    stats !== null &&
    'min' in stats &&
    typeof stats.min === 'number' &&
    'max' in stats &&
    typeof stats.max === 'number' &&
    'mean' in stats &&
    typeof stats.mean === 'number' &&
    stats.min >= 0 &&
    stats.max <= 100 &&
    stats.mean >= stats.min &&
    stats.mean <= stats.max
  );
}

function toneOf(argb: number): CoverTone {
  const { hue, chroma, tone } = Hct.fromInt(argb);
  return { argb, hue, chroma, tone };
}

function eligible(color: number): boolean {
  const hct = Hct.fromInt(color);
  return hct.chroma >= 8 && hct.tone >= 5;
}

/** 彩色（彩度不低于 8）的面积低于此比例时改用后备排名。近白与灰色占多数时会左右按色相统计的面积，选出的颜色随取样变化 */
const SPARSE_BELOW = 0.3;
/** 后备排名的彩度下限，用于排除近白的纸色与压缩噪点 */
const SPARSE_CHROMA = 12;
/** 后备排名要求达到彩度下限的像素占有效像素的最低比例，避免将零星的彩色像素视为封面的颜色 */
const SPARSE_SHARE = 0.005;

/**
 * 彩色面积较小的封面（如白底或灰底上的小块彩色）的后备排名，只对彩度较高的颜色重新评分。
 * Score 按色相统计面积时计入近白与灰色，使白底封面上色相相近的低彩度颜色排在真正的彩色之前
 */
function sparseAccents(colors: Map<number, number>, total: number): CoverTone[] {
  const vivid = new Map(
    [...colors].filter(([color]) => {
      const hct = Hct.fromInt(color);
      return hct.chroma >= SPARSE_CHROMA && hct.tone >= 5;
    }),
  );
  let area = 0;
  for (const count of vivid.values()) area += count;
  if (area < total * SPARSE_SHARE) return [];
  return Score.score(vivid, { desired: 4, fallbackColorARGB: 0 })
    .filter((candidate) => candidate !== 0)
    .map(toneOf);
}

/** 整体色调换算到的明度，与换算后的彩度下限。下限用于排除带有轻微偏色的黑白封面 */
const CAST = { tone: 55, chroma: 6 };
/** 明度低于 `from` 的颜色难以辨认色相，不计入整体色调；达到 `to` 时完全计入。计入的面积不足 `share` 时不取色调 */
const CAST_VISIBLE = { from: 3, to: 12, share: 0.5 };

/**
 * 封面没有足够鲜明的颜色时，取整体的色调作为强调色，例如整体偏暖棕的近黑封面。
 * 低明度颜色的彩度数值偏低，因此先将各颜色保持色度不变换算到同一明度，再按面积平均。色相不一致的颜色会相互抵消。
 * 换算后彩度仍不足时返回 null
 */
function castAccent(colors: Map<number, number>, total: number): CoverTone | null {
  const { from, to, share } = CAST_VISIBLE;
  const target = yFromLstar(CAST.tone);
  const sum = [0, 0, 0];
  let area = 0;
  for (const [color, count] of colors) {
    const tone = lstarFromArgb(color);
    const weight = count * Math.min(1, Math.max(0, (tone - from) / (to - from)));
    if (weight === 0) continue;
    const scale = (weight * target) / yFromLstar(tone);
    area += weight;
    [redFromArgb(color), greenFromArgb(color), blueFromArgb(color)].forEach((channel, index) => {
      sum[index]! += linearized(channel) * scale;
    });
  }
  if (area < total * share) return null;
  const cast = toneOf(argbFromLinrgb(sum.map((channel) => channel / area)));
  return cast.chroma >= CAST.chroma ? cast : null;
}

/** 取封面的强调色，没有可靠的强调色时为 null。alpha 小于 128 的像素不计入面积 */
export function seedFromPixels(data: Uint8ClampedArray): CoverSeed | null {
  const accent = profileFromPixels(data).accent;
  return accent ? { hue: accent.hue, chroma: accent.chroma } : null;
}

/**
 * 同 `profileFromPixels`，且像素相同时结果相同。Celebi 量化使用随机初值，因此分析期间将 `Math.random` 替换为固定种子的随机源，
 * 结束后恢复。只应在 Worker 中调用，否则分析期间页面其他代码取得的随机数也是固定的
 */
export function stableProfileFromPixels(data: Uint8ClampedArray): CoverProfile {
  const random = Math.random;
  let state = 42;
  Math.random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  try {
    return profileFromPixels(data);
  } finally {
    Math.random = random;
  }
}

/**
 * 分析封面的强调色、主色与明度。没有可靠的强调色时仍返回主色与明度。
 * 读取失败应由调用方处理，不能以灰色图片的结果代替
 */
export function profileFromPixels(data: Uint8ClampedArray): CoverProfile {
  const pixels: number[] = [];
  const histogram = new Map<number, number>();
  for (let at = 0; at + 3 < data.length; at += 4) {
    if (data[at + 3] < 128) continue;
    const color = argbFromRgb(data[at], data[at + 1], data[at + 2]);
    pixels.push(color);
    histogram.set(color, (histogram.get(color) ?? 0) + 1);
  }
  if (!pixels.length) {
    return {
      accent: null,
      dominant: null,
      secondary: [],
      gray: true,
      pixelCount: 0,
      lightness: null,
      palette: [],
    };
  }
  let min = 100;
  let max = 0;
  let sum = 0;
  for (const [color, count] of histogram) {
    const tone = lstarFromArgb(color);
    min = Math.min(min, tone);
    max = Math.max(max, tone);
    sum += tone * count;
  }
  const colors = QuantizerCelebi.quantize(pixels, QUANTIZED_COLORS);
  const palette = [...colors]
    .sort((a, b) => b[1] - a[1])
    .map(([color, population]) => ({ color: toneOf(color), population }));
  let qualified = 0;
  let gray = true;
  let dominant: CoverTone | null = null;
  let largest = 0;
  for (const { color: tone, population: count } of palette) {
    if (tone.chroma >= 8 && tone.tone >= 5) {
      qualified += count;
      gray = false;
    }
    if (count > largest) {
      dominant = tone;
      largest = count;
    }
  }
  // Score 需要完整的面积分布，因此不能在评分前过滤颜色
  const candidates = Score.score(colors, { desired: 4, filter: true, fallbackColorARGB: 0 });
  const scored =
    qualified >= pixels.length * 0.05
      ? candidates.filter((candidate) => candidate !== 0 && eligible(candidate)).map(toneOf)
      : [];
  const sparse = sparseAccents(colors, pixels.length);
  const neutral = qualified < pixels.length * SPARSE_BELOW;
  const accents = scored.length && !(neutral && sparse.length) ? scored : sparse;
  return {
    accent: accents[0] ?? castAccent(colors, pixels.length),
    dominant,
    secondary: accents.slice(1),
    gray,
    pixelCount: pixels.length,
    lightness: { min, max, mean: Math.max(min, Math.min(max, sum / pixels.length)) },
    palette: palette.slice(0, PALETTE_SIZE),
    ...(palette.length > PALETTE_SIZE && { paletteTail: palette.slice(PALETTE_SIZE) }),
  };
}
