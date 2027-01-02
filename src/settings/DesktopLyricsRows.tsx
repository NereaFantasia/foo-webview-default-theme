import { Slider, SpinButton, Switch, makeStyles, mergeClasses } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../i18n/locale.ts';
import { translationFontSizeOf } from '../lyrics/desktop/desktopLyricsLayout.ts';
import {
  DESKTOP_LYRICS_MOTIONS,
  DESKTOP_LYRICS_SIZE_RANGE,
  DESKTOP_LYRICS_TRANSLATION_RANGE,
  type DesktopLyricsPref,
  type DesktopMultiMotion,
} from '../lyrics/desktop/desktopLyricsPrefs.ts';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import styles from './DesktopLyricsSubpage.module.css';
import { SettingsRow } from './SettingsRow.tsx';
import { SettingsSelect } from './SettingsSelect.tsx';
import { useSettingsLayout } from './useSettingsLayout.ts';

// 连续的轨道：当前行位置是连续量，不画步进刻度
const useStyles = makeStyles({
  rail: { '::before': { display: 'none' } },
  number: { width: '112px', minWidth: 0 },
  fill: { width: '100%' },
});

interface RowsProps {
  readonly pref: DesktopLyricsPref;
  update(patch: Partial<DesktopLyricsPref>): void;
}

function NumberBox({
  value,
  min,
  max,
  labelId,
  descriptionId,
  onChange,
}: {
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly labelId: string;
  readonly descriptionId: string | undefined;
  onChange(value: number): void;
}) {
  const classes = useStyles();
  const controls = useViewControlStyles();
  const { compact } = useSettingsLayout();
  return (
    <SpinButton
      className={mergeClasses(classes.number, compact && classes.fill, controls.field)}
      aria-labelledby={labelId}
      aria-describedby={descriptionId}
      value={value}
      min={min}
      max={max}
      onChange={(_, data) => {
        const next = data.value ?? Number(data.displayValue);
        if (Number.isFinite(next)) onChange(Math.min(max, Math.max(min, Math.round(next))));
      }}
    />
  );
}

/** 此刻这种形态的动效：单句选一套换句动效，多行是四项开关与位置 */
export function DesktopMotionRows({ pref, update }: RowsProps) {
  const t = useAtomValueRawSync(translateAtom);
  const classes = useStyles();
  const { multiMotion } = pref;
  const percent = Math.round(multiMotion.alignPosition * 100);
  const change = (patch: Partial<DesktopMultiMotion>) =>
    update({ multiMotion: { ...multiMotion, ...patch } });
  if (pref.mode === 'single')
    return (
      <SettingsRow title={t('desktopLyrics.motion')} field>
        {(ids) => (
          <SettingsSelect
            {...ids}
            value={pref.singleMotion}
            options={DESKTOP_LYRICS_MOTIONS.map((value) => ({
              value,
              label: t(`immersive.focus.motion.${value}`),
            }))}
            onChange={(singleMotion) => update({ singleMotion })}
          />
        )}
      </SettingsRow>
    );
  return (
    <>
      {(['blur', 'scale', 'hidePassedLines'] as const).map((name) => (
        <SettingsRow key={name} title={t(`lyrics.${name}`)}>
          {({ labelId, descriptionId }) => (
            <Switch
              aria-labelledby={labelId}
              aria-describedby={descriptionId}
              checked={multiMotion[name]}
              onChange={(_, data) => change({ [name]: data.checked })}
            />
          )}
        </SettingsRow>
      ))}
      <SettingsRow title={t('lyrics.position')} field>
        {({ labelId }) => (
          <div className={styles.slider}>
            <Slider
              rail={{ className: classes.rail }}
              min={0}
              max={100}
              step={5}
              value={percent}
              aria-labelledby={labelId}
              aria-valuetext={`${percent}%`}
              onChange={(_, data) => change({ alignPosition: data.value / 100 })}
            />
            <output className={styles.value}>{percent}%</output>
          </div>
        )}
      </SettingsRow>
    </>
  );
}

/** 此刻这种形态的字号，与译文字号（随正文缩放或自定义像素值） */
export function DesktopSizeRows({ pref, update }: RowsProps) {
  const t = useAtomValueRawSync(translateAtom);
  const { mode, fontSizes } = pref;
  return (
    <>
      <SettingsRow title={t('desktopLyrics.size')} field>
        {(ids) => (
          <NumberBox
            {...ids}
            value={fontSizes[mode]}
            min={DESKTOP_LYRICS_SIZE_RANGE.min}
            max={DESKTOP_LYRICS_SIZE_RANGE.max}
            onChange={(size) => update({ fontSizes: { ...fontSizes, [mode]: size } })}
          />
        )}
      </SettingsRow>
      <SettingsRow title={t('lyrics.translationSizeMode')} field>
        {(ids) => (
          <SettingsSelect
            {...ids}
            value={pref.translationSize === null ? 'auto' : 'custom'}
            options={[
              { value: 'auto', label: t('lyrics.translationSizeAuto') },
              { value: 'custom', label: t('lyrics.preset.custom') },
            ]}
            onChange={(value) =>
              update({
                translationSize:
                  value === 'auto' ? null : translationFontSizeOf(fontSizes[mode], mode),
              })
            }
          />
        )}
      </SettingsRow>
      {pref.translationSize !== null && (
        <SettingsRow title={t('lyrics.translationFontSize')} nested>
          {(ids) => (
            <NumberBox
              {...ids}
              value={pref.translationSize ?? DESKTOP_LYRICS_TRANSLATION_RANGE.min}
              min={DESKTOP_LYRICS_TRANSLATION_RANGE.min}
              max={DESKTOP_LYRICS_TRANSLATION_RANGE.max}
              onChange={(translationSize) => update({ translationSize })}
            />
          )}
        </SettingsRow>
      )}
    </>
  );
}
