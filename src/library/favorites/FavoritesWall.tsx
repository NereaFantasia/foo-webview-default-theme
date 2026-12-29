import { useAtomValueRawSync } from 'jotai/react';
import { atom } from 'jotai/vanilla';
import { useMemo, type ReactNode } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { useService } from '../../kit/useService.ts';
import { appleMusicKey } from '../../playback/appleMusic.ts';
import type { AccountFavoriteEntry } from '../../server/musicFavorites.ts';
import type { MusicAlbum, MusicArtist, MusicPlaylist } from '../../server/musicObjects.ts';
import { CoverGrid, type CoverGridShape } from '../cover-tile/CoverGrid.tsx';
import { ARTIST_GRID_SHAPE, type ObjectTileActions } from '../cover-tile/ObjectTile.tsx';
import {
  OnlineAlbumTile,
  OnlineArtistTile,
  OnlinePlaylistTile,
  refKey,
} from '../search/online/OnlineTiles.tsx';
import styles from './FavoritesPage.module.css';

const NONE = atom<ReadonlySet<string>>(new Set<string>());

/**
 * 封面墙的图块：本页取消过收藏、从资料库删除过，还留着的淡一些，右键菜单能收回来或加回来。
 * 每块都带这一层，免得取消时图块重挂
 */
export function KeptTile({
  item,
  removed,
  library,
  children,
}: {
  readonly item: MusicAlbum | MusicArtist | MusicPlaylist;
  /** 已经取消收藏的对象 */
  readonly removed?: ReadonlySet<string>;
  /** 列的是账号的资料库 */
  readonly library: boolean;
  readonly children: ReactNode;
}) {
  const apple = useService(appleMusicKey);
  const deleted = useAtomValueRawSync(library ? apple.library.deleted : NONE);
  return (
    <div
      className={styles.tile}
      data-removed={deleted.has(item.ref.id) || removed?.has(refKey(item)) || undefined}
    >
      {children}
    </div>
  );
}

/** 收藏页的封面墙：专辑、艺人与歌单三类，条目已按查找与排序排好 */
export function FavoritesWall({
  tab,
  albums,
  artists,
  playlists,
  removed,
  library,
  complete,
  shape,
  scroller,
  songsOf,
  tileActions,
}: {
  readonly tab: 'albums' | 'artists' | 'playlists';
  readonly albums: readonly AccountFavoriteEntry<'album'>[];
  readonly artists: readonly AccountFavoriteEntry<'artist'>[];
  readonly playlists: readonly AccountFavoriteEntry<'playlist'>[];
  /** 这一类里已经取消收藏、还留着的对象 ID */
  readonly removed: ReadonlySet<string>;
  /** 列的是账号的资料库，不是收藏 */
  readonly library: boolean;
  /** 这一类的条目已经读全 */
  readonly complete: boolean;
  /** 专辑与歌单的封面尺寸；艺人有自己的一套 */
  readonly shape: CoverGridShape;
  readonly scroller: HTMLElement | null;
  /** 专辑图块右端写的首数 */
  songsOf(album: MusicAlbum): { readonly aside?: string };
  tileActions(item: MusicAlbum | MusicArtist | MusicPlaylist): ObjectTileActions;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const albumItems = useMemo(() => albums.map((entry) => entry.item), [albums]);
  const artistItems = useMemo(() => artists.map((entry) => entry.item), [artists]);
  // 账号自己建的歌单与收藏的歌单分两节；没有自己建的时不分节
  const playlistGroups = useMemo(() => {
    const created = playlists.filter((entry) => entry.created).map((entry) => entry.item);
    const collected = playlists.filter((entry) => !entry.created).map((entry) => entry.item);
    return created.length > 0
      ? [
          { title: 'favorites.created' as const, items: created },
          { title: 'favorites.collected' as const, items: collected },
        ].filter((group) => group.items.length > 0)
      : [{ title: null, items: collected }];
  }, [playlists]);
  if (tab === 'albums')
    return (
      <CoverGrid
        shape={shape}
        keyOf={refKey}
        items={albumItems}
        scroller={scroller}
        label={t('favorites.tab.albums')}
        render={(album, size) => (
          <KeptTile item={album} removed={removed} library={library}>
            <OnlineAlbumTile
              album={album}
              size={size}
              {...songsOf(album)}
              {...tileActions(album)}
            />
          </KeptTile>
        )}
      />
    );
  if (tab === 'artists')
    return (
      <CoverGrid
        shape={ARTIST_GRID_SHAPE}
        keyOf={refKey}
        // 与搜索结果里的艺人一样：末行不满时居中；快照还在分页读时末行会随续页补满，读完再居中，免得末行跳位
        centerTail={complete}
        items={artistItems}
        scroller={scroller}
        label={t('favorites.tab.artists')}
        render={(artist) => (
          <KeptTile item={artist} removed={removed} library={library}>
            <OnlineArtistTile artist={artist} {...tileActions(artist)} />
          </KeptTile>
        )}
      />
    );
  return playlistGroups.map(({ title, items }) => (
    <section key={title ?? 'all'} className={styles.group}>
      {title && <h2 className={styles.groupTitle}>{t(title)}</h2>}
      <CoverGrid
        shape={shape}
        keyOf={refKey}
        items={items}
        scroller={scroller}
        label={t(title ?? 'favorites.tab.playlists')}
        render={(playlist, size) => (
          <KeptTile item={playlist} removed={removed} library={library}>
            <OnlinePlaylistTile playlist={playlist} size={size} {...tileActions(playlist)} />
          </KeptTile>
        )}
      />
    </section>
  ));
}
