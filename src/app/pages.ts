import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, type ComponentType } from 'react';
import { useService } from '../kit/useService.ts';
import { AlbumDetailPage } from '../library/album-detail/AlbumDetailPage.tsx';
import { BatchPage } from '../library/album-info/BatchPage.tsx';
import { AlbumsPage } from '../library/albums/AlbumsPage.tsx';
import { SongPage } from '../library/song/SongPage.tsx';
import { SongsPage } from '../library/songs/SongsPage.tsx';
import { GenresPage } from '../library/genres/GenresPage.tsx';
import { FoldersPage } from '../library/folders/FoldersPage.tsx';
import { PlaylistRoute } from './PlaylistRoute.tsx';
import { SettingsPage } from '../settings/SettingsPage.tsx';
import { SearchPage } from '../library/search/SearchPage.tsx';
import { CategoryPage } from '../library/category/CategoryPage.tsx';
import type { PageProps, PlaceId } from '../nav/places.ts';
import { ARTISTS_PAGES } from '../library/artists/page/ArtistsPage.tsx';
import { DownloadsPage } from '../library/downloads/DownloadsPage.tsx';
import { FavoritesPage } from '../library/favorites/FavoritesPage.tsx';
import { DiscoverPage } from '../library/home/DiscoverPage.tsx';
import { HomePage } from '../library/home/HomePage.tsx';
import { ChannelPage } from '../library/home/ChannelPage.tsx';
import { OnlineListPage } from '../library/online/OnlineListPage.tsx';
import { OnlineAlbumsPage } from '../library/online/OnlineAlbumsPage.tsx';
import { hasCurrentTrackAtom, playbackConnectedAtom } from '../playback/playerAtoms.ts';
import { deferPage, preloadablePage } from './DeferredPage.tsx';
import { immersiveIntegrationKey } from './immersiveIntegration.ts';

const nowPlaying = preloadablePage(() =>
  import('./ImmersivePage.tsx').then((module) => module.ImmersivePage),
);
const VideoPage = deferPage(() =>
  import('../video/VideoPage.tsx').then((module) => module.VideoPage),
);

/** 播放栏有可用入口后，空闲时只加载页面模块。全屏、取数和绘制仍由页面挂载触发 */
export function ImmersivePreload() {
  const visible = useAtomValueRawSync(useService(immersiveIntegrationKey).visible);
  const connected = useAtomValueRawSync(playbackConnectedAtom);
  const hasTrack = useAtomValueRawSync(hasCurrentTrackAtom);
  useEffect(() => {
    if (!visible || !connected || !hasTrack || typeof requestIdleCallback !== 'function') return;
    const idle = requestIdleCallback(() => void nowPlaying.preload());
    return () => cancelIdleCallback(idle);
  }, [visible, connected, hasTrack]);
  return null;
}

/** 各地点的页面。没登记的地点显示占位页；页面按所在的历史记录登记快照，见 `usePageSnapshot` */
export const PAGES: Partial<Record<PlaceId, ComponentType<PageProps>>> = {
  ...ARTISTS_PAGES,
  home: HomePage,
  discover: DiscoverPage,
  favorites: FavoritesPage,
  downloads: DownloadsPage,
  onlineList: OnlineListPage,
  onlineAlbums: OnlineAlbumsPage,
  category: CategoryPage,
  channel: ChannelPage,
  video: VideoPage,
  search: SearchPage,
  albums: AlbumsPage,
  album: AlbumDetailPage,
  albumBatch: BatchPage,
  settings: SettingsPage,
  nowPlaying: nowPlaying.Page,
  playlist: PlaylistRoute,
  songs: SongsPage,
  song: SongPage,
  genres: GenresPage,
  folders: FoldersPage,
};
