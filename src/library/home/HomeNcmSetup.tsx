import { Button } from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { ArrowDownload20Regular, Dismiss20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect } from 'react';
import { localeAtom, translateAtom } from '../../i18n/locale.ts';
import { useService } from '../../kit/useService.ts';
import { ProgressBar } from '../../kit/ProgressBar.tsx';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { PrimaryPlayButton } from '../../theme/PrimaryPlayButton.tsx';
import { ModuleLicenses } from '../../playback/ModuleLicenses.tsx';
import { musicComponentsKey } from '../../playback/musicComponents.ts';
import { componentOf } from '../../server/ncmComponent.ts';
import { useHomeServices } from './homeContext.ts';
import styles from './HomeNcmSetup.module.css';

/**
 * 首页顶上推荐下载网易云组件的一张卡，出不出见 `HomeOnlineService.setupOffered`。写体积与来源，许可点开才列，点了才下；
 * 下载与安装中显示进度，失败写原因可重试，装好后在线的几行接着出。后端没有可下载的组件、或连不上时不出
 */
export function HomeNcmSetup() {
  const t = useAtomValueRawSync(translateAtom);
  const { active } = useAtomValueRawSync(localeAtom);
  const viewControls = useViewControlStyles();
  const home = useHomeServices();
  const offered = useAtomValueRawSync(home.online.setupOffered);
  const setup = useService(musicComponentsKey);
  const state = useAtomValueRawSync(setup.state);
  useEffect(() => {
    if (offered) setup.refresh();
  }, [offered, setup]);
  const component = state.status === 'ready' ? componentOf(state.components, 'ncm') : null;
  const installed = component?.phase === 'installed';
  useEffect(() => {
    // 重读在线音乐状态，网易云可用后在线的几行就会取数
    if (installed) home.online.activate('home');
  }, [installed, home]);
  if (!offered || !component || installed) return null;
  const pack = component.package;
  if (!pack) return null;
  const megabytes = new Intl.NumberFormat(active, {
    style: 'unit',
    unit: 'megabyte',
    maximumFractionDigits: 0,
  });
  const size = megabytes.format(pack.size / 1e6);
  const busy = component.phase === 'downloading' || component.phase === 'installing';
  const downloading = component.phase === 'downloading';
  const title = busy
    ? t(downloading ? 'online.downloading' : 'online.installing')
    : component.failure
      ? t(component.failure === 'download' ? 'online.downloadFailed' : 'online.installFailed')
      : t('home.ncmSetupTitle');
  return (
    <section
      className={styles.root}
      aria-label={t('home.ncmSetupTitle')}
      data-home-section="ncm-setup"
    >
      <div className={styles.text}>
        <span className={styles.title} role={busy ? 'status' : undefined}>
          {title}
        </span>
        {busy ? (
          <>
            <ProgressBar
              className={styles.progress}
              value={downloading && pack.size > 0 ? component.received / pack.size : undefined}
              thickness="medium"
              aria-label={title}
            />
            {downloading && (
              <span className={styles.detail}>
                {t('online.progress', {
                  received: megabytes.format(component.received / 1e6),
                  size,
                })}
              </span>
            )}
          </>
        ) : component.failure ? (
          <span className={styles.detail}>{t(`online.failure.${component.failure}`)}</span>
        ) : (
          <>
            <span className={styles.detail}>{t('home.ncmSetupDetail')}</span>
            <span className={styles.detail}>{t('online.setupBrief', { size })}</span>
            <ModuleLicenses
              modules={[{ name: t('online.componentNcm'), licenses: pack.licenses }]}
            />
          </>
        )}
      </div>
      {!busy && (
        <PrimaryPlayButton
          icon={<ArrowDownload20Regular />}
          onClick={() => void setup.install('ncm')}
        >
          {component.failure ? t('album.retry') : t('home.ncmSetupDownload')}
        </PrimaryPlayButton>
      )}
      <Tooltip content={t('home.ncmSetupDismiss')} relationship="label">
        <Button
          appearance="subtle"
          className={viewControls.icon}
          icon={<Dismiss20Regular />}
          aria-label={t('home.ncmSetupDismiss')}
          onClick={home.online.dismissSetup}
        />
      </Tooltip>
    </section>
  );
}
