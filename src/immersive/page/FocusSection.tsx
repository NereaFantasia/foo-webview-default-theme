import { useAtomValueRawSync, useStore } from 'jotai/react';
import type { MessageKey } from '../../i18n/en.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { FOCUS_MOTIONS, type FocusMotionName } from '../../lyrics/focus/focusStage.ts';
import { FOCUS_SCHEMA, TRANSLATION_PLACES } from '../presets/focus/focusOptions.ts';
import { FOCUS } from '../presets/presets.ts';
import { mergeOptions, withStoredOption } from '../scene/presetOptions.ts';
import { presetOptionsPref } from '../scene/scenePrefs.ts';
import { FocusThumb } from '../thumbnails/ViewThumbs.tsx';
import { ChoiceCards } from './ChoiceCards.tsx';
import { LyricsFontRows, LyricsLink } from './LyricsSection.tsx';
import { OptionRow, ResetButton, withoutOptions, writePresetOptions } from './PresetSections.tsx';
import { SelectRow, SettingsSegment } from './SettingsRows.tsx';
import { BackdropLink, FullscreenRow, PerformanceRows } from './SettingsSections.tsx';
import { LYRICS_FONT_DEFAULTS, lyricsChanged, useLyricsEdit } from './useLyricsEdit.ts';

const MOTION_LABELS = {
  depth: 'immersive.focus.motion.depth',
  stage: 'immersive.focus.motion.stage',
} as const satisfies Record<FocusMotionName, MessageKey>;

const PLACE_LABELS = {
  below: 'immersive.focus.translation.below',
  bottom: 'immersive.focus.translation.bottom',
} as const satisfies Record<(typeof TRANSLATION_PLACES)[number], MessageKey>;

/** 聚焦歌词的首层：换句动效与常用的几项直接放在这里，下面是共用的背景、歌词、全屏与性能 */
export function FocusHome() {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const stored = useAtomValueRawSync(presetOptionsPref.atom)[FOCUS.id] ?? {};
  const options = mergeOptions(FOCUS_SCHEMA, stored);
  const write = (key: 'motion' | 'translation', value: string) =>
    writePresetOptions(store, FOCUS, withStoredOption(FOCUS.schema, stored, key, value));
  return (
    <>
      <ChoiceCards
        label={t('immersive.focus.motion')}
        value={options.motion}
        options={FOCUS_MOTIONS.map((value) => ({
          value,
          label: t(MOTION_LABELS[value]),
          preview: <FocusThumb motion={value} />,
        }))}
        onChange={(value) => write('motion', value)}
      />
      <SettingsSegment own>
        <OptionRow entry={FOCUS} item={{ key: 'size', label: 'immersive.focus.size', unit: '%' }} />
        <SelectRow
          label={t('immersive.focus.translation')}
          value={options.translation}
          options={TRANSLATION_PLACES.map((value) => ({ value, label: t(PLACE_LABELS[value]) }))}
          marker="focus-translation"
          onChange={(value) => write('translation', value)}
        />
        <OptionRow
          entry={FOCUS}
          item={{ key: 'unsungFade', label: 'immersive.focus.unsungFade', unit: '%' }}
        />
        <OptionRow entry={FOCUS} item={{ key: 'dim', label: 'lyrics.dim', unit: '%' }} />
      </SettingsSegment>
      <SettingsSegment title={t('immersive.group.general')}>
        <BackdropLink />
        <LyricsLink />
      </SettingsSegment>
      <SettingsSegment>
        <FullscreenRow />
      </SettingsSegment>
      <SettingsSegment>
        <PerformanceRows />
      </SettingsSegment>
    </>
  );
}

/** 没有指定字重时歌词用粗体，与 `FocusLyrics.module.css` 的 `.main` 相同 */
const BOLD = 700;
/** 「歌词」内页里属于聚焦歌词自己的几项 */
const PAGE_OPTIONS = ['translationSize', 'speed', 'interlude'];

/** 聚焦歌词的「歌词」内页。字体与滚动歌词共用一份偏好，其余几项只属于聚焦歌词 */
export function FocusLyricsSection() {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <>
      <SettingsSegment title={t('settings.subLyricsText')}>
        <LyricsFontRows weight={BOLD} />
        <OptionRow
          entry={FOCUS}
          item={{ key: 'translationSize', label: 'lyrics.translationSizeMode', unit: '%' }}
        />
      </SettingsSegment>
      <SettingsSegment title={t('settings.subLyricsMotion')}>
        <OptionRow
          entry={FOCUS}
          item={{ key: 'speed', label: 'immersive.focus.speed', unit: '%' }}
        />
        <OptionRow entry={FOCUS} item={{ key: 'interlude', label: 'immersive.focus.interlude' }} />
      </SettingsSegment>
    </>
  );
}

export function FocusLyricsReset() {
  const store = useStore();
  const stored = useAtomValueRawSync(presetOptionsPref.atom)[FOCUS.id] ?? {};
  const { view, set } = useLyricsEdit();
  const font = lyricsChanged(view, LYRICS_FONT_DEFAULTS);
  return (
    <ResetButton
      changed={font || PAGE_OPTIONS.some((key) => Object.hasOwn(stored, key))}
      onReset={() => {
        writePresetOptions(store, FOCUS, withoutOptions(stored, PAGE_OPTIONS));
        if (font) set(LYRICS_FONT_DEFAULTS);
      }}
    />
  );
}
