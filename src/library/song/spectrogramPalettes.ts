import { choiceCodec, defineLocalPref } from '../../kit/localPref.ts';

/**
 * 声谱图工具里常见的几套配色，由弱到强等距排开：`sox` 照 SoX 的声谱图，`magma` 与 `viridis` 取自 matplotlib。
 * 它们是固定的数据配色，不随主题与深浅变化
 */
export const FIXED_PALETTES = {
  sox: [
    '#000000',
    '#000036',
    '#180062',
    '#4f007b',
    '#81007e',
    '#ae0068',
    '#d20040',
    '#ec000b',
    '#fc5500',
    '#ffb000',
    '#ffec3e',
    '#ffff9e',
    '#ffffff',
  ],
  rainbow: ['#000000', '#1f0a5c', '#1f3fd1', '#12a5c4', '#2fc25b', '#c9dc2d', '#fbb117', '#e8261c'],
  magma: [
    '#000004',
    '#180f3d',
    '#440f76',
    '#721f81',
    '#9e2f7f',
    '#cd4071',
    '#f1605d',
    '#fd9668',
    '#feca8d',
    '#fcfdbf',
  ],
  viridis: [
    '#440154',
    '#482878',
    '#3e4989',
    '#31688e',
    '#26828e',
    '#1f9e89',
    '#35b779',
    '#6ece58',
    '#b5de2b',
    '#fde725',
  ],
  gray: ['#000000', '#ffffff'],
} as const;

/** `cover` 取这首曲目封面的颜色 */
export const PALETTES = ['cover', 'sox', 'rainbow', 'magma', 'viridis', 'gray'] as const;
export type SpectrogramPalette = (typeof PALETTES)[number];

const pref = defineLocalPref<SpectrogramPalette>({
  key: 'default-theme.spectrogram-palette.v1',
  fallback: 'cover',
  ...choiceCodec(PALETTES),
});
export const spectrogramPaletteAtom = pref.atom;
export const loadSpectrogramPalette = pref.load;
export const setSpectrogramPalette = pref.set;
