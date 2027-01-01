/** 声谱图记到多低，dBFS；更低的一律算它 */
export const SPECTROGRAM_FLOOR_DB = -120;
/** 听得见的范围，Hz。高采样率的大图可以只看这一段 */
export const AUDIBLE_HERTZ = 24000;
export const SPECTROGRAM_COLUMNS = 1280;

/** 整首的声谱图。计算期间逐步填满，每次交出的 `levels` 是同一个数组 */
export interface Spectrogram {
  readonly columns: number;
  readonly rows: number;
  /** 逐列存放，每列从低频到高频。0 是 `SPECTROGRAM_FLOOR_DB`，255 是 0 dBFS */
  readonly levels: Uint8ClampedArray;
  /** 最上一行的频率，Hz */
  readonly nyquist: number;
  /** 秒 */
  readonly duration: number;
  /** 已经算出的列数 */
  readonly filled: number;
  /** 整首已算完 */
  readonly complete: boolean;
}

/** 图上一点的读数。`x`、`y` 是 0…1 的位置，`y` 向上；`top` 是图画到的最高频率，Hz */
export function spectrogramAt(data: Spectrogram, x: number, y: number, top = data.nyquist) {
  const pick = (ratio: number, count: number) =>
    Math.min(count - 1, Math.max(0, Math.floor(ratio * count)));
  const column = pick(x, data.columns);
  const hertz = y * top;
  const level = data.levels[column * data.rows + pick(hertz / data.nyquist, data.rows)] ?? 0;
  return {
    seconds: x * data.duration,
    hertz,
    /** 还没算到时为 null */
    decibels: column < data.filled ? SPECTROGRAM_FLOOR_DB * (1 - level / 255) : null,
  };
}
