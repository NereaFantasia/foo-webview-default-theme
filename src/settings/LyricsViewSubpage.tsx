import { Button, Switch } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../i18n/locale.ts';
import { FontPicker } from '../kit/FontPicker.tsx';
import { useService } from '../kit/useService.ts';
import {
  LYRICS_ALIGNS,
  LYRICS_SCALE_RANGE,
  lyricsDisplayKey,
  lyricsScaleFontSize,
  lyricsScalePercent,
  type LyricsDisplay,
  type LyricsViewAppearance,
} from '../lyrics/lyricsDisplay.ts';
import { LYRICS_ALIGN_ANCHORS, lyricsMotionKey } from '../lyrics/lyricsMotion.ts';
import type { LyricsView } from '../lyrics/lyricsSettings.ts';
import {
  LYRICS_DIM_RANGE,
  LYRICS_REST_FADE_RANGE,
  LYRICS_TRANSLATION_FADE_RANGE,
} from '../lyrics/lyricsFade.ts';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { AlignIcon } from './AlignIcon.tsx';
import { FontWeightRow } from './FontWeightRow.tsx';
import { LyricsMotionRows } from './LyricsMotionRows.tsx';
import { NumberControl, NumberSetting } from './NumberSetting.tsx';
import { SettingsChoice } from './SettingsChoice.tsx';
import { SettingsCardList, SettingsRow } from './SettingsRow.tsx';
import { SettingsSegmented } from './SettingsSegmented.tsx';
import { SettingsSelect } from './SettingsSelect.tsx';
import { SettingsSubheading } from './SettingsSubheading.tsx';
import { LyricsPositionThumb } from './thumbnails/LyricsPositionThumb.tsx';
import { useSettingsLayout } from './useSettingsLayout.ts';

/**
 * 一个视图的歌词子页，分「文字」「动效」「当前行」三节，每项一张卡，末尾是恢复默认。每个视图各有一页，
 * 分别读写各自的存档。沉浸视图与迷你播放器的字体可以跟随主视图，多出字体来源一项。沉浸视图的字号是缩放比例，
 * 当前行位置可以跟随版式，再多出位置方式与背景压暗两项
 */
export function LyricsViewSubpage({ view }: { readonly view: LyricsView }) {
  const t = useAtomValueRawSync(translateAtom);
  const displayService = useService(lyricsDisplayKey);
  const motionService = useService(lyricsMotionKey);
  const immersive = view === 'immersive';
  const inherits = view !== 'main';
  const display = useAtomValueRawSync(displayService.displays[view]);
  const appearance = useAtomValueRawSync(displayService.views[view]);
  const controls = useViewControlStyles();
  const { compact } = useSettingsLayout();
  const update = (patch: Partial<LyricsDisplay>) => void displayService.update(patch, view);
  const updateView = (patch: Partial<LyricsViewAppearance>) =>
    void displayService.updateView(view, patch);
  return (
    <SettingsCardList>
      <SettingsSubheading>{t('settings.subLyricsText')}</SettingsSubheading>
      <SettingsRow title={t(immersive ? 'lyrics.zoomPercent' : 'lyrics.fontSize')} field>
        {(ids) =>
          immersive ? (
            <NumberControl
              {...ids}
              value={lyricsScalePercent(display.fontSize)}
              {...LYRICS_SCALE_RANGE}
              onChange={(percent) => update({ fontSize: lyricsScaleFontSize(percent) })}
            />
          ) : (
            <NumberControl
              {...ids}
              value={display.fontSize}
              min={12}
              max={48}
              onChange={(fontSize) => update({ fontSize })}
            />
          )
        }
      </SettingsRow>
      <SettingsRow title={t('lyrics.textAlign')} field>
        {() => (
          <SettingsSegmented
            label={t('lyrics.textAlign')}
            value={display.align}
            options={LYRICS_ALIGNS.map((value) => ({
              value,
              label: t(`lyrics.textAlign.${value}`),
              icon: <AlignIcon align={value} />,
            }))}
            onChange={(align) => update({ align })}
          />
        )}
      </SettingsRow>
      {inherits && (
        <SettingsRow title={t('lyrics.fontSource')} field>
          {(ids) => (
            <SettingsSelect
              {...ids}
              value={appearance.fontSource}
              options={[
                { value: 'main', label: t('lyrics.followMain') },
                { value: 'interface', label: t('lyrics.followInterface') },
                { value: 'custom', label: t('lyrics.customFont') },
              ]}
              onChange={(fontSource) => updateView({ fontSource })}
            />
          )}
        </SettingsRow>
      )}
      {(!inherits || appearance.fontSource === 'custom') && (
        <SettingsRow title={t('lyrics.fontFamily')} field>
          {(ids) => (
            <FontPicker
              {...ids}
              value={inherits ? appearance.fontFamily : display.fontFamily}
              defaultLabel={t('lyrics.followInterface')}
              fill={compact}
              onChange={(fontFamily) =>
                inherits ? updateView({ fontFamily }) : update({ fontFamily })
              }
            />
          )}
        </SettingsRow>
      )}
      <FontWeightRow
        family={display.fontFamily}
        weight={display.fontWeight}
        onChange={(fontWeight) => update({ fontWeight })}
      />
      <SettingsRow title={t('lyrics.translationSizeMode')} field>
        {(ids) => (
          <SettingsSelect
            {...ids}
            value={display.translationFontSize === null ? 'auto' : 'custom'}
            options={[
              { value: 'auto', label: t('lyrics.translationSizeAuto') },
              { value: 'custom', label: t('lyrics.preset.custom') },
            ]}
            onChange={(value) =>
              update({
                translationFontSize: value === 'auto' ? null : Math.round(display.fontSize / 2),
              })
            }
          />
        )}
      </SettingsRow>
      {display.translationFontSize !== null && (
        <NumberSetting
          nested
          label={t('lyrics.translationFontSize')}
          value={display.translationFontSize}
          min={10}
          max={48}
          onChange={(translationFontSize) => update({ translationFontSize })}
        />
      )}
      <NumberSetting
        label={t('lyrics.restFade')}
        value={appearance.restFade}
        {...LYRICS_REST_FADE_RANGE}
        onChange={(restFade) => updateView({ restFade })}
      />
      <NumberSetting
        label={t('lyrics.translationFade')}
        value={appearance.translationFade}
        {...LYRICS_TRANSLATION_FADE_RANGE}
        onChange={(translationFade) => updateView({ translationFade })}
      />
      {(['showTranslation', 'showRomanization', 'backgroundLast'] as const).map((name) => (
        <SettingsRow key={name} title={t(`lyrics.${name}`)}>
          {({ labelId, descriptionId }) => (
            <Switch
              aria-labelledby={labelId}
              aria-describedby={descriptionId}
              checked={display[name]}
              onChange={(_, data) => update({ [name]: data.checked })}
            />
          )}
        </SettingsRow>
      ))}
      {immersive && (
        <NumberSetting
          label={t('lyrics.dimPercent')}
          value={appearance.backdropDim}
          {...LYRICS_DIM_RANGE}
          onChange={(backdropDim) => updateView({ backdropDim })}
        />
      )}
      <SettingsSubheading>{t('settings.subLyricsMotion')}</SettingsSubheading>
      <LyricsMotionRows view={view} />
      <SettingsSubheading>{t('settings.subLyricsCurrentLine')}</SettingsSubheading>
      {immersive && (
        <SettingsRow title={t('lyrics.positionMode')} field>
          {() => (
            <SettingsSegmented
              label={t('lyrics.positionMode')}
              value={appearance.positionMode}
              options={[
                { value: 'layout', label: t('lyrics.positionLayout') },
                { value: 'custom', label: t('lyrics.positionCustom') },
              ]}
              onChange={(positionMode) => updateView({ positionMode })}
            />
          )}
        </SettingsRow>
      )}
      {appearance.positionMode === 'custom' && (
        <>
          <SettingsRow title={t('lyrics.position')} block>
            {(ids) => (
              <SettingsChoice
                {...ids}
                value={appearance.alignAnchor}
                options={LYRICS_ALIGN_ANCHORS.map((value) => ({
                  value,
                  label: t(`lyrics.anchor.${value}`),
                  preview: <LyricsPositionThumb anchor={value} />,
                }))}
                onChange={(alignAnchor) => updateView({ alignAnchor })}
              />
            )}
          </SettingsRow>
          <NumberSetting
            nested
            label={t('lyrics.alignPosition')}
            value={Math.round(appearance.alignPosition * 100)}
            min={0}
            max={100}
            onChange={(value) => updateView({ alignPosition: value / 100 })}
          />
        </>
      )}
      <SettingsRow title={t('lyrics.restoreDefaults')} description={t('lyrics.resetScope')}>
        {({ labelId }) => (
          <Button
            className={controls.field}
            aria-describedby={labelId}
            onClick={() => {
              void displayService.reset(view);
              void motionService.reset(view);
            }}
          >
            {t('settings.restore')}
          </Button>
        )}
      </SettingsRow>
    </SettingsCardList>
  );
}
