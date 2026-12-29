import { Switch } from '@fluentui/react-components';
import { PanelBottom20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import type { MessageKey } from '../i18n/en.ts';
import { translateAtom } from '../i18n/locale.ts';
import {
  choosePlayerBarDisplay,
  PLAYER_BAR_DISPLAY_KEY,
  playerBarDisplayAtom,
  resetPlayerBarDisplay,
  type PlayerBarDisplay,
} from '../theme/playerBarDisplay.ts';
import {
  choosePlayerBarSize,
  choosePlayerBarStyle,
  choosePlayerExpand,
  choosePlayerLyrics,
  chooseProgressStyle,
  PLAYER_BAR_SIZES,
  PLAYER_BAR_STYLES,
  PLAYER_BAR_STORAGE_KEY,
  PLAYER_EXPAND_KEY,
  PLAYER_EXPANDS,
  PLAYER_LYRICS_KEY,
  PLAYER_SIZE_STORAGE_KEYS,
  PROGRESS_STORAGE_KEY,
  PROGRESS_STYLES,
  playerBarSizeAtoms,
  playerBarStyleAtom,
  playerExpandAtom,
  playerLyricsAtom,
  progressStyleAtom,
  resetPlayerBarStyle,
  type PlayerBarSize,
  type PlayerBarStyle,
  type PlayerExpand,
  type ProgressStyle,
  type SizedPlayerBarStyle,
} from '../theme/playerBarStyle.ts';
import { RestoreRow } from './RestoreRow.tsx';
import { SettingsCard } from './SettingsCard.tsx';
import { SettingsChoice, type SettingsChoiceOption } from './SettingsChoice.tsx';
import { SettingsRow } from './SettingsRow.tsx';
import { SettingsSegmented } from './SettingsSegmented.tsx';
import { SettingsSelect } from './SettingsSelect.tsx';
import { LocalSaveNotice } from './SettingsSaveNotice.tsx';
import { FOCUS_ASPECT, MiniWindow } from './thumbnails/MiniWindow.tsx';

const STYLE_LABELS: Readonly<Record<PlayerBarStyle, MessageKey>> = {
  bottom: 'settings.playerBarBottom',
  titlebar: 'settings.playerBarTitlebar',
  capsule: 'settings.playerBarCapsule',
  overhead: 'settings.playerBarOverhead',
};

const SIZE_LABELS: Readonly<Record<PlayerBarSize, MessageKey>> = {
  large: 'settings.playerBarSizeLarge',
  medium: 'settings.playerBarSizeMedium',
  small: 'settings.playerBarSizeSmall',
};

const PROGRESS_LABELS: Readonly<Record<ProgressStyle, MessageKey>> = {
  line: 'settings.playerProgressLine',
  bar: 'settings.playerProgressBar',
};

const EXPAND_LABELS: Readonly<Record<PlayerExpand, MessageKey>> = {
  hover: 'settings.playerExpandHover',
  click: 'settings.playerExpandClick',
};

/** 「时长显示」的两档：右端写总长还是剩余时间 */
const DURATION_LABELS: Readonly<Record<'total' | 'remaining', MessageKey>> = {
  total: 'settings.playerDurationTotal',
  remaining: 'settings.playerDurationRemaining',
};

/** 评分星不止画在播放栏上，开关在外观页自成一张卡 */
const DISPLAY_SWITCHES: readonly (readonly [
  Exclude<keyof PlayerBarDisplay, 'remaining' | 'rating'>,
  title: MessageKey,
  detail?: MessageKey,
])[] = [
  ['marquee', 'settings.playerMarquee'],
  ['spectrum', 'settings.playerSpectrum'],
  ['tint', 'settings.playerTint', 'settings.playerTintDetail'],
];

const SAVED_KEYS = [
  PLAYER_BAR_STORAGE_KEY,
  PROGRESS_STORAGE_KEY,
  PLAYER_EXPAND_KEY,
  PLAYER_LYRICS_KEY,
  PLAYER_BAR_DISPLAY_KEY,
  ...Object.values(PLAYER_SIZE_STORAGE_KEYS),
];

/** 播放栏位置的缩略图单选项，按各形态存下的档位画；设置页与新人引导共用 */
export function usePlayerBarOptions(): readonly SettingsChoiceOption<PlayerBarStyle>[] {
  const t = useAtomValueRawSync(translateAtom);
  const sizes = {
    bottom: useAtomValueRawSync(playerBarSizeAtoms.bottom),
    titlebar: useAtomValueRawSync(playerBarSizeAtoms.titlebar),
    capsule: useAtomValueRawSync(playerBarSizeAtoms.capsule),
    overhead: undefined,
  };
  return PLAYER_BAR_STYLES.map((value) => ({
    value,
    label: t(STYLE_LABELS[value]),
    preview: <MiniWindow bar={value} size={sizes[value]} />,
  }));
}

/** 当前形态的大小，三档横排。样式由大小推出（大档经典，中、小档 LCD），不单独选 */
function SizeRow({ style }: { readonly style: SizedPlayerBarStyle }) {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const size = useAtomValueRawSync(playerBarSizeAtoms[style]);
  return (
    <SettingsRow title={t('settings.playerBarSize')} block>
      {(ids) => (
        <SettingsChoice
          {...ids}
          options={PLAYER_BAR_SIZES.map((value) => ({
            value,
            label: t(SIZE_LABELS[value]),
            preview: <MiniWindow bar={style} size={value} focus />,
          }))}
          value={size}
          aspect={FOCUS_ASPECT}
          onChange={(next) => choosePlayerBarSize(store, style, next)}
        />
      )}
    </SettingsRow>
  );
}

/** 进度条样式与播放栏上显示哪些内容；各形态共用一份，这几行不随当前形态与大小增减 */
function DisplayRows() {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const progress = useAtomValueRawSync(progressStyleAtom);
  const display = useAtomValueRawSync(playerBarDisplayAtom);
  return (
    <>
      <SettingsRow
        title={t('settings.playerProgress')}
        description={t('settings.playerProgressDetail')}
        field
      >
        {(ids) => (
          <SettingsSelect
            {...ids}
            value={progress}
            options={PROGRESS_STYLES.map((value) => ({
              value,
              label: t(PROGRESS_LABELS[value]),
            }))}
            onChange={(next) => chooseProgressStyle(store, next)}
          />
        )}
      </SettingsRow>
      <SettingsRow title={t('settings.playerDuration')} field>
        {() => (
          <SettingsSegmented
            label={t('settings.playerDuration')}
            value={display.remaining ? 'remaining' : 'total'}
            options={(['total', 'remaining'] as const).map((value) => ({
              value,
              label: t(DURATION_LABELS[value]),
            }))}
            onChange={(next) => choosePlayerBarDisplay(store, 'remaining', next === 'remaining')}
          />
        )}
      </SettingsRow>
      {DISPLAY_SWITCHES.map(([item, title, detail]) => (
        <SettingsRow key={item} title={t(title)} description={detail && t(detail)}>
          {({ labelId, descriptionId }) => (
            <Switch
              checked={display[item]}
              aria-labelledby={labelId}
              aria-describedby={descriptionId}
              onChange={(_, data) => choosePlayerBarDisplay(store, item, data.checked)}
            />
          )}
        </SettingsRow>
      ))}
    </>
  );
}

/** 顶部悬浮栏怎样展开；其余位置的播放栏不展开 */
function ExpandRow() {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const expand = useAtomValueRawSync(playerExpandAtom);
  return (
    <SettingsRow title={t('settings.playerExpand')} field>
      {() => (
        <SettingsSegmented
          label={t('settings.playerExpand')}
          value={expand}
          options={PLAYER_EXPANDS.map((value) => ({ value, label: t(EXPAND_LABELS[value]) }))}
          onChange={(next) => choosePlayerExpand(store, next)}
        />
      )}
    </SettingsRow>
  );
}

/** 顶部悬浮栏下面的歌词；长条的右键菜单里有同一个开关 */
function LyricsRow() {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const shown = useAtomValueRawSync(playerLyricsAtom);
  return (
    <SettingsRow title={t('player.lyricsBelow')}>
      {({ labelId }) => (
        <Switch
          checked={shown}
          aria-labelledby={labelId}
          onChange={(_, data) => choosePlayerLyrics(store, data.checked)}
        />
      )}
    </SettingsRow>
  );
}

/**
 * 播放栏放在底栏、标题栏里，还是浮在内容卡的底部或顶部，以及它的大小与显示内容；换了即时生效
 * 各栏怎样排随位置而定，缩略图照画。顶部悬浮栏不分大小，这一行换成展开方式与歌词开关
 */
export function PlayerBarCard() {
  const t = useAtomValueRawSync(translateAtom);
  const style = useAtomValueRawSync(playerBarStyleAtom);
  const options = usePlayerBarOptions();
  const store = useStore();
  return (
    <SettingsCard
      icon={<PanelBottom20Regular />}
      title={t('settings.playerBarCard')}
      block
      feedback={<LocalSaveNotice keys={SAVED_KEYS} />}
      footer={
        <>
          {style === 'overhead' ? (
            <>
              <ExpandRow />
              <LyricsRow />
            </>
          ) : (
            <SizeRow style={style} />
          )}
          <DisplayRows />
          <RestoreRow
            onRestore={() => {
              resetPlayerBarStyle(store);
              resetPlayerBarDisplay(store);
            }}
          />
        </>
      }
    >
      {(ids) => (
        <SettingsChoice
          {...ids}
          options={options}
          value={style}
          onChange={(value) => choosePlayerBarStyle(store, value)}
        />
      )}
    </SettingsCard>
  );
}
