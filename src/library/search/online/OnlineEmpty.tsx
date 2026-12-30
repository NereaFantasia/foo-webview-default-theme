import { Body1, Button } from '@fluentui/react-components';
import {
  ArrowDownload48Regular,
  ErrorCircle48Regular,
  PlugDisconnected48Regular,
  Search48Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { localeAtom, translateAtom } from '../../../i18n/locale.ts';
import { EmptyState } from '../../../kit/EmptyState.tsx';
import { useService } from '../../../kit/useService.ts';
import { ProgressBar } from '../../../kit/ProgressBar.tsx';
import { ModuleLicenses } from '../../../playback/ModuleLicenses.tsx';
import { musicComponentsKey } from '../../../playback/musicComponents.ts';
import { platformName } from '../../../playback/musicPlatforms.ts';
import { musicStatusKey } from '../../../playback/musicStatus.ts';
import type { MusicPlatform } from '../../../server/musicObjects.ts';
import { componentOf } from '../../../server/ncmComponent.ts';
import { onlineSourcesKey } from './onlineSources.ts';
import { usePlatformsElsewhere } from './useElsewhere.ts';
import styles from './OnlineEmpty.module.css';

/** 连不上在线音乐服务：媒体库不受影响。重试先让后端重连，再交给调用方重发它自己的请求 */
export function OnlineUnavailable({ onRetry }: { onRetry(): void }) {
  const t = useAtomValueRawSync(translateAtom);
  const status = useService(musicStatusKey);
  return (
    <EmptyState
      data-online-empty
      icon={<PlugDisconnected48Regular />}
      title={t('online.unavailableTitle')}
      detail={t('online.unavailableDetail')}
      action={{ label: t('album.retry'), run: () => void status.reconnect().then(onRetry) }}
    />
  );
}

export function OnlineSearchFailed({
  platform,
  onRetry,
}: {
  readonly platform: MusicPlatform;
  onRetry(): void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <EmptyState
      data-online-empty
      icon={<ErrorCircle48Regular />}
      title={t('online.searchFailed', { platform: platformName(t, platform) })}
      action={{ label: t('album.retry'), run: onRetry }}
    />
  );
}

/** 这个平台没有结果：列出能改搜的别的平台 */
export function OnlineNoResults({
  platform,
  text,
}: {
  readonly platform: MusicPlatform;
  readonly text: string;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const sources = useService(onlineSourcesKey);
  const others = usePlatformsElsewhere(platform);
  return (
    <EmptyState
      data-online-empty
      icon={<Search48Regular />}
      title={t('online.noResults', { platform: platformName(t, platform), text })}
    >
      {others.length > 0 && (
        <div className={styles.choices}>
          {others.map((other) => (
            <Button key={other} data-search-on={other} onClick={() => sources.choose(other)}>
              {t('online.searchOn', { platform: platformName(t, other) })}
            </Button>
          ))}
        </div>
      )}
    </EmptyState>
  );
}

/**
 * 网易云组件还没装好时的空态：未下载时写体积与来源，许可点开才列，点了才下；下载与安装中显示进度；失败写原因可重试
 * 显示时重读一次状态；装好后调 `onReady`，由调用方重发被组件挡下的请求
 */
export function NcmSetupPanel({ onReady }: { onReady(): void }) {
  const t = useAtomValueRawSync(translateAtom);
  const { active } = useAtomValueRawSync(localeAtom);
  const setup = useService(musicComponentsKey);
  const state = useAtomValueRawSync(setup.state);
  const ready = useRef(onReady);
  useLayoutEffect(() => {
    ready.current = onReady;
  });
  useEffect(() => setup.refresh(), [setup]);
  const component = state.status === 'ready' ? componentOf(state.components, 'ncm') : null;
  const installed = component?.phase === 'installed';
  useEffect(() => {
    if (installed) ready.current();
  }, [installed]);
  if (state.status === 'failed') return <OnlineUnavailable onRetry={() => setup.refresh()} />;
  if (!component || installed) return null;
  const megabytes = new Intl.NumberFormat(active, {
    style: 'unit',
    unit: 'megabyte',
    maximumFractionDigits: 0,
  });
  const size = component.package ? megabytes.format(component.package.size / 1e6) : '';
  if (component.phase === 'downloading' || component.phase === 'installing') {
    const total = component.package?.size ?? 0;
    const downloading = component.phase === 'downloading';
    return (
      <EmptyState
        data-online-empty
        icon={<ArrowDownload48Regular />}
        title={t(downloading ? 'online.downloading' : 'online.installing')}
      >
        <ProgressBar
          className={styles.progress}
          value={downloading && total > 0 ? component.received / total : undefined}
          thickness="medium"
          aria-label={t(downloading ? 'online.downloading' : 'online.installing')}
        />
        {downloading && total > 0 && (
          <Body1 className={styles.detail}>
            {t('online.progress', {
              received: megabytes.format(component.received / 1e6),
              size,
            })}
          </Body1>
        )}
      </EmptyState>
    );
  }
  if (!component.package)
    return (
      <EmptyState
        data-online-empty
        icon={<ErrorCircle48Regular />}
        title={t('online.unavailableTitle')}
        detail={t('online.noPackage')}
      />
    );
  if (component.failure)
    return (
      <EmptyState
        data-online-empty
        icon={<ErrorCircle48Regular />}
        title={t(
          component.failure === 'download' ? 'online.downloadFailed' : 'online.installFailed',
        )}
        detail={t(`online.failure.${component.failure}`)}
        action={{ label: t('album.retry'), run: () => void setup.install('ncm') }}
      />
    );
  return (
    <EmptyState
      data-online-empty
      icon={<ArrowDownload48Regular />}
      title={t('online.setupTitle')}
      detail={t('online.setupBrief', { size })}
      action={{ label: t('online.download'), run: () => void setup.install('ncm') }}
    >
      <ModuleLicenses
        modules={[{ name: t('online.componentNcm'), licenses: component.package.licenses }]}
      />
    </EmptyState>
  );
}
