import { CommentText20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import type { MessageKey } from '../../i18n/en.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { FontPicker } from '../../kit/FontPicker.tsx';
import { FONT_WEIGHT_RANGE, useVariableWeight } from '../../kit/variableFont.ts';
import type { LyricsViewAppearance } from '../../lyrics/lyricsDisplay.ts';
import {
  LYRICS_DIM_RANGE,
  LYRICS_REST_FADE_RANGE,
  LYRICS_TRANSLATION_FADE_RANGE,
} from '../../lyrics/lyricsFade.ts';
import { EDIT_LYRICS } from './editSession.ts';
import { ResetButton } from './PresetSections.tsx';
import {
  FieldRow,
  LinkRow,
  SelectRow,
  SettingsSegment,
  SliderRow,
  SwitchRow,
} from './SettingsRows.tsx';
import { LYRICS_EDIT_DEFAULTS, lyricsChanged, useLyricsEdit } from './useLyricsEdit.ts';

// 编辑面板的「歌词」内页，与设置页的「沉浸视图歌词」读写同一份偏好，只列需要对照画面调整的项

const TRANSLATION_SIZE = { min: 10, max: 48, step: 1 } as const;
const POSITION = { min: 0, max: 100, step: 1 } as const;

interface Choice<T> {
  readonly value: T;
  readonly label: MessageKey;
}

const FONT_SOURCES = [
  { value: 'main', label: 'lyrics.followMain' },
  { value: 'interface', label: 'lyrics.followInterface' },
  { value: 'custom', label: 'lyrics.customFont' },
] as const satisfies readonly Choice<LyricsViewAppearance['fontSource']>[];

const POSITION_MODES = [
  { value: 'layout', label: 'lyrics.positionLayout' },
  { value: 'custom', label: 'lyrics.positionCustom' },
] as const satisfies readonly Choice<LyricsViewAppearance['positionMode']>[];

/** 首层进入「歌词」内页的一行 */
export function LyricsLink() {
  const t = useAtomValueRawSync(translateAtom);
  return <LinkRow label={t('lyrics.region')} icon={CommentText20Regular} page={EDIT_LYRICS} />;
}

/** 字体来源、字体与字重，滚动歌词与聚焦歌词共用。`weight` 是没有指定字重时实际使用的字重 */
export function LyricsFontRows({
  weight = FONT_WEIGHT_RANGE.fallback,
}: {
  readonly weight?: number;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const { view, shown, set } = useLyricsEdit();
  const variable = useVariableWeight(shown.fontFamily);
  return (
    <>
      <SelectRow
        label={t('lyrics.fontSource')}
        value={view.fontSource}
        options={FONT_SOURCES.map(({ value, label }) => ({ value, label: t(label) }))}
        marker="lyrics-font-source"
        onChange={(value) => {
          const source = FONT_SOURCES.find((choice) => choice.value === value);
          if (source) set({ fontSource: source.value });
        }}
      />
      {view.fontSource === 'custom' && (
        <FieldRow label={t('lyrics.fontFamily')}>
          {(labelId) => (
            <FontPicker
              size="small"
              labelId={labelId}
              value={view.fontFamily}
              defaultLabel={t('lyrics.followInterface')}
              onChange={(fontFamily) => set({ fontFamily })}
            />
          )}
        </FieldRow>
      )}
      {variable && (
        <SliderRow
          label={t('lyrics.fontWeight')}
          value={shown.fontWeight ?? weight}
          min={FONT_WEIGHT_RANGE.min}
          max={FONT_WEIGHT_RANGE.max}
          step={10}
          option="fontWeight"
          onChange={(fontWeight) => set({ fontWeight })}
          onReset={() => set({ fontWeight: null })}
        />
      )}
    </>
  );
}

export function LyricsSection() {
  const t = useAtomValueRawSync(translateAtom);
  const { view, blur, set, setBlur } = useLyricsEdit();
  const percent = (
    key: 'restFade' | 'translationFade' | 'backdropDim',
    label: MessageKey,
    range: { readonly min: number; readonly max: number; readonly step: number },
  ) => (
    <SliderRow
      label={t(label)}
      value={view[key]}
      {...range}
      unit="%"
      option={key}
      onChange={(value) => set({ [key]: value })}
      onReset={() => set({ [key]: LYRICS_EDIT_DEFAULTS[key] })}
    />
  );
  return (
    <>
      <SettingsSegment title={t('lyrics.fade')}>
        {percent('restFade', 'lyrics.fadeRest', LYRICS_REST_FADE_RANGE)}
        {percent('translationFade', 'lyrics.fadeSub', LYRICS_TRANSLATION_FADE_RANGE)}
      </SettingsSegment>
      <SettingsSegment>{percent('backdropDim', 'lyrics.dim', LYRICS_DIM_RANGE)}</SettingsSegment>
      <SettingsSegment title={t('settings.subLyricsText')}>
        <LyricsFontRows />
        <SliderRow
          label={t('lyrics.translationSizeMode')}
          value={view.translationFontSize ?? Math.round(view.fontSize / 2)}
          {...TRANSLATION_SIZE}
          text={
            view.translationFontSize === null
              ? t('lyrics.translationSizeAuto')
              : `${view.translationFontSize} px`
          }
          option="translationFontSize"
          onChange={(translationFontSize) => set({ translationFontSize })}
          onReset={() => set({ translationFontSize: null })}
        />
      </SettingsSegment>
      <SettingsSegment>
        <SwitchRow
          label={t('lyrics.blur')}
          checked={blur}
          marker="lyrics-blur"
          onChange={setBlur}
        />
        <SelectRow
          label={t('lyrics.positionMode')}
          value={view.positionMode}
          options={POSITION_MODES.map(({ value, label }) => ({ value, label: t(label) }))}
          marker="lyrics-position-mode"
          onChange={(value) => {
            const mode = POSITION_MODES.find((choice) => choice.value === value);
            if (mode) set({ positionMode: mode.value });
          }}
        />
        {view.positionMode === 'custom' && (
          <SliderRow
            label={t('lyrics.position')}
            value={Math.round(view.alignPosition * 100)}
            {...POSITION}
            unit="%"
            option="alignPosition"
            onChange={(value) => set({ alignPosition: value / 100 })}
            onReset={() => set({ alignPosition: LYRICS_EDIT_DEFAULTS.alignPosition })}
          />
        )}
      </SettingsSegment>
    </>
  );
}

/** 恢复本页的各项。模糊属于动效档位，只在自定义档被关闭时恢复，避免把其他档切换为自定义 */
export function LyricsSectionReset() {
  const { view, preset, blur, set, setBlur } = useLyricsEdit();
  const blurOff = preset === 'custom' && !blur;
  return (
    <ResetButton
      changed={lyricsChanged(view, LYRICS_EDIT_DEFAULTS) || blurOff}
      onReset={() => {
        set(LYRICS_EDIT_DEFAULTS);
        if (blurOff) setBlur(true);
      }}
    />
  );
}
