import { Button, Slider, Switch, makeStyles } from '@fluentui/react-components';
import { ChevronRight16Regular, Subtitles20Regular } from '@fluentui/react-icons';
import { hexFromArgb, TonalPalette } from '@material/material-color-utilities';
import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../i18n/locale.ts';
import { FontPicker } from '../kit/FontPicker.tsx';
import { useService } from '../kit/useService.ts';
import { desktopLyricsKey, DESKTOP_LYRICS_SUNG_STEP } from '../lyrics/desktop/desktopLyrics.ts';
import {
  DESKTOP_LYRICS_ALIGNS,
  DESKTOP_LYRICS_BACKGROUNDS,
  DESKTOP_LYRICS_MODES,
  DESKTOP_LYRICS_PALETTES,
  DESKTOP_LYRICS_PREF,
  type DesktopLyricsPref,
} from '../lyrics/desktop/desktopLyricsPrefs.ts';
import { accentRampAtom } from '../theme/accentState.ts';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { darkTheme } from '../theme/themes.ts';
import { AlignIcon } from './AlignIcon.tsx';
import { ColorPicker } from './ColorPicker.tsx';
import { DesktopMotionRows, DesktopSizeRows } from './DesktopLyricsRows.tsx';
import { FontWeightRow } from './FontWeightRow.tsx';
import styles from './DesktopLyricsSubpage.module.css';
import { SettingsCard } from './SettingsCard.tsx';
import { SettingsChoice } from './SettingsChoice.tsx';
import { SettingsCardList, SettingsRow } from './SettingsRow.tsx';
import { SettingsSaveNotice } from './SettingsSaveNotice.tsx';
import { SettingsSegmented } from './SettingsSegmented.tsx';
import { SettingsSubheading } from './SettingsSubheading.tsx';
import { settingsNavKey } from './settingsNav.ts';
import { DesktopLyricsThumb } from './thumbnails/DesktopLyricsThumb.tsx';
import { useSettingsLayout } from './useSettingsLayout.ts';

const HUES = [20, 50, 90, 150, 200, 250, 290, 340];
const tone = (value: number, chroma: number) =>
  HUES.map((hue) => hexFromArgb(TonalPalette.fromHueAndChroma(hue, chroma).tone(value)));
/** 歌词在深色底板或桌面上显示：字色取白与各色相的浅色，阴影取近黑与各色相的深色 */
const UNSUNG_DEFAULT = darkTheme.colorNeutralForeground1;
const GLOW_DEFAULT = darkTheme.colorNeutralBackground4;
const TEXT_COLORS = [UNSUNG_DEFAULT, ...tone(80, 48)];
const GLOW_COLORS = [GLOW_DEFAULT, ...tone(15, 36)];

const useStyles = makeStyles({ rail: { '::before': { display: 'none' } } });

/** 「歌词」分区页上桌面歌词的导航卡：开关照常操作，点卡的其余地方进子页 */
export function DesktopLyricsCard() {
  const t = useAtomValueRawSync(translateAtom);
  const service = useService(desktopLyricsKey);
  const nav = useService(settingsNavKey);
  const { status, failed } = useAtomValueRawSync(service.state);
  return (
    <SettingsCard
      icon={<Subtitles20Regular />}
      title={t('desktopLyrics.title')}
      description={failed ? t('desktopLyrics.openFailed') : undefined}
      error={failed}
      feedback={
        <SettingsSaveNotice persistence={service.persistence} keys={[DESKTOP_LYRICS_PREF.key]} />
      }
      onClick={() => nav.enter('desktopLyrics')}
    >
      {({ labelId, descriptionId }) => (
        <>
          <Switch
            aria-labelledby={labelId}
            aria-describedby={descriptionId}
            checked={status !== 'closed'}
            onChange={(_, data) => service.setOpen(data.checked)}
          />
          <ChevronRight16Regular />
        </>
      )}
    </SettingsCard>
  );
}

/**
 * 桌面歌词子页：先选形态，再分「文字」「颜色与背景」「动效」「窗口」四节。字号、背景与动效两种形态各记一份，
 * 这里显示的是所选形态的。背景选底板时换出浓度与染色，选透明时换出阴影颜色；配色选自定义时换出已唱、未唱两色
 */
export function DesktopLyricsSubpage() {
  const t = useAtomValueRawSync(translateAtom);
  const service = useService(desktopLyricsKey);
  const pref = useAtomValueRawSync(service.pref);
  const ramp = useAtomValueRawSync(accentRampAtom);
  const viewControls = useViewControlStyles();
  const { compact } = useSettingsLayout();
  const classes = useStyles();
  const update = (patch: Partial<DesktopLyricsPref>) => service.update(patch);
  const toggle = (name: 'showTranslation' | 'showRomanization' | 'autoHide' | 'plateTint') => (
    <SettingsRow key={name} title={t(`desktopLyrics.${name}`)} nested={name === 'plateTint'}>
      {({ labelId, descriptionId }) => (
        <Switch
          aria-labelledby={labelId}
          aria-describedby={descriptionId}
          checked={pref[name]}
          onChange={(_, data) => update({ [name]: data.checked })}
        />
      )}
    </SettingsRow>
  );
  const color = (
    name: 'sungColor' | 'unsungColor' | 'glowColor',
    fallback: string,
    colors: readonly string[],
  ) => (
    <SettingsRow title={t(`desktopLyrics.${name}`)} nested>
      {() => (
        <ColorPicker
          value={pref[name] || fallback}
          label={t(`desktopLyrics.${name}`)}
          colors={colors}
          onChange={(value) => update({ [name]: value })}
        />
      )}
    </SettingsRow>
  );
  const percent = Math.round(pref.plateOpacity * 100);
  const { mode, backgrounds } = pref;
  return (
    <>
      <SettingsCardList>
        <SettingsRow title={t('desktopLyrics.mode')} block>
          {(ids) => (
            <SettingsChoice
              {...ids}
              value={mode}
              options={DESKTOP_LYRICS_MODES.map((value) => ({
                value,
                label: t(`desktopLyrics.mode.${value}`),
                preview: (
                  <DesktopLyricsThumb
                    mode={value}
                    background={backgrounds[value]}
                    palette={pref.palette}
                  />
                ),
              }))}
              onChange={(value) => void service.setMode(value)}
            />
          )}
        </SettingsRow>
        <SettingsSubheading>{t('settings.subLyricsText')}</SettingsSubheading>
        <SettingsRow title={t('desktopLyrics.font')} field>
          {(ids) => (
            <FontPicker
              {...ids}
              value={pref.fontFamily}
              defaultLabel={t('lyrics.followInterface')}
              fill={compact}
              onChange={(fontFamily) => update({ fontFamily })}
            />
          )}
        </SettingsRow>
        <FontWeightRow
          family={pref.fontFamily}
          weight={pref.fontWeight}
          onChange={(fontWeight) => update({ fontWeight })}
        />
        <DesktopSizeRows pref={pref} update={update} />
        <SettingsRow title={t('desktopLyrics.align')} field>
          {() => (
            <SettingsSegmented
              label={t('desktopLyrics.align')}
              value={pref.align}
              options={DESKTOP_LYRICS_ALIGNS.map((value) => ({
                value,
                label: t(`desktopLyrics.align.${value}`),
                icon: <AlignIcon align={value} />,
              }))}
              onChange={service.setAlign}
            />
          )}
        </SettingsRow>
        {toggle('showTranslation')}
        {toggle('showRomanization')}
        <SettingsSubheading>{t('settings.subLyricsColors')}</SettingsSubheading>
        <SettingsRow title={t('desktopLyrics.palette')} block>
          {(ids) => (
            <SettingsChoice
              {...ids}
              value={pref.palette}
              options={DESKTOP_LYRICS_PALETTES.map((value) => ({
                value,
                label: t(`desktopLyrics.palette.${value}`),
                preview: <DesktopLyricsThumb mode={mode} background="plate" palette={value} />,
              }))}
              onChange={(palette) => update({ palette })}
            />
          )}
        </SettingsRow>
        {pref.palette === 'custom' && (
          <>
            {color('sungColor', ramp[DESKTOP_LYRICS_SUNG_STEP], TEXT_COLORS)}
            {color('unsungColor', UNSUNG_DEFAULT, TEXT_COLORS)}
          </>
        )}
        <SettingsRow title={t('desktopLyrics.background')} block>
          {(ids) => (
            <SettingsChoice
              {...ids}
              value={backgrounds[mode]}
              options={DESKTOP_LYRICS_BACKGROUNDS.map((value) => ({
                value,
                label: t(`desktopLyrics.background.${value}`),
                preview: (
                  <DesktopLyricsThumb mode={mode} background={value} palette={pref.palette} />
                ),
              }))}
              onChange={(background) =>
                update({ backgrounds: { ...backgrounds, [mode]: background } })
              }
            />
          )}
        </SettingsRow>
        {backgrounds[mode] === 'plate' ? (
          <>
            <SettingsRow title={t('desktopLyrics.plateOpacity')} field nested>
              {({ labelId }) => (
                <div className={compact ? `${styles.slider} ${styles.fill}` : styles.slider}>
                  <Slider
                    rail={{ className: classes.rail }}
                    min={10}
                    max={100}
                    step={5}
                    value={percent}
                    aria-labelledby={labelId}
                    aria-valuetext={`${percent}%`}
                    onChange={(_, data) => update({ plateOpacity: data.value / 100 })}
                  />
                  <output className={styles.value}>{percent}%</output>
                </div>
              )}
            </SettingsRow>
            {toggle('plateTint')}
          </>
        ) : (
          color('glowColor', GLOW_DEFAULT, GLOW_COLORS)
        )}
        <SettingsSubheading>{t('settings.subLyricsMotion')}</SettingsSubheading>
        <DesktopMotionRows pref={pref} update={update} />
        <SettingsSubheading>{t('settings.subLyricsWindow')}</SettingsSubheading>
        {toggle('autoHide')}
        <SettingsRow title={t('desktopLyrics.position')}>
          {({ labelId }) => (
            <Button
              className={viewControls.field}
              aria-describedby={labelId}
              onClick={service.resetPosition}
            >
              {t('desktopLyrics.recenter')}
            </Button>
          )}
        </SettingsRow>
      </SettingsCardList>
      <SettingsSaveNotice persistence={service.persistence} keys={[DESKTOP_LYRICS_PREF.key]} />
    </>
  );
}
