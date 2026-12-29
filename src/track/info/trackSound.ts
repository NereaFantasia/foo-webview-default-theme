/** 一首曲目的声音数据，由整首解码算出 */
export interface TrackSound {
  /** 还有数没算完；算完后仍为 null 的项是算不出的 */
  readonly pending: boolean;
  /** 每分钟拍数；节拍不明显的曲目没有 */
  readonly bpm: number | null;
  /** 动态范围（DR） */
  readonly dynamicRange: number | null;
  /** 整体响度，LUFS */
  readonly loudness: number | null;
  /** 响度范围，LU */
  readonly loudnessRange: number | null;
  /** 开头与结尾的静音，秒 */
  readonly silence: { readonly lead: number; readonly tail: number } | null;
  /** 实际用到的位数：由 16 位补零得来的 24 位文件是 16。有损编码与超过 24 位的文件没有 */
  readonly effectiveBits: number | null;
  /** 存成立体声、两路却相同，实际是单声道 */
  readonly twin: boolean;
  /** 真峰值，dBTP */
  readonly truePeak: number | null;
  /** 削波次数：连续几个样本处于满幅算一次 */
  readonly clips: number | null;
  /** 频谱里还有内容的最高频率，Hz */
  readonly ceiling: number | null;
  /** 低、中、高三段的包络，每段 `WAVE_COLUMNS` 个 0…1 的数，各按自己的最大值归一 */
  readonly wave: { readonly low: Levels; readonly mid: Levels; readonly high: Levels } | null;
}

/** 由整首解码得出的读数，不含节拍与波形 */
export type TrackReadings = Omit<TrackSound, 'pending' | 'bpm' | 'wave'>;

type Levels = ArrayLike<number>;

/** 波形画几列 */
export const WAVE_COLUMNS = 96;

export const NO_SOUND: TrackSound = {
  pending: false,
  bpm: null,
  dynamicRange: null,
  loudness: null,
  loudnessRange: null,
  silence: null,
  effectiveBits: null,
  twin: false,
  truePeak: null,
  clips: null,
  ceiling: null,
  wave: null,
};

/** 频率读数，最多一位小数 */
export const kilohertz = (hertz: number) => `${Number((hertz / 1000).toFixed(1))} kHz`;

/** 负号写成与数字等宽的减号 */
export const signed = (text: string) => text.replace('-', '−');
