import { Button, Field, Switch, makeStyles, tokens } from '@fluentui/react-components';
import {
  ArrowMinimize20Regular,
  DismissSquare20Regular,
  Folder16Regular,
  FolderOpen20Regular,
  Globe20Regular,
  Open16Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { useContext, useEffect, useId, useRef, useState } from 'react';
import { localeAtom, translateAtom } from '../../i18n/locale.ts';
import { pluralAtom, type PluralPick } from '../../i18n/plural.ts';
import type { Translate } from '../../i18n/translate.ts';
import { openLibraryPreferences } from '../../host/libraryContract.ts';
import { useService } from '../../kit/useService.ts';
import { LYRICS_PREFS_KEY, lyricsPrefsKey } from '../../lyrics/lyricsPrefs.ts';
import { useLyricsPrivacy } from '../../lyrics/useLyricsPrivacy.ts';
import { chooseColorMode, COLOR_MODE_STORAGE_KEY, colorModeAtom } from '../../theme/colorScheme.ts';
import {
  choosePlayerBarStyle,
  PLAYER_BAR_STORAGE_KEY,
  playerBarStyleAtom,
} from '../../theme/playerBarStyle.ts';
import { CoverAccentCard, useColorModeOptions } from '../AppearanceSection.tsx';
import { usePlayerBarOptions } from '../PlayerBarCard.tsx';
import { TraySwitchCard } from '../GeneralSection.tsx';
import { LanguageCard } from '../LanguageCard.tsx';
import { SettingsCard } from '../SettingsCard.tsx';
import { SettingsChoice, type SettingsChoiceProps } from '../SettingsChoice.tsx';
import { LocalSaveNotice, SettingsSaveNotice } from '../SettingsSaveNotice.tsx';
import { useSettingsLayout } from '../useSettingsLayout.ts';
import { onboardingKey } from './onboarding.ts';
import type { OnboardingLibrary } from './onboardingLibrary.ts';
import {
  OnboardingBiographyContext,
  OnboardingModulesContext,
  OnboardingUpdateContext,
} from './onboardingSlots.ts';
import styles from './OnboardingSteps.module.css';

const NUMBER = new Intl.NumberFormat();

function libraryLine(library: OnboardingLibrary, t: Translate, plural: PluralPick): string {
  switch (library.phase) {
    case 'reading':
      return t('onboarding.libraryReading');
    case 'failed':
      return t('onboarding.libraryFailed');
    case 'disabled':
      return t('onboarding.libraryNone');
    case 'enabled':
      return library.count === 0
        ? t('onboarding.libraryNoTracks')
        : t(plural(library.count, 'onboarding.libraryTracksOne', 'onboarding.libraryTracks'), {
            count: NUMBER.format(library.count),
          });
  }
}

/**
 * 第 1 步：媒体库文件夹。主题不能自己添加文件夹，按钮打开 foobar2000 首选项的媒体库页；还没添加时它是
 * 主按钮，添加之后换成「管理文件夹」。窄窗时界面语言从页头挪到这里
 */
export function LibraryStep() {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const onboarding = useService(onboardingKey);
  const library = useAtomValueRawSync(onboarding.library);
  const { compact } = useSettingsLayout();
  const [openFailed, setOpenFailed] = useState(false);
  // 首选项的应答可能在换步之后才回来，那时不再改状态
  const alive = useRef(false);
  const buttonId = useId();
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const added = library.phase === 'enabled';
  const open = async () => {
    setOpenFailed(false);
    const done = await openLibraryPreferences();
    if (alive.current) setOpenFailed(!done);
  };
  return (
    <>
      <SettingsCard
        icon={<FolderOpen20Regular />}
        title={t('settings.libraryFolders')}
        description={openFailed ? t('settings.openFailed') : libraryLine(library, t, plural)}
        error={openFailed || library.phase === 'failed'}
      >
        {({ labelId, descriptionId }) => (
          <Button
            id={buttonId}
            appearance={added ? 'secondary' : 'primary'}
            icon={<Open16Regular />}
            iconPosition="after"
            disabledFocusable={library.phase === 'reading'}
            aria-labelledby={`${buttonId} ${labelId}`}
            aria-describedby={descriptionId}
            onClick={() => void open()}
          >
            {t(added ? 'onboarding.manageFolders' : 'onboarding.addFolders')}
          </Button>
        )}
      </SettingsCard>
      {added && library.roots.length > 0 && (
        <ul className={styles.roots} aria-label={t('settings.libraryFolders')}>
          {library.roots.map((root) => (
            <li key={root.path} className={styles.root}>
              <Folder16Regular className={styles.rootIcon} aria-hidden />
              <span className={styles.rootPath}>{root.path}</span>
              <span className={styles.rootCount}>
                {t(plural(root.trackCount, 'onboarding.rootTracksOne', 'onboarding.rootTracks'), {
                  count: NUMBER.format(root.trackCount),
                })}
              </span>
            </li>
          ))}
          {library.moreRoots > 0 && (
            <li className={styles.more}>
              {t('onboarding.moreRoots', { count: NUMBER.format(library.moreRoots) })}
            </li>
          )}
        </ul>
      )}
      {compact && <LanguageCard />}
    </>
  );
}

// 组名的 `Field` 是 Fluent 组件，留白走 makeStyles
const usePickerStyles = makeStyles({
  field: { paddingBottom: tokens.spacingVerticalM },
});

interface ThumbPickerProps<T extends string> extends Pick<
  SettingsChoiceProps<T>,
  'options' | 'value' | 'onChange'
> {
  readonly label: string;
  /** 这一组写入的偏好键，没存下时在选项下面写出来 */
  readonly keys: readonly string[];
}

/** 一组缩略图单选，组名在上。各组同按四列排，项数不同缩略图也一样大。换了即时生效，背后的外壳跟着变 */
function ThumbPicker<T extends string>({ label, keys, ...choice }: ThumbPickerProps<T>) {
  const classes = usePickerStyles();
  return (
    <Field className={classes.field} label={{ children: label, weight: 'semibold' }}>
      <SettingsChoice {...choice} columns={4} />
      <LocalSaveNotice keys={keys} />
    </Field>
  );
}

/** 第 2 步：播放栏位置、颜色模式与跟随封面颜色，选项与设置页是同一份 */
export function AppearanceStep() {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  return (
    <>
      <ThumbPicker
        label={t('settings.playerBar')}
        keys={[PLAYER_BAR_STORAGE_KEY]}
        options={usePlayerBarOptions()}
        value={useAtomValueRawSync(playerBarStyleAtom)}
        onChange={(style) => choosePlayerBarStyle(store, style)}
      />
      <ThumbPicker
        label={t('settings.colorMode')}
        keys={[COLOR_MODE_STORAGE_KEY]}
        options={useColorModeOptions()}
        value={useAtomValueRawSync(colorModeAtom)}
        onChange={(mode) => chooseColorMode(store, mode)}
      />
      <CoverAccentCard />
    </>
  );
}

/** 第 3 步：托盘的两只开关、更新方式与主题更新卡 */
export function SystemStep() {
  const t = useAtomValueRawSync(translateAtom);
  const update = useContext(OnboardingUpdateContext);
  return (
    <>
      <TraySwitchCard
        name="minimizeToTray"
        icon={<ArrowMinimize20Regular />}
        title={t('settings.minimizeToTray')}
      />
      <TraySwitchCard
        name="closeToTray"
        icon={<DismissSquare20Regular />}
        title={t('settings.closeToTray')}
      />
      {update}
    </>
  );
}

/** 在线歌词开关，偏好与设置页共用。说明行写明数据发给谁 */
function OnlineLyricsCard() {
  const t = useAtomValueRawSync(translateAtom);
  const locale = useAtomValueRawSync(localeAtom).active;
  const service = useService(lyricsPrefsKey);
  const pref = useAtomValueRawSync(service.pref);
  const privacy = useLyricsPrivacy();
  return (
    <SettingsCard
      icon={<Globe20Regular />}
      title={t('lyrics.online')}
      description={privacy}
      feedback={<SettingsSaveNotice persistence={service.persistence} keys={[LYRICS_PREFS_KEY]} />}
    >
      {({ labelId, descriptionId }) => (
        <Switch
          aria-labelledby={labelId}
          aria-describedby={descriptionId}
          checked={pref.enabled}
          onChange={(_, data) => void service.setEnabled(data.checked, locale)}
        />
      )}
    </SettingsCard>
  );
}

/** 第 4 步：本地服务与在线音乐模块、在线歌词、在线艺人简介。在线歌词是下层的偏好，直接使用 */
export function OnlineStep() {
  const modules = useContext(OnboardingModulesContext);
  const biography = useContext(OnboardingBiographyContext);
  return (
    <>
      {modules}
      <OnlineLyricsCard />
      {biography}
    </>
  );
}
