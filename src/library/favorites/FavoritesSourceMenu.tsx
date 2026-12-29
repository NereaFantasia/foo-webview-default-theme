import { MenuItem } from '@fluentui/react-components';
import { ArrowClockwise16Regular, Desktop16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useState } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { FAVORITE_TABS, type FavoriteSource, type FavoriteTab } from '../../nav/places.ts';
import { PLATFORM_LABELS } from '../../playback/musicPlatforms.ts';
import type { MusicStatusRead } from '../../playback/musicStatus.ts';
import { preferredFirst } from '../../playback/preferredPlatform.ts';
import { FAVORITE_KINDS, type FavoriteKind } from '../../server/musicFavorites.ts';
import type { MusicPlatform } from '../../server/musicObjects.ts';
import { PlatformMark } from '../../playback/PlatformMark.tsx';
import { SourceMenu, type SourceChoice } from '../SourceMenu.tsx';
import { TAB_KINDS } from './favoritesText.ts';

export interface AccountSource {
  readonly platform: MusicPlatform;
  /** 这一家的收藏与资料库分开：内容取自资料库，收藏只是其中的标记，另有资料库首页 */
  readonly library: boolean;
  /** 来源包给的平台 LOGO；没有时为 null */
  readonly logo: string | null;
  /** 能读的种类 */
  readonly kinds: readonly FavoriteKind[];
  /** 这一家的曲目是视频，收藏按收藏夹显示 */
  readonly videos: boolean;
}

/** 能看的账号来源：已登录、能读账号收藏的平台，按状态里的次序 */
export function accountSources(read: MusicStatusRead): readonly AccountSource[] {
  if (read.status !== 'ready') return [];
  return read.music.sources.flatMap((source): readonly AccountSource[] => {
    const { platform, capabilities } = source;
    const { favorites = [], library = [] } = capabilities;
    if (!source.account || favorites.length === 0) return [];
    return [
      {
        platform,
        library: library.length > 0,
        logo: source.brand?.logo ?? null,
        kinds: library.length > 0 ? library : favorites,
        videos: capabilities.videos === true,
      },
    ];
  });
}

/** 一个来源能看哪几类：读得到的种类，收藏与资料库分开的另有首页。本地收藏给 null */
export function tabsOf(source: AccountSource | null): readonly FavoriteTab[] {
  const kinds = source?.kinds ?? FAVORITE_KINDS;
  return FAVORITE_TABS.filter((tab) =>
    tab === 'overview' ? source?.library === true : kinds.includes(TAB_KINDS[tab]),
  );
}

/**
 * 收藏页此刻看哪个来源：用户选过、且还能选的照旧；没选过或选的平台已退出时，
 * 依次看首选平台、第一个能看账号收藏的平台，没有就看本地收藏
 */
export function currentSource(
  chosen: FavoriteSource | null,
  sources: readonly AccountSource[],
  preferred: MusicPlatform | null = null,
): FavoriteSource {
  if (chosen === 'local' || sources.some((source) => source.platform === chosen))
    return chosen ?? 'local';
  return preferredFirst(sources, preferred, (source) => source.platform)[0]?.platform ?? 'local';
}

/**
 * 收藏来源单选菜单，键上写当前来源。给了 `onRefresh` 时菜单末尾另有「刷新」，平台账号在别处（如平台自己的
 * 客户端）改过收藏后手动重读；读的时候键上的平台标记换成转圈，读失败由 `onRefresh` 自己处理
 */
export function FavoritesSourceMenu({
  sources,
  selected,
  onChoose,
  onRefresh,
}: {
  readonly sources: readonly AccountSource[];
  readonly selected: FavoriteSource;
  onChoose(source: FavoriteSource): void;
  onRefresh?: (() => Promise<void>) | undefined;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const [busy, setBusy] = useState(false);
  const choices: readonly SourceChoice<FavoriteSource>[] = [
    { value: 'local', label: t('favorites.local'), mark: <Desktop16Regular /> },
    ...sources.map((source) => ({
      value: source.platform,
      label: t(PLATFORM_LABELS[source.platform]),
      mark: <PlatformMark logo={source.logo} />,
    })),
  ];
  return (
    <SourceMenu
      choices={choices}
      selected={selected}
      onChoose={onChoose}
      busy={busy}
      attribute="favorites-source"
      footer={
        onRefresh && (
          <MenuItem
            icon={<ArrowClockwise16Regular />}
            disabled={busy}
            data-favorites-refresh
            onClick={() => {
              setBusy(true);
              void onRefresh().finally(() => setBusy(false));
            }}
          >
            {t('favorites.refresh')}
          </MenuItem>
        )
      }
    />
  );
}
