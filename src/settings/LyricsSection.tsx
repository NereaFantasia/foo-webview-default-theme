import { useViewControlStyles } from '../theme/controlStyles.ts';
import { LyricsPreferenceCard } from './LyricsPreferenceCard.tsx';
import { Input, Switch, makeStyles, mergeClasses } from '@fluentui/react-components';
import {
  ChevronRight16Regular,
  FullScreenMaximize20Regular,
  PictureInPicture20Regular,
  Settings20Regular,
  TextDescription20Regular,
  TextFont20Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import type { ReactElement, ReactNode } from 'react';
import { translateAtom } from '../i18n/locale.ts';
import { useService } from '../kit/useService.ts';
import {
  LYRICS_OPTIMIZATIONS,
  LYRICS_MASK_MODES,
  lyricsDisplayKey,
} from '../lyrics/lyricsDisplay.ts';
import { DesktopLyricsCard, DesktopLyricsSubpage } from './DesktopLyricsSubpage.tsx';
import { LyricsRememberCard } from './LyricsCacheCards.tsx';
import { LyricsViewSubpage } from './LyricsViewSubpage.tsx';
import { NumberSetting } from './NumberSetting.tsx';
import { SettingsCard } from './SettingsCard.tsx';
import { SettingsExpander } from './SettingsExpander.tsx';
import { SettingsRow } from './SettingsRow.tsx';
import { SettingsSelect } from './SettingsSelect.tsx';
import { SettingsSubheading } from './SettingsSubheading.tsx';
import { SETTINGS_SUBPAGE_LABELS, settingsNavKey, type SettingsSubpage } from './settingsNav.ts';
import { useSettingsLayout } from './useSettingsLayout.ts';
import styles from './LyricsSection.module.css';

const useStyles = makeStyles({
  input: { width: '220px', maxWidth: '100%' },
  fill: { width: '100%' },
});

/** 分区页上进子页的一张卡：整张卡可点，右端向右的箭头 */
function SubpageCard({
  page,
  icon,
}: {
  readonly page: SettingsSubpage;
  readonly icon: ReactElement;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const nav = useService(settingsNavKey);
  return (
    <SettingsCard
      icon={icon}
      title={t(SETTINGS_SUBPAGE_LABELS[page])}
      onClick={() => nav.enter(page)}
    >
      {() => <ChevronRight16Regular />}
    </SettingsCard>
  );
}

/**
 * 「歌词」分区：分区页是来源、各子页的入口与共用的整理、渲染；主视图、沉浸视图、迷你播放器的歌词与桌面歌词
 * 各是一个子页。宿主没连上时整组禁用
 */
export function LyricsSection({
  disabled,
  saveNotice,
}: {
  readonly disabled: boolean;
  readonly saveNotice: ReactNode;
}) {
  const subpage = useAtomValueRawSync(useService(settingsNavKey).subpage);
  return (
    <div className={styles.root} data-lyrics-settings>
      <fieldset className={styles.fields} disabled={disabled}>
        {subpage === 'lyricsMain' ? (
          <LyricsViewSubpage view="main" />
        ) : subpage === 'lyricsImmersive' ? (
          <LyricsViewSubpage view="immersive" />
        ) : subpage === 'lyricsMini' ? (
          <LyricsViewSubpage view="mini" />
        ) : subpage === 'desktopLyrics' ? (
          <DesktopLyricsSubpage />
        ) : (
          <SectionCards />
        )}
      </fieldset>
      {saveNotice}
    </div>
  );
}

function SectionCards() {
  const t = useAtomValueRawSync(translateAtom);
  const displayService = useService(lyricsDisplayKey);
  const display = useAtomValueRawSync(displayService.display);
  const classes = useStyles();
  const controls = useViewControlStyles();
  const { compact } = useSettingsLayout();
  return (
    <>
      <SettingsSubheading>{t('settings.subLyricsSources')}</SettingsSubheading>
      <LyricsPreferenceCard />
      <LyricsRememberCard />
      <SettingsSubheading>{t('settings.subLyricsDisplay')}</SettingsSubheading>
      <SubpageCard page="lyricsMain" icon={<TextFont20Regular />} />
      <SubpageCard page="lyricsImmersive" icon={<FullScreenMaximize20Regular />} />
      <SubpageCard page="lyricsMini" icon={<PictureInPicture20Regular />} />
      <DesktopLyricsCard />
      <SettingsSubheading>{t('settings.subLyricsShared')}</SettingsSubheading>
      <SettingsExpander icon={<TextDescription20Regular />} title={t('lyrics.processing')}>
        <div className={styles.rows}>
          <SettingsRow title={t('lyrics.hideCredits')}>
            {({ labelId, descriptionId }) => (
              <Switch
                aria-labelledby={labelId}
                aria-describedby={descriptionId}
                checked={display.hideCredits}
                onChange={(_, data) => void displayService.update({ hideCredits: data.checked })}
              />
            )}
          </SettingsRow>
          {LYRICS_OPTIMIZATIONS.map((name) => (
            <SettingsRow key={name} title={t(`lyrics.optimize.${name}`)}>
              {({ labelId, descriptionId }) => (
                <Switch
                  aria-labelledby={labelId}
                  aria-describedby={descriptionId}
                  checked={display.optimize[name]}
                  onChange={(_, data) =>
                    void displayService.update({
                      optimize: { ...display.optimize, [name]: data.checked },
                    })
                  }
                />
              )}
            </SettingsRow>
          ))}
          <SettingsRow title={t('lyrics.maskMode')} field>
            {(ids) => (
              <SettingsSelect
                {...ids}
                value={display.maskMode}
                onChange={(maskMode) => void displayService.update({ maskMode })}
                options={LYRICS_MASK_MODES.map((value) => ({
                  value,
                  label: t(`lyrics.mask.${value || 'none'}`),
                }))}
              />
            )}
          </SettingsRow>
          {display.maskMode && (
            <SettingsRow title={t('lyrics.maskChar')} field nested>
              {({ labelId, descriptionId }) => (
                <Input
                  className={mergeClasses(classes.input, compact && classes.fill, controls.field)}
                  aria-labelledby={labelId}
                  aria-describedby={descriptionId}
                  value={display.maskChar}
                  onChange={(_, data) =>
                    void displayService.update({ maskChar: [...data.value].at(-1) ?? '*' })
                  }
                />
              )}
            </SettingsRow>
          )}
        </div>
      </SettingsExpander>
      <SettingsExpander icon={<Settings20Regular />} title={t('lyrics.rendering')}>
        <div className={styles.rows}>
          <SettingsRow title={t('lyrics.autoSeek')}>
            {({ labelId, descriptionId }) => (
              <Switch
                aria-labelledby={labelId}
                aria-describedby={descriptionId}
                checked={display.autoSeek}
                onChange={(_, data) => void displayService.update({ autoSeek: data.checked })}
              />
            )}
          </SettingsRow>
          <NumberSetting
            label={t('lyrics.overscan')}
            value={display.overscan}
            min={0}
            max={2000}
            step={50}
            onChange={(overscan) => void displayService.update({ overscan })}
          />
        </div>
      </SettingsExpander>
    </>
  );
}
