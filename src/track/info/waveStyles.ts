import { choiceCodec, defineLocalPref } from '../../kit/localPref.ts';
import { WAVE_COLUMNS, type TrackSound } from './trackSound.ts';

/**
 * 整首波形的画法：
 * - `layers`：低、中、高三段的竖线叠在同一条中线上；
 * - `outline`：同样叠在中线上，画成连续的填充轮廓；
 * - `columns`：三段合成一条，从底边往上的宽柱；
 * - `lanes`：三段各占一行，高频在上；
 * - `heat`：三段各占一行，用深浅表示强弱
 */
export const WAVE_STYLES = ['layers', 'outline', 'columns', 'lanes', 'heat'] as const;
export type WaveStyle = (typeof WAVE_STYLES)[number];

const pref = defineLocalPref<WaveStyle>({
  key: 'default-theme.track-info-wave.v1',
  fallback: 'layers',
  ...choiceCodec(WAVE_STYLES),
});
export const waveStyleAtom = pref.atom;
export const loadWaveStyle = pref.load;
export const setWaveStyle = pref.set;

export const nextWaveStyle = (style: WaveStyle): WaveStyle =>
  WAVE_STYLES[(WAVE_STYLES.indexOf(style) + 1) % WAVE_STYLES.length] ?? 'layers';

export const WAVE_HEIGHT = 36;
/** 一列占的宽度，SVG 用户单位；画面随容器拉伸 */
const PITCH = 3;
export const WAVE_WIDTH = WAVE_COLUMNS * PITCH;

export interface WavePath {
  readonly key: string;
  readonly d: string;
  readonly kind: 'line' | 'column' | 'fill' | 'cell';
  readonly opacity: number;
}

type Wave = NonNullable<TrackSound['wave']>;
type Levels = ArrayLike<number>;

/** 叠在一起时低频最高、最淡，高频最矮、最实 */
const STACK = [
  { band: 'low', scale: 1, opacity: 0.38 },
  { band: 'mid', scale: 0.62, opacity: 0.5 },
  { band: 'high', scale: 0.3, opacity: 0.85 },
] as const;
const ROWS = ['high', 'mid', 'low'] as const;
const ROW_HEIGHT = WAVE_HEIGHT / ROWS.length;
/** 「色带」的深浅分这么多级 */
const SHADES = 8;

const columns = Array.from({ length: WAVE_COLUMNS }, (_, column) => column);
const middle = (column: number) => column * PITCH + PITCH / 2;
const px = (value: number) => value.toFixed(1);

function centered(levels: Levels, scale: number): string {
  return columns
    .map((column) => {
      const half = Math.max(0.5, (levels[column] ?? 0) * scale * (WAVE_HEIGHT / 2 - 1));
      return `M${middle(column)} ${px(WAVE_HEIGHT / 2 - half)}v${px(half * 2)}`;
    })
    .join('');
}

function outline(levels: Levels, scale: number): string {
  const half = (column: number) =>
    Math.max(0.5, (levels[column] ?? 0) * scale * (WAVE_HEIGHT / 2 - 1));
  const edge = (order: readonly number[], side: 1 | -1) =>
    order
      .map((column) => `L${middle(column)} ${px(WAVE_HEIGHT / 2 + side * half(column))}`)
      .join('');
  return `M0 ${WAVE_HEIGHT / 2}${edge(columns, -1)}L${WAVE_WIDTH} ${WAVE_HEIGHT / 2}${edge([...columns].reverse(), 1)}Z`;
}

function rising(levels: Levels, bottom: number, height: number): string {
  return columns
    .map((column) => {
      const size = Math.max(0.5, (levels[column] ?? 0) * height);
      return `M${middle(column)} ${px(bottom - size)}V${px(bottom)}`;
    })
    .join('');
}

/** 每两列合成一根宽柱，三段取平均 */
function merged({ low, mid, high }: Wave): string {
  return columns
    .filter((column) => column % 2 === 0)
    .map((column) => {
      const level = (at: number) => ((low[at] ?? 0) + (mid[at] ?? 0) + (high[at] ?? 0)) / 3;
      const size = Math.max(1, Math.max(level(column), level(column + 1)) * (WAVE_HEIGHT - 2));
      return `M${(column + 1) * PITCH} ${px(WAVE_HEIGHT - 1 - size)}V${WAVE_HEIGHT - 1}`;
    })
    .join('');
}

function heat(wave: Wave): readonly WavePath[] {
  return Array.from({ length: SHADES }, (_, index) => {
    const shade = index + 1;
    const d = ROWS.flatMap((band, row) =>
      columns
        .filter((column) => Math.max(1, Math.round((wave[band][column] ?? 0) * SHADES)) === shade)
        .map(
          (column) =>
            `M${column * PITCH} ${row * ROW_HEIGHT + 0.5}h${PITCH}v${ROW_HEIGHT - 1}h-${PITCH}z`,
        ),
    ).join('');
    return { key: String(shade), d, kind: 'cell' as const, opacity: shade / SHADES };
  });
}

const SILENT: Levels = [];

/** `wave` 为 null 时画占位：各列都是一条细线 */
export function wavePaths(wave: TrackSound['wave'], style: WaveStyle): readonly WavePath[] {
  if (!wave) return [{ key: 'pending', d: centered(SILENT, 1), kind: 'line', opacity: 0.4 }];
  switch (style) {
    case 'layers':
      return STACK.map(({ band, scale, opacity }) => ({
        key: band,
        d: centered(wave[band], scale),
        kind: 'line',
        opacity,
      }));
    case 'outline':
      return STACK.map(({ band, scale, opacity }) => ({
        key: band,
        d: outline(wave[band], scale),
        kind: 'fill',
        opacity,
      }));
    case 'columns':
      return [{ key: 'all', d: merged(wave), kind: 'column', opacity: 0.85 }];
    case 'lanes':
      return ROWS.map((band, row) => ({
        key: band,
        d: rising(wave[band], (row + 1) * ROW_HEIGHT - 0.5, ROW_HEIGHT - 2),
        kind: 'line',
        opacity: 0.85,
      }));
    case 'heat':
      return heat(wave);
  }
}
