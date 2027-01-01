import { Button } from '@fluentui/react-components';
import {
  CheckmarkCircle16Filled,
  DismissCircle16Filled,
  ErrorCircle16Regular,
  Server16Regular,
  Stethoscope20Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { use, useEffect, useId, type ReactElement, type ReactNode } from 'react';
import { entries } from '../diagnostics/eventLog.ts';
import { diagnosticsAtom } from '../host/infoCenter.ts';
import { localeAtom, translateAtom } from '../i18n/locale.ts';
import { pluralAtom } from '../i18n/plural.ts';
import type { Translate } from '../i18n/translate.ts';
import { useService } from '../kit/useService.ts';
import { platformName } from '../playback/musicPlatforms.ts';
import { PlatformMark } from '../playback/PlatformMark.tsx';
import { musicStatusKey } from '../playback/musicStatus.ts';
import { failureReason, onlineFailuresAtom } from '../playback/onlineFailures.ts';
import { onlineKey, onlineTracksAtom } from '../playback/onlineTracks.ts';
import { backendStateKey } from '../server/backendConnection.ts';
import { statusSource, type MusicStatus } from '../server/musicProtocol.ts';
import { componentOf } from '../server/ncmComponent.ts';
import { colorSchemeAtom } from '../theme/colorScheme.ts';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import {
  musicServiceReport,
  runtimeLogReport,
  runtimeReportKey,
  windowStateText,
} from './about.ts';
import styles from './DiagnosticsCard.module.css';
import { SettingsExpander } from './SettingsExpander.tsx';
import { BackendStatusContext } from './updateSettingsContext.ts';
import { useCopyAction } from './useCopyAction.ts';
import { VersionChange } from './VersionChange.tsx';
import { useMusicComponents } from './useMusicComponents.ts';
import { useSettingsLayout } from './useSettingsLayout.ts';

/** 名称在上、值在下的一项 */
function Fact({
  label,
  name,
  children,
}: {
  readonly label: string;
  /** 查找设置时定位用的名称 */
  readonly name?: string;
  readonly children: ReactNode;
}) {
  return (
    <div data-settings-item={name}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

interface SourceState {
  readonly key: string;
  readonly mark: ReactElement;
  readonly name: string;
  /** 提供它的模块 */
  readonly module: string;
  readonly state: string;
  readonly error?: boolean;
  /** 自建服务的地址 */
  readonly address?: string;
}

/** 各平台的登录与可用状态。网易云没有下载模块时也列出，lxserver 装了或配置了才列 */
function sourceStates(t: Translate, locale: string, music: MusicStatus): readonly SourceState[] {
  const signed = (account: unknown) =>
    t(account ? 'online.signedIn' : 'online.serviceModuleSignedOut');
  const wy = statusSource(music, 'wy');
  const states: SourceState[] = [
    {
      key: 'wy',
      mark: <PlatformMark logo={wy?.brand?.logo ?? null} />,
      name: platformName(t, 'wy'),
      module: 'ncm',
      state:
        music.ncm === 'missing' || music.ncm === 'failed'
          ? t(`online.serviceNcm.${music.ncm}`)
          : signed(wy?.account),
      error: music.ncm === 'failed',
    },
    ...music.sources
      .filter(({ module }) => module !== 'ncm' && module !== 'lxserver')
      .map(({ platform, module, account, brand }) => ({
        key: platform,
        mark: <PlatformMark logo={brand?.logo ?? null} />,
        name: platformName(t, platform),
        module,
        state: signed(account),
      })),
  ];
  if (music.lx === 'unconfigured') return states;
  const platforms = music.sources
    .filter(({ module }) => module === 'lxserver')
    .map(({ platform }) => platformName(t, platform));
  const list = new Intl.ListFormat(locale, { type: 'conjunction', style: 'narrow' });
  return [
    ...states,
    {
      key: 'lxserver',
      mark: <Server16Regular />,
      name: t('online.serviceLx'),
      module: 'lxserver',
      state:
        music.lx === 'invalid-config'
          ? t('online.serviceLxInvalid')
          : music.lx === 'catalog-unavailable'
            ? t('online.serviceLxCatalog')
            : platforms.length
              ? list.format(platforms)
              : t('online.serviceLxNone'),
      error: music.lx !== 'ready',
      address: music.lxServer?.url,
    },
  ];
}

/**
 * 「关于」里的「诊断信息」：本地服务、各平台、最近一次播放失败与运行日志的条数，只读。「复制」把这些连同版本、窗口、媒体库的现状与日志放进剪贴板，报问题时直接贴；没读到
 * 宿主版本时也能复制，宿主过旧或不在时更需要它。
 * 进页时重读一次在线音乐状态与组件版本，不轮询；日志条数在进页和复制时重数
 */
export function DiagnosticsCard() {
  const t = useAtomValueRawSync(translateAtom);
  const { active: locale } = useAtomValueRawSync(localeAtom);
  const viewControls = useViewControlStyles();
  const { compact } = useSettingsLayout();
  const backend = useService(backendStateKey);
  const port = useAtomValueRawSync(backend.port);
  const failed = useAtomValueRawSync(backend.failed);
  const health = useAtomValueRawSync(backend.health);
  const status = useService(musicStatusKey);
  const state = useAtomValueRawSync(status.state);
  const failures = useAtomValueRawSync(onlineFailuresAtom);
  const tracks = useAtomValueRawSync(onlineTracksAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const scheme = useAtomValueRawSync(colorSchemeAtom);
  const diagnostics = useAtomValueRawSync(diagnosticsAtom);
  const report = useService(runtimeReportKey);
  const backendRow = use(BackendStatusContext);
  const { outcome, copy } = useCopyAction();
  const buttonId = useId();
  const connected = port !== null && !failed;
  const music = state.status === 'ready' ? state.music : null;
  const lastFailure = failures.at(-1) ?? null;

  useEffect(() => status.refresh(), [status]);
  const { components } = useMusicComponents(connected);
  const versions = Object.fromEntries(
    (components ?? []).flatMap(({ name, installed }) => (installed ? [[name, installed]] : [])),
  );

  const snapshot = {
    port: connected ? port : null,
    health: connected ? health : null,
    music: connected ? music : null,
    versions,
    lastFailure,
    failures,
  };
  // 连着、还在读第一次时不写，免得进页先闪一下不对的状态
  const serviceState =
    failed || (connected && state.status === 'failed')
      ? t('settings.diagnosticsDown')
      : !connected
        ? t('online.componentsWaiting')
        : music
          ? t('settings.diagnosticsReady')
          : undefined;
  const copyFailed = outcome === 'failed';
  const count = entries().length;
  const copyAll = async () => {
    const state = windowStateText({
      width: window.innerWidth,
      height: window.innerHeight,
      ratio: window.devicePixelRatio,
      scheme,
      locale,
      userAgent: navigator.userAgent,
    });
    const sections = await report.sections();
    await copy(runtimeLogReport(diagnostics, state, [musicServiceReport(snapshot), ...sections]));
  };
  return (
    <SettingsExpander
      icon={<Stethoscope20Regular />}
      title={t('settings.diagnostics')}
      description={copyFailed ? t('settings.copyFailed') : serviceState}
      error={copyFailed}
      control={({ labelId, descriptionId }) => (
        <Button
          className={viewControls.field}
          id={buttonId}
          aria-labelledby={`${buttonId} ${labelId}`}
          aria-describedby={descriptionId}
          onClick={() => void copyAll()}
        >
          {t(outcome === 'copied' ? 'settings.copied' : 'settings.copy')}
        </Button>
      )}
    >
      {backendRow}
      <div className={compact ? `${styles.body} ${styles.compact}` : styles.body}>
        <dl className={styles.facts}>
          <Fact label={t('update.backendTitle')}>
            <span className={styles.connection} data-connected={connected || undefined}>
              {connected ? <CheckmarkCircle16Filled /> : <DismissCircle16Filled />}
              {t(connected ? 'online.serviceConnected' : 'online.serviceDisconnected')}
            </span>
          </Fact>
          {snapshot.port !== null && (
            <Fact label={t('online.serviceAddress')}>127.0.0.1:{snapshot.port}</Fact>
          )}
          {snapshot.health && (
            <>
              <Fact label={t('settings.version')}>{snapshot.health.version}</Fact>
              <Fact label={t('settings.diagnosticsRuntime')}>
                {t('online.serviceRuntime', { version: snapshot.health.runtime })}
              </Fact>
            </>
          )}
          <Fact label={t('settings.runtimeLog')} name={t('settings.runtimeLog')}>
            {count > 0
              ? t(plural(count, 'settings.runtimeLogCountOne', 'settings.runtimeLogCount'), {
                  count,
                })
              : t('settings.runtimeLogNone')}
          </Fact>
        </dl>
        {snapshot.music && (
          <ul className={styles.sources} aria-label={t('place.online')}>
            {sourceStates(t, locale, snapshot.music).map((source) => {
              const { installed, update } = componentOf(components ?? [], source.module);
              return (
                <li key={source.key}>
                  <span className={styles.mark} aria-hidden>
                    {source.mark}
                  </span>
                  <div className={styles.source}>
                    <div className={styles.name}>{source.name}</div>
                    <div className={styles.state} data-error={source.error || undefined}>
                      {source.state}
                    </div>
                    {source.address && <div className={styles.state}>{source.address}</div>}
                  </div>
                  {installed && <VersionChange from={installed} to={update?.package?.version} />}
                </li>
              );
            })}
          </ul>
        )}
        {lastFailure && (
          <div className={styles.failure}>
            <ErrorCircle16Regular aria-hidden />
            <div>
              <div className={styles.name}>{t('online.serviceLastFailure')}</div>
              <div>
                {t('online.serviceFailureLine', {
                  title: tracks.get(onlineKey(lastFailure.ref))?.title ?? t('online.unknownTitle'),
                  platform: platformName(t, lastFailure.ref.platform),
                  reason: failureReason(t, lastFailure),
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    </SettingsExpander>
  );
}
