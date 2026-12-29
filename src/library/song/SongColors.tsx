import { useContext } from 'react';
import { CoverVisualContext } from '../../covers/CoverTheme.tsx';
import type { Translate } from '../../i18n/translate.ts';
import { Tooltip } from '../../kit/Tooltip.tsx';
import type { CoverProfile, CoverTone } from '../../theme/coverPalette.ts';
import { InfoCopyContext } from '../../track/info/InfoCopy.tsx';
import { InfoSection } from '../../track/info/InfoParts.tsx';
import styles from './SongColors.module.css';

/** 最多列出的取色数 */
const SWATCHES = 5;
/** 指针停这么久就出提示，毫秒。几种写法只在提示里有，比说明性的提示出得快 */
const TIP_DELAY_MS = 150;

export interface CoverColor {
  readonly tone: CoverTone;
  /** 在封面上所占的面积，0 到 1 */
  readonly share: number;
}

function close(left: CoverTone, right: CoverTone): boolean {
  const turn = Math.abs(left.hue - right.hue);
  const hue = Math.min(turn, 360 - turn);
  return (
    Math.abs(left.tone - right.tone) < 12 && (hue < 25 || Math.min(left.chroma, right.chroma) < 8)
  );
}

/** 按占比从大到小取色；接近的颜色并入先取的那一个，面积相加 */
export function distinctColors(profile: CoverProfile | null): readonly CoverColor[] {
  if (!profile?.palette || profile.pixelCount === 0) return [];
  const found: { tone: CoverTone; population: number }[] = [];
  for (const { color, population } of profile.palette) {
    const same = found.find(({ tone }) => close(tone, color));
    if (same) same.population += population;
    else found.push({ tone: color, population });
  }
  return found
    .sort((left, right) => right.population - left.population)
    .slice(0, SWATCHES)
    .map(({ tone, population }) => ({ tone, share: population / profile.pixelCount }));
}

/** 一种颜色的几种写法 */
export function colorNotations(argb: number): Readonly<Record<'HEX' | 'RGB' | 'HSL', string>> {
  const channels = [16, 8, 0].map((shift) => (argb >> shift) & 0xff);
  const [red = 0, green = 0, blue = 0] = channels.map((channel) => channel / 255);
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const range = max - min;
  const light = (max + min) / 2;
  const saturation = range === 0 ? 0 : range / (1 - Math.abs(2 * light - 1));
  const sector =
    range === 0
      ? 0
      : max === red
        ? ((green - blue) / range + 6) % 6
        : max === green
          ? (blue - red) / range + 2
          : (red - green) / range + 4;
  const percent = (value: number) => `${Math.round(value * 100)}%`;
  return {
    HEX: `#${channels.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`.toUpperCase(),
    RGB: channels.join(', '),
    HSL: `${Math.round(sector * 60) % 360}°, ${percent(saturation)}, ${percent(light)}`,
  };
}

interface ColorProps {
  readonly t: Translate;
  readonly locale: string;
}

const useCoverColors = () => distinctColors(useContext(CoverVisualContext).profile);

/** 各取一块色：悬停写出几种写法与占比，单击复制十六进制值 */
function Swatches({ t, locale, colors }: ColorProps & { readonly colors: readonly CoverColor[] }) {
  const copy = useContext(InfoCopyContext);
  const percent = new Intl.NumberFormat(locale, { style: 'percent' });
  return (
    <div className={styles.swatches}>
      {colors.map(({ tone, share }) => {
        const notations = colorNotations(tone.argb);
        return (
          <Tooltip
            key={tone.argb}
            relationship="description"
            showDelay={TIP_DELAY_MS}
            stay
            content={
              <span className={styles.tip}>
                <span className={styles.sample} style={{ background: notations.HEX }} />
                <span className={styles.notations}>
                  {[
                    ...Object.entries(notations),
                    [t('song.colorShare'), percent.format(share)] as const,
                  ].map(([name, value]) => (
                    <span key={name}>
                      <span>{name}</span> <span>{value}</span>
                    </span>
                  ))}
                </span>
              </span>
            }
          >
            <button
              type="button"
              className={styles.swatch}
              style={{ background: notations.HEX }}
              aria-label={notations.HEX}
              onClick={() => copy?.(notations.HEX)}
            />
          </Tooltip>
        );
      })}
    </div>
  );
}

/** 本地曲目「文件」一节里的「封面取色」一行 */
export function SongColors(props: ColorProps) {
  const colors = useCoverColors();
  return colors.length ? (
    <div className={styles.row}>
      <dt>{props.t('song.coverColors')}</dt>
      <dd>
        <Swatches {...props} colors={colors} />
      </dd>
    </div>
  ) : null;
}

/** 在线曲目没有「文件」一节，「封面取色」自成一节 */
export function OnlineColors(props: ColorProps) {
  const colors = useCoverColors();
  return colors.length ? (
    <InfoSection title={props.t('song.coverColors')} name="colors">
      <Swatches {...props} colors={colors} />
    </InfoSection>
  ) : null;
}
