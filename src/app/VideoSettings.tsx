import { Button } from '@fluentui/react-components';
import { ClosedCaption20Regular, Hd20Regular } from '@fluentui/react-icons';
import { Hct, hexFromArgb } from '@material/material-color-utilities';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { localeAtom, translateAtom } from '../i18n/locale.ts';
import { FontPicker } from '../kit/FontPicker.tsx';
import { musicSourcesAtom } from '../playback/musicStatus.ts';
import { ColorPicker } from '../settings/ColorPicker.tsx';
import { FontWeightRow } from '../settings/FontWeightRow.tsx';
import { SettingsCard } from '../settings/SettingsCard.tsx';
import { SettingsExpander } from '../settings/SettingsExpander.tsx';
import { SettingsRow } from '../settings/SettingsRow.tsx';
import { LocalSaveNotice } from '../settings/SettingsSaveNotice.tsx';
import { SettingsSegmented } from '../settings/SettingsSegmented.tsx';
import { SettingsSelect } from '../settings/SettingsSelect.tsx';
import { useSettingsLayout } from '../settings/useSettingsLayout.ts';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { darkTheme } from '../theme/themes.ts';
import { SubtitleFrame } from '../video/subtitles/SubtitleLayer.tsx';
import {
  chooseSubtitleStyle,
  resetSubtitleStyle,
  SUBTITLE_BACKGROUNDS,
  SUBTITLE_EFFECTS,
  SUBTITLE_POSITIONS,
  SUBTITLE_SIZES,
  subtitleStyleAtom,
  type SubtitleStyle,
} from '../video/subtitles/subtitleStyle.ts';
import {
  chooseVideoQuality,
  VIDEO_QUALITIES,
  VIDEO_QUALITY_KEY,
  videoQualityAtom,
} from '../video/videoQualityPref.ts';
import styles from './VideoSettings.module.css';

/** 预览的样句：一句中文、一句英文，看两种文字的字体效果，不进语言包 */
const SAMPLE = ['春江潮水连海平，海上明月共潮生', 'The quick brown fox jumps over the lazy dog'];

/** 字幕的缺省颜色 */
const WHITE = darkTheme.colorNeutralForegroundStaticInverted;
const vivid = (hue: number, tone: number) => hexFromArgb(Hct.from(hue, 150, tone).toInt());
/** 预设色：白之外是黄、青、绿、品红，取各色相最饱和的亮色 */
const COLORS = [WHITE, vivid(111, 95), vivid(197, 90), vivid(142, 88), vivid(335, 75)];

/** 宽银幕的模拟画面，用固定的中性风景，不随正在播的曲目变 */
function SubtitlePreview({ style }: { readonly style: SubtitleStyle }) {
  return (
    <div className={styles.stage}>
      <div className={styles.preview}>
        <SubtitleFrame style={style} sample={SAMPLE} />
      </div>
    </div>
  );
}

/** 在线视频开始播放时的画质；视频页里另选的只管那一个视频 */
function VideoQualityCard() {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const quality = useAtomValueRawSync(videoQualityAtom);
  return (
    <SettingsCard
      icon={<Hd20Regular />}
      title={t('settings.videoQuality')}
      description={t('settings.videoQualityDetail')}
      field
      feedback={<LocalSaveNotice keys={[VIDEO_QUALITY_KEY]} />}
    >
      {(ids) => (
        <SettingsSelect
          {...ids}
          value={quality}
          options={VIDEO_QUALITIES.map((value) => ({
            value,
            label: value === 'auto' ? t('videoInfo.qualityAuto') : `${value}P`,
          }))}
          onChange={(value) => chooseVideoQuality(store, value)}
        />
      )}
    </SettingsCard>
  );
}

/** 设置页「视频」分区：在线视频的默认画质与字幕样式，没有在线音乐来源时不列前者 */
export function VideoSettings() {
  const sources = useAtomValueRawSync(musicSourcesAtom);
  return (
    <>
      {sources && <VideoQualityCard />}
      <SubtitleStyleCard />
    </>
  );
}

/** 字幕样式：顶上是预览，改了立即生效 */
function SubtitleStyleCard() {
  const t = useAtomValueRawSync(translateAtom);
  const locale = useAtomValueRawSync(localeAtom).active;
  const store = useStore();
  const style = useAtomValueRawSync(subtitleStyleAtom);
  const { compact } = useSettingsLayout();
  const controls = useViewControlStyles();
  const percent = new Intl.NumberFormat(locale, { style: 'percent' });
  const choose = (patch: Partial<SubtitleStyle>) => chooseSubtitleStyle(store, patch);
  return (
    <SettingsExpander icon={<ClosedCaption20Regular />} title={t('subtitles.style')}>
      <SettingsRow title={t('settings.fontPreview')} block>
        {() => <SubtitlePreview style={style} />}
      </SettingsRow>
      <SettingsRow title={t('subtitles.font')} field>
        {(ids) => (
          <FontPicker
            {...ids}
            value={style.font}
            defaultLabel={t('lyrics.followInterface')}
            fill={compact}
            onChange={(font) => choose({ font })}
          />
        )}
      </SettingsRow>
      <FontWeightRow
        family={style.font}
        weight={style.weight}
        onChange={(weight) => choose({ weight })}
      />
      <SettingsRow title={t('subtitles.size')} field>
        {(ids) => (
          <SettingsSelect
            {...ids}
            value={String(style.size)}
            options={SUBTITLE_SIZES.map((size) => ({
              value: String(size),
              label: percent.format(size / 100),
            }))}
            onChange={(value) => {
              const size = SUBTITLE_SIZES.find((item) => String(item) === value);
              if (size) choose({ size });
            }}
          />
        )}
      </SettingsRow>
      <SettingsRow title={t('subtitles.color')}>
        {() => (
          <ColorPicker
            value={style.color || WHITE}
            label={t('subtitles.color')}
            colors={COLORS}
            onChange={(color) => choose({ color })}
          />
        )}
      </SettingsRow>
      <SettingsRow title={t('subtitles.effect')} field>
        {(ids) => (
          <SettingsSelect
            {...ids}
            value={style.effect}
            options={SUBTITLE_EFFECTS.map((effect) => ({
              value: effect,
              label: t(`subtitles.effect.${effect}`),
            }))}
            onChange={(effect) => choose({ effect })}
          />
        )}
      </SettingsRow>
      <SettingsRow title={t('subtitles.background')} field>
        {(ids) => (
          <SettingsSelect
            {...ids}
            value={style.background}
            options={SUBTITLE_BACKGROUNDS.map((background) => ({
              value: background,
              label: t(`subtitles.background.${background}`),
            }))}
            onChange={(background) => choose({ background })}
          />
        )}
      </SettingsRow>
      <SettingsRow title={t('subtitles.position')} field>
        {() => (
          <SettingsSegmented
            label={t('subtitles.position')}
            value={style.position}
            options={SUBTITLE_POSITIONS.map((position) => ({
              value: position,
              label: t(`subtitles.position.${position}`),
            }))}
            onChange={(position) => choose({ position })}
          />
        )}
      </SettingsRow>
      <SettingsRow title={t('subtitles.restoreDefaults')}>
        {({ labelId }) => (
          <Button
            className={controls.field}
            aria-describedby={labelId}
            onClick={() => resetSubtitleStyle(store)}
          >
            {t('settings.restore')}
          </Button>
        )}
      </SettingsRow>
    </SettingsExpander>
  );
}
