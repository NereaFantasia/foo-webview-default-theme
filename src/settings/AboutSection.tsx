import {
  BookOpen20Regular,
  Box16Regular,
  Code20Regular,
  Color32Regular,
  MusicNote216Regular,
  PersonFeedback20Regular,
  Scales20Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { diagnosticsAtom } from '../host/infoCenter.ts';
import { localeAtom, translateAtom } from '../i18n/locale.ts';
import { Metadata, MetadataItem } from '../kit/Metadata.tsx';
import { isNightlyVersion } from '../kit/nightlyVersion.ts';
import { LICENSE_URL, PROJECT_URL, THEME_VERSION } from './about.ts';
import styles from './AboutSection.module.css';
import { CreditsCard } from './CreditsCard.tsx';
import { DiagnosticsCard } from './DiagnosticsCard.tsx';
import { openExternal } from './hostActions.ts';
import { SettingsActionCard } from './SettingsActionCard.tsx';
import { SettingsSubheading } from './SettingsSubheading.tsx';
import { useHostAbsent } from './useHostAbsent.ts';

/** 主题、组件与 foobar2000 的版本。确定没有宿主时写明原因，还在连、读取失败时是一道横线 */
function Identity() {
  const t = useAtomValueRawSync(translateAtom);
  const diagnostics = useAtomValueRawSync(diagnosticsAtom);
  const absent = useHostAbsent();
  const nightly = isNightlyVersion(THEME_VERSION);
  return (
    <header className={styles.identity} data-settings-item={t('settings.version')}>
      <span className={styles.logo} aria-hidden>
        <Color32Regular />
      </span>
      <div className={styles.names}>
        <h3>{t('update.themeName')}</h3>
        <p>
          {t(nightly ? 'update.channelNightly' : 'update.channelStable')} {THEME_VERSION}
        </p>
        {diagnostics ? (
          <Metadata className={styles.versions}>
            <MetadataItem icon={<Box16Regular />}>
              {diagnostics.pluginName} {diagnostics.pluginVersion}
            </MetadataItem>
            <MetadataItem icon={<MusicNote216Regular />}>
              {t('settings.versionBuild', {
                foobar: diagnostics.foobar2000,
                bits: diagnostics.is64bit ? 64 : 32,
              })}
            </MetadataItem>
          </Metadata>
        ) : (
          <span>{absent ? t('settings.needsHost') : '—'}</span>
        )}
      </div>
    </header>
  );
}

/** 「关于」一组：版本、项目链接、诊断信息、开源许可与致谢 */
export function AboutSection() {
  const t = useAtomValueRawSync(translateAtom);
  const { base } = useAtomValueRawSync(localeAtom);
  const guide = base === 'en' ? 'GUIDE.md' : 'GUIDE.zh-CN.md';
  const links = [
    { title: 'settings.projectPage', icon: <Code20Regular />, url: PROJECT_URL },
    {
      title: 'settings.guide',
      icon: <BookOpen20Regular />,
      url: `${PROJECT_URL}/blob/main/${guide}`,
    },
    {
      title: 'settings.reportProblem',
      icon: <PersonFeedback20Regular />,
      url: `${PROJECT_URL}/issues`,
    },
  ] as const;
  return (
    <>
      <Identity />
      <div className={styles.links}>
        {links.map(({ title, icon, url }) => (
          <SettingsActionCard
            key={title}
            icon={icon}
            title={t(title)}
            failedText="settings.openFailed"
            run={() => openExternal(url)}
          />
        ))}
      </div>
      <SettingsSubheading>{t('settings.diagnosticsGroup')}</SettingsSubheading>
      <DiagnosticsCard />
      <SettingsSubheading>{t('settings.licenseGroup')}</SettingsSubheading>
      <SettingsActionCard
        icon={<Scales20Regular />}
        title={t('settings.license')}
        description="AGPL-3.0-only"
        failedText="settings.openFailed"
        run={() => openExternal(LICENSE_URL)}
      />
      <CreditsCard />
    </>
  );
}
