import { clockText } from '../../playback/seekDraft.ts';
import { SPECTROGRAM_FLOOR_DB, type Spectrogram } from '../../track/info/spectrogram.ts';

/** 图四周留给刻度的宽度，像素 */
export const PLOT_INSET = { left: 52, right: 68, top: 8, bottom: 24 };

const HEADING_HEIGHT = 36;
const LEGEND_WIDTH = 10;
const LABEL_GAP = 8;
const LEVELS = 256;
/** 图的行数达到它的两倍时，相邻几行合成一行 */
const IMAGE_ROWS = 512;
/** 刻度的间隔取第一个不挤的 */
const HERTZ_STEPS = [2000, 5000, 10000, 20000, 50000, 100000];
const SECOND_STEPS = [1, 5, 10, 15, 30, 60, 120, 300, 600, 1200, 3600];
const HERTZ_SPACING = 40;
const SECOND_SPACING = 72;
const DECIBEL_STEP = 40;

interface CanvasSize {
  readonly width: number;
  readonly height: number;
  /** 每个 CSS 像素画几个像素 */
  readonly scale: number;
}

const stepFor = (steps: readonly number[], range: number, length: number, spacing: number) =>
  steps.find((step) => (step / range) * length >= spacing) ?? range;

/** 时间刻度的间隔，秒：最密不超过 `most` 段 */
export const timeStep = (duration: number, most: number) =>
  stepFor(SECOND_STEPS, duration, most, 1);

export const decibelText = (value: number) => `${Math.round(value)}`.replace('-', '−');

function canvasOf(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  return { canvas, context };
}

/** 相对亮度换成感知亮度，0…1（CIE L*） */
function lightness(red: number, green: number, blue: number): number {
  const linear = (value: number) =>
    value > 10.31 ? ((value / 255 + 0.055) / 1.055) ** 2.4 : value / 255 / 12.92;
  const luminance = 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
  return luminance > 0.008856 ? 1.16 * Math.cbrt(luminance) - 0.16 : 9.033 * luminance;
}

/** 一个像素宽的色带，上端最响 */
function legendOf(shades: readonly string[], byLightness: boolean) {
  const { canvas, context } = canvasOf(1, LEVELS);
  if (!context) return { canvas, colors: new Uint8ClampedArray(LEVELS * 4) };
  const depths = shades.map((shade) => {
    context.fillStyle = shade;
    context.fillRect(0, 0, 1, 1);
    const [red = 0, green = 0, blue = 0] = context.getImageData(0, 0, 1, 1).data;
    return lightness(red, green, blue);
  });
  const darkest = Math.min(...depths);
  const range = Math.max(...depths) - darkest || 1;
  const gradient = context.createLinearGradient(0, LEVELS, 0, 0);
  shades.forEach((shade, index) =>
    gradient.addColorStop(
      byLightness ? ((depths[index] ?? 0) - darkest) / range : index / (shades.length - 1),
      shade,
    ),
  );
  context.fillStyle = gradient;
  context.fillRect(0, 0, 1, LEVELS);
  return { canvas, colors: context.getImageData(0, 0, 1, LEVELS).data };
}

/**
 * 一幅声谱图的画法。`shades` 是由弱到强的几档颜色，缺省等距排开；`byLightness` 用于由暗到亮而亮度不均匀的色阶
 * （如强调色阶），按感知亮度排开，否则大半的响度挤在相近的几档里
 */
export function createSpectrogramPainter(shades: readonly string[], byLightness = false) {
  const { canvas: legend, colors } = legendOf(shades, byLightness);
  // 一档电平一个像素，整幅有 65 万个
  const shadeOf = new Uint32Array(Uint8ClampedArray.from(colors).buffer);
  /** 画到不同最高频率的图各存一幅 */
  const images = new Map<number, ReturnType<typeof canvasOf> & { painted: number }>();
  let paintedLevels: Spectrogram['levels'] | undefined;

  /** 补画新算出的几列，画到 `limit` Hz。几行合成一行时取最响的，否则细线会被平均掉 */
  function fill(data: Spectrogram, limit = data.nyquist): HTMLCanvasElement {
    const { columns, rows, levels, filled } = data;
    if (paintedLevels !== levels) {
      images.clear();
      paintedLevels = levels;
    }
    const shown = Math.round((rows * limit) / data.nyquist);
    const group = Math.max(1, Math.floor(shown / IMAGE_ROWS));
    const height = Math.floor(shown / group);
    const image = images.get(limit) ?? { ...canvasOf(columns, height), painted: 0 };
    images.set(limit, image);
    const { painted } = image;
    const fresh = filled - painted;
    if (fresh > 0 && image.context) {
      const pixels = image.context.createImageData(fresh, height);
      const cells = new Uint32Array(pixels.data.buffer);
      for (let column = 0; column < fresh; column += 1)
        for (let row = 0; row < height; row += 1) {
          const from = (painted + column) * rows + row * group;
          let level = 0;
          for (let at = from; at < from + group; at += 1) level = Math.max(level, levels[at] ?? 0);
          cells[(height - 1 - row) * fresh + column] = shadeOf[LEVELS - 1 - level] ?? 0;
        }
      image.context.putImageData(pixels, painted, 0);
      image.painted = filled;
    }
    return image.canvas;
  }

  function begin(target: HTMLCanvasElement, { width, height, scale }: CanvasSize) {
    const context = target.getContext('2d');
    if (!context) return null;
    target.width = Math.round(width * scale);
    target.height = Math.round(height * scale);
    context.scale(scale, scale);
    context.imageSmoothingQuality = 'high';
    return context;
  }

  /**
   * 只有图。没算到的部分留空；缺省画满 `target`，给了 `scope` 时按它的频率与时长定比例，超出的部分裁掉，
   * 几首并排时刻度才一致
   */
  function preview(
    target: HTMLCanvasElement,
    data: Spectrogram | null,
    size: CanvasSize,
    scope: Pick<Spectrogram, 'nyquist' | 'duration'> | null = data,
  ): void {
    const context = begin(target, size);
    if (!context || !data?.nyquist || !scope) return;
    const width = (data.duration / scope.duration) * size.width;
    const height = (data.nyquist / scope.nyquist) * size.height;
    context.drawImage(fill(data), 0, size.height - height, width, height);
  }

  /**
   * 图与刻度，画满 `target`，频率画到 `limit` Hz。字体与文字颜色取自 `style`；`sheet` 用于存成图片，铺上底色并在图的上方写一行标题
   */
  function paint(
    target: HTMLCanvasElement,
    data: Spectrogram | null,
    style: CSSStyleDeclaration,
    size: CanvasSize,
    limit = data?.nyquist,
    sheet?: { readonly heading: string; readonly background: string },
  ): void {
    const context = begin(target, size);
    if (!context) return;
    context.font = style.font;
    context.textBaseline = 'middle';
    if (sheet) {
      context.fillStyle = sheet.background;
      context.fillRect(0, 0, size.width, size.height);
    }
    const left = PLOT_INSET.left;
    const top = PLOT_INSET.top + (sheet ? HEADING_HEIGHT : 0);
    const width = size.width - left - PLOT_INSET.right;
    const height = size.height - top - PLOT_INSET.bottom;
    if (width <= 0 || height <= 0) return;
    if (data && limit) context.drawImage(fill(data, limit), left, top, width, height);

    context.fillStyle = style.color;
    if (sheet)
      context.fillText(sheet.heading, left, top - HEADING_HEIGHT / 2, width + PLOT_INSET.right);
    const bar = left + width + LABEL_GAP * 2;
    context.drawImage(legend, bar, top, LEGEND_WIDTH, height);
    for (let level = 0; level >= SPECTROGRAM_FLOOR_DB; level -= DECIBEL_STEP) {
      const y = top + (level / SPECTROGRAM_FLOOR_DB) * height;
      const text = level === 0 ? '0 dB' : decibelText(level);
      context.fillText(
        text,
        bar + LEGEND_WIDTH + LABEL_GAP,
        Math.min(Math.max(y, top + 6), top + height - 6),
      );
    }
    if (!data || !limit) return;
    context.textAlign = 'end';
    const hertz = stepFor(HERTZ_STEPS, limit, height, HERTZ_SPACING);
    for (let value = hertz; value <= limit; value += hertz) {
      const y = Math.max(top + 6, top + height * (1 - value / limit));
      context.fillText(`${value / 1000} kHz`, left - LABEL_GAP, y);
    }
    context.textAlign = 'center';
    const seconds = timeStep(data.duration, width / SECOND_SPACING);
    for (let value = 0; value <= data.duration; value += seconds) {
      const x = left + (value / data.duration) * width;
      context.fillText(clockText(value), x, top + height + PLOT_INSET.bottom / 2 + 2);
    }
  }

  return { preview, paint };
}
