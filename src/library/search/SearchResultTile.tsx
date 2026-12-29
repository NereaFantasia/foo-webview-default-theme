import { useAtomValueRawSync } from 'jotai/react';
import { memo } from 'react';
import { albumArtistOf, albumKeyOf, albumYearOf } from '../../host/libraryContract.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { useService } from '../../kit/useService.ts';
import { playbackKey } from '../../playback/playbackContract.ts';
import { AlbumColorTheme } from '../AlbumColorTheme.tsx';
import { ArtistArt } from '../artists/ArtistArt.tsx';
import { AlbumTileArt } from '../cover-tile/AlbumTileArt.tsx';
import { PlayingBadge } from '../cover-tile/TileBadges.tsx';
import { TileKeys } from '../cover-tile/TileKeys.tsx';
import { TileLabels } from '../cover-tile/TileLabels.tsx';
import { useTileKeysHost } from '../cover-tile/useTileKeysHost.ts';
import { playbackPausedAtom, playingAlbumKeyAtom } from '../playingAlbum.ts';
import { searchHitOptionHandlers } from './searchHitOption.ts';
import { searchHitKey, type SearchHit } from './searchQuery.ts';
import type { SearchListItemProps } from './SearchResultList.tsx';
import styles from './SearchResultTile.module.css';

/**
 * 结果列表框里的一块图块：封面框、两行字与悬停键取自封面墙的同一组部件，根元素是列表框的选项，
 * 选择与键盘归列表框。艺人是圆形框、居中一行名字，没有悬停键；曲目不画成图块
 */
export const SearchResultTile = memo(function SearchResultTile({
  hit,
  id,
  selected,
  focused,
  position,
  total,
  onActivate,
  onSelect,
  onMenu,
}: { readonly hit: Exclude<SearchHit, { kind: 'track' }> } & SearchListItemProps<SearchHit>) {
  const t = useAtomValueRawSync(translateAtom);
  const playback = useService(playbackKey);
  const playingKey = useAtomValueRawSync(playingAlbumKeyAtom);
  const paused = useAtomValueRawSync(playbackPausedAtom);
  const keys = useTileKeysHost();
  const handlers = searchHitOptionHandlers(hit, { onActivate, onSelect, onMenu });
  const root = {
    id,
    role: 'option',
    'aria-selected': selected,
    'aria-posinset': position,
    'aria-setsize': total,
    'data-search-hit': encodeURIComponent(searchHitKey(hit)),
    ...handlers,
  } as const;
  if (hit.kind === 'artist')
    return (
      <div {...root} className={`${styles.tile} ${styles.round}`} data-tip={hit.artist.name}>
        <ArtistArt artist={hit.artist} selected={selected} focused={focused} />
        <TileLabels title={hit.artist.name} />
      </div>
    );
  const { album } = hit;
  const artist = albumArtistOf(album);
  const year = albumYearOf(album);
  const playing = albumKeyOf(album) === playingKey;
  return (
    <div
      {...root}
      {...keys.rootProps}
      className={styles.tile}
      data-tip={[album.name, artist, year].filter(Boolean).join('\n')}
    >
      <AlbumTileArt album={album} selected={selected} focused={focused}>
        {playing && <PlayingBadge audible={!paused} covered={keys.mounted && !keys.hidden} />}
      </AlbumTileArt>
      <TileLabels title={album.name} subtitle={artist} {...(year ? { aside: year } : {})} />
      {keys.mounted && (
        <AlbumColorTheme album={album}>
          <TileKeys
            hidden={keys.hidden}
            state={playing ? (paused ? 'paused' : 'playing') : 'idle'}
            playLabel={playing ? undefined : t('album.play')}
            style={{ width: 'var(--tile-size)', height: 'var(--tile-size)' }}
            onTransitionEnd={keys.onTransitionEnd}
            // 键上的单击不传给选项，不然会顺带选中并打开这张专辑
            onClick={(event) => event.stopPropagation()}
            onPlay={() => {
              if (playing) void playback.playOrPause();
              else onActivate(hit, true);
            }}
            onMore={(point) => onMenu(hit, point)}
          />
        </AlbumColorTheme>
      )}
    </div>
  );
});
