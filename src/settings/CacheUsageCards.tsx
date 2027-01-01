import { Button } from '@fluentui/react-components';
import {
  DataHistogram20Regular,
  ImageMultiple20Regular,
  MusicNote220Regular,
  SoundWaveCircle20Regular,
  TagMultiple20Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { coverThumbsKey } from '../covers/coverThumbs.ts';
import { translateAtom } from '../i18n/locale.ts';
import { pluralAtom } from '../i18n/plural.ts';
import { useService } from '../kit/useService.ts';
import { musicClientKey } from '../playback/musicClient.ts';
import { albumLookupsKey } from '../server/albumLookups.ts';
import { analysisCacheKey } from '../server/analysisCache.ts';
import { backendStateKey } from '../server/backendConnection.ts';
import type { StoreUsage } from '../server/storeUsage.ts';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { spectrogramCacheKey } from '../track/info/spectrogramCache.ts';
import { SettingsCard } from './SettingsCard.tsx';

const MIB = 1024 * 1024;

type Usage =
  | { readonly status: 'loading' | 'clearing' | 'failed' | 'clear-failed' }
  | ({ readonly status: 'ready' } & StoreUsage);

const STATUS_TEXT = {
  loading: 'settings.cacheLoading',
  clearing: 'settings.cacheClearing',
  failed: 'settings.cacheReadFailed',
  'clear-failed': 'settings.cacheClearFailed',
} as const;

interface CacheSource {
  usage(): Promise<StoreUsage>;
  clear(): Promise<void>;
}

const sizeOf = (bytes: number) =>
  new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(bytes / MIB);

/** 设置 ›「常规」›「缓存」里的在线音乐缓存：曲目信息与账号收藏的存档，只显示合计的大小 */
export function MusicCacheCard() {
  const t = useAtomValueRawSync(translateAtom);
  const music = useService(musicClientKey);
  const source = useMemo<CacheSource>(
    () => ({ usage: () => music.cacheUsage(), clear: () => music.clearCache() }),
    [music],
  );
  return (
    <CacheUsageCard
      icon={<MusicNote220Regular />}
      title={t('settings.musicCache')}
      source={source}
      describe={(usage) => t('settings.cacheSize', { size: sizeOf(usage.bytes) })}
    />
  );
}

/** 设置 ›「常规」›「缓存」里的本地封面缩略图 */
export function CoverCacheCard() {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const source = useService(coverThumbsKey);
  return (
    <CacheUsageCard
      icon={<ImageMultiple20Regular />}
      title={t('settings.coverCache')}
      source={source}
      describe={(usage) =>
        t(plural(usage.count, 'settings.coverCacheUsageOne', 'settings.coverCacheUsage'), {
          count: usage.count,
          size: sizeOf(usage.bytes),
        })
      }
    />
  );
}

/** 设置 ›「常规」›「缓存」里的整轨分析结果。每首存整轨分析与量表读数两条，条数不等于首数，只显示大小 */
export function AnalysisCacheCard() {
  const t = useAtomValueRawSync(translateAtom);
  const source = useService(analysisCacheKey);
  return (
    <CacheUsageCard
      icon={<DataHistogram20Regular />}
      title={t('settings.analysisCache')}
      source={source}
      describe={(usage) => t('settings.cacheSize', { size: sizeOf(usage.bytes) })}
    />
  );
}

export function SpectrogramCacheCard() {
  const t = useAtomValueRawSync(translateAtom);
  const source = useService(spectrogramCacheKey);
  return (
    <CacheUsageCard
      icon={<SoundWaveCircle20Regular />}
      title={t('settings.spectrogramCache')}
      source={source}
      describe={(usage) => t('settings.cacheSize', { size: sizeOf(usage.bytes) })}
    />
  );
}

/** 设置 ›「常规」›「缓存」里补全专辑信息的查找记录。清掉后忽略过的专辑重新列出 */
export function AlbumLookupsCard() {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const source = useService(albumLookupsKey);
  return (
    <CacheUsageCard
      icon={<TagMultiple20Regular />}
      title={t('albumBatch.store')}
      source={source}
      describe={(usage) =>
        t(plural(usage.count, 'albumBatch.storeUsageOne', 'albumBatch.storeUsage'), {
          count: usage.count,
          size: sizeOf(usage.bytes),
        })
      }
    />
  );
}

/** 一个落盘缓存的卡：说明行显示占用，本地服务没连上时不可操作，清理后重读占用 */
function CacheUsageCard({
  icon,
  title,
  source,
  describe,
}: {
  readonly icon: ReactElement;
  readonly title: string;
  readonly source: CacheSource;
  describe(usage: StoreUsage): string;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const backend = useService(backendStateKey);
  const available = useAtomValueRawSync(backend.port) !== null;
  const controls = useViewControlStyles();
  const [usage, setUsage] = useState<Usage>({ status: 'loading' });
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!available) return;
    let live = true;
    source.usage().then(
      (next) => live && setUsage({ status: 'ready', ...next }),
      () => live && setUsage({ status: 'failed' }),
    );
    return () => {
      live = false;
    };
  }, [available, source, round]);
  const clear = async () => {
    setUsage({ status: 'clearing' });
    try {
      await source.clear();
    } catch {
      setUsage({ status: 'clear-failed' });
      return;
    }
    setUsage({ status: 'loading' });
    setRound((value) => value + 1);
  };
  const failed = available && (usage.status === 'failed' || usage.status === 'clear-failed');
  const busy = usage.status === 'loading' || usage.status === 'clearing';
  const description = !available
    ? t('settings.cacheUnavailable')
    : usage.status === 'ready'
      ? describe(usage)
      : t(STATUS_TEXT[usage.status]);
  return (
    <SettingsCard icon={icon} title={title} description={description} error={failed}>
      {({ labelId, descriptionId }) => (
        <Button
          className={controls.field}
          aria-describedby={[labelId, descriptionId].filter(Boolean).join(' ')}
          disabled={!available || busy}
          onClick={() => void clear()}
        >
          {t('settings.clearCache')}
        </Button>
      )}
    </SettingsCard>
  );
}
