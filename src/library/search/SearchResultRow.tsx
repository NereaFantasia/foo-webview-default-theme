import { useAtomValueRawSync } from 'jotai/react';
import type { LibraryTrackPartial } from 'foo-webview-sdk';
import { memo, useId, useRef, type DragEvent } from 'react';
import { ObjectLink } from '../../nav/ObjectLink.tsx';
import { useCommand } from '../../nav/useCommand.ts';
import { durationText } from '../../table/cellText.ts';
import type { TablePoint } from '../../table/tableItems.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { albumArtistOf, albumKeyOf, albumYearOf } from '../../host/libraryContract.ts';
import { trackKeyOf } from '../../playback/playbackContract.ts';
import { playingAudibleAtom, playingTrackKeyAtom } from '../../playback/playingTrack.ts';
import { CoverPlay } from '../../track/CoverPlayKey.tsx';
import { PlayingMark } from '../../track/PlayingMark.tsx';
import { LinkedAlbum, LinkedArtists, useTrackLinks } from '../../track/TrackCredits.tsx';
import { ArtistArt } from '../artists/ArtistArt.tsx';
import { playingAlbumKeyAtom } from '../playingAlbum.ts';
import { SongArt } from '../SongArt.tsx';
import { searchHitOptionHandlers } from './searchHitOption.ts';
import { searchHitKey, type SearchHit } from './searchQuery.ts';
import styles from './SearchResultRow.module.css';
import { AlbumIcon } from '../../kit/albumIcons.ts';
import { useService } from '../../kit/useService.ts';
import { albumDetailKey } from '../album-detail/albumDetail.ts';
import type { Modifiers } from '../../kit/keyedSelection.ts';
import {
  CalendarLtr16Regular,
  MicRegular,
  MoreHorizontal16Regular,
  TextNumberListLtr16Regular,
} from '@fluentui/react-icons';
import { pluralAtom } from '../../i18n/plural.ts';
import { Metadata, MetadataItem } from '../../kit/Metadata.tsx';
import { TrackMetadata } from '../../track/TrackMetadata.tsx';
import { FACT_GAP } from '../../kit/factGap.ts';

/** 页面里一首曲目的两行字：曲名、艺人与专辑各自可点。整行单击就打开的地方（下拉）不用它，写纯文字 */
function TrackLinkLabels({
  track,
  title,
}: {
  readonly track: LibraryTrackPartial;
  readonly title: string;
}) {
  const links = useTrackLinks(track);
  return (
    <>
      <span className={styles.title}>
        <ObjectLink to={links.song?.ref ?? null} tabIndex={-1}>
          {title}
        </ObjectLink>
      </span>
      <TrackMetadata
        className={styles.subtitle}
        artist={track.artist ?? ''}
        album={track.album ?? ''}
        artistContent={<LinkedArtists artists={links.artists} tabIndex={-1} />}
        albumContent={<LinkedAlbum album={links.album} tabIndex={-1} />}
      />
    </>
  );
}

export interface SearchResultRowProps {
  readonly hit: SearchHit;
  readonly id?: string;
  readonly selected?: boolean;
  readonly focused?: boolean;
  readonly option?: boolean;
  readonly position?: number;
  readonly total?: number;
  onOpen?(): void;
  onPlay?(): void;
  onActivate?(hit: SearchHit, play: boolean): void;
  onSelect?(hit: SearchHit, modifiers: Modifiers): void;
  onMenu?(hit: SearchHit, at: TablePoint): void;
  /** 给了时这一行可拖起，艺人行除外；列表里的行由调用方按选中的几项定拖哪些 */
  onDragStart?(hit: SearchHit, event: DragEvent<HTMLElement>): void;
}

export const SearchResultRow = memo(function SearchResultRow({
  hit,
  id,
  selected,
  focused,
  option,
  onOpen,
  onPlay,
  onActivate,
  onSelect,
  onMenu,
  onDragStart,
  position,
  total,
}: SearchResultRowProps) {
  const button = useRef<HTMLButtonElement>(null);
  const command = useId();
  useCommand({
    id: `${command}.enter`,
    layer: 'widget',
    keys: [{ key: 'Enter' }],
    enabled: () =>
      !!button.current &&
      document.activeElement === button.current &&
      !button.current.closest('[inert]'),
    run: () => {
      if (onPlay || onOpen) (onPlay ?? onOpen)?.();
      else onActivate?.(hit, hit.kind === 'track');
    },
  });
  useCommand({
    id: `${command}.menu`,
    layer: 'widget',
    keys: [{ key: 'ContextMenu' }, { key: 'F10', shift: true }],
    enabled: () =>
      !!onMenu && document.activeElement === button.current && !button.current?.closest('[inert]'),
    run: () => {
      const rect = button.current?.getBoundingClientRect();
      if (rect) onMenu?.(hit, { x: rect.left + 16, y: rect.top + 24 });
    },
  });
  const open = () => {
    if (onOpen) onOpen();
    else onActivate?.(hit, false);
  };
  const handlers = searchHitOptionHandlers(hit, { onOpen, onActivate, onSelect, onMenu });
  const albumDetail = useService(albumDetailKey);
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const size = 40;
  const playingTrack = useAtomValueRawSync(playingTrackKeyAtom);
  const playingAlbum = useAtomValueRawSync(playingAlbumKeyAtom);
  const audible = useAtomValueRawSync(playingAudibleAtom);
  const current =
    hit.kind === 'track'
      ? hit.track.path !== undefined &&
        trackKeyOf({ path: hit.track.path, subsong: hit.track.subsong ?? 0 }) === playingTrack
      : hit.kind === 'album' && albumKeyOf(hit.album) === playingAlbum;
  const playing = !current ? 'none' : audible ? 'active' : 'paused';
  const play = onPlay ?? (onActivate && (() => onActivate(hit, true)));
  const album =
    hit.kind === 'album'
      ? hit.album
      : hit.kind === 'track'
        ? (albumDetail.findAlbum(hit.track) ?? undefined)
        : undefined;
  const artistCounts =
    hit.kind === 'artist'
      ? [
          t(plural(hit.artist.albumCount, 'album.countOne', 'album.count'), {
            count: hit.artist.albumCount,
          }),
          t(plural(hit.artist.trackCount, 'album.menuTracksOne', 'album.menuTracks'), {
            count: hit.artist.trackCount,
          }),
        ]
      : [];
  const title =
    hit.kind === 'artist'
      ? hit.artist.name
      : hit.kind === 'album'
        ? hit.album.name
        : hit.track.title || hit.track.path || '';
  const subtitle =
    hit.kind === 'artist'
      ? artistCounts.join(FACT_GAP)
      : hit.kind === 'album'
        ? [albumArtistOf(hit.album), albumYearOf(hit.album)].filter(Boolean).join(FACT_GAP)
        : [hit.track.artist, hit.track.album].filter(Boolean).join(' - ');
  // 下拉里几类混排、没有组头，种类写在第二行开头；分了类的列表里写在行尾
  const mixed = onOpen !== undefined && hit.kind !== 'track';
  const content = (
    <>
      {hit.kind === 'artist' ? (
        <span className={styles.avatar} aria-hidden>
          <ArtistArt artist={hit.artist} />
        </span>
      ) : play ? (
        <CoverPlay playing={playing} onPlay={play}>
          <SongArt album={album} size={size} />
        </CoverPlay>
      ) : (
        <SongArt album={album} size={size} />
      )}
      <span className={styles.labels}>
        {!(option && !onOpen && hit.kind === 'track') && (
          <span className={styles.title}>{title}</span>
        )}
        {mixed ? (
          <span className={styles.line}>
            {[t(hit.kind === 'artist' ? 'search.kindArtist' : 'search.kindAlbum'), subtitle]
              .filter(Boolean)
              .join(FACT_GAP)}
          </span>
        ) : hit.kind === 'artist' ? (
          <Metadata className={styles.subtitle}>
            <MetadataItem icon={<AlbumIcon />}>{artistCounts[0]}</MetadataItem>
            <MetadataItem icon={<TextNumberListLtr16Regular />}>{artistCounts[1]}</MetadataItem>
          </Metadata>
        ) : hit.kind === 'album' ? (
          <Metadata className={styles.subtitle}>
            {albumArtistOf(hit.album) && (
              <MetadataItem icon={<MicRegular />} label={t('trackInfo.albumArtist')}>
                {albumArtistOf(hit.album)}
              </MetadataItem>
            )}
            {albumYearOf(hit.album) && (
              <MetadataItem icon={<CalendarLtr16Regular />} label={t('table.year')}>
                {albumYearOf(hit.album)}
              </MetadataItem>
            )}
          </Metadata>
        ) : option && !onOpen ? (
          <TrackLinkLabels track={hit.track} title={title} />
        ) : (
          <TrackMetadata
            className={styles.subtitle}
            artist={hit.track.artist ?? ''}
            album={hit.track.album ?? ''}
          />
        )}
      </span>
      {playing !== 'none' && (
        <PlayingMark active={playing === 'active'} label={t('table.nowPlaying')} />
      )}
      {!mixed && (
        <span className={styles.tail}>
          {hit.kind === 'artist'
            ? t('search.kindArtist')
            : hit.kind === 'album'
              ? t('search.kindAlbum')
              : durationText(hit.track.duration ?? 0)}
        </span>
      )}
      {/* 下拉里的行（带 `onOpen`）不出更多键。行本身是按钮，键用 span */}
      {onMenu && !onOpen && hit.kind !== 'artist' && (
        <span
          role="button"
          aria-label={t('common.more')}
          data-tip={t('common.more')}
          className={styles.more}
          onClick={(event) => {
            event.stopPropagation();
            const box = event.currentTarget.getBoundingClientRect();
            onMenu(hit, { x: box.left, y: box.bottom });
          }}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <MoreHorizontal16Regular />
        </span>
      )}
    </>
  );
  if (option)
    return (
      <div
        id={id}
        role="option"
        aria-selected={selected ?? false}
        aria-posinset={position}
        aria-setsize={total}
        className={styles.row}
        data-search-hit={encodeURIComponent(searchHitKey(hit))}
        data-play-row
        draggable={onDragStart !== undefined && hit.kind !== 'artist'}
        onDragStart={onDragStart && ((event) => onDragStart(hit, event))}
        data-playing={playing !== 'none' || undefined}
        data-selected={selected || undefined}
        data-focused={focused || undefined}
        data-tip={`${title}\n${subtitle}`}
        {...handlers}
      >
        {content}
      </div>
    );
  return (
    <button
      ref={button}
      type="button"
      data-search-hit={encodeURIComponent(searchHitKey(hit))}
      data-press-menu
      data-play-row
      data-playing={playing !== 'none' || undefined}
      className={styles.row}
      data-tip={`${title}\n${subtitle}`}
      draggable={onDragStart !== undefined && hit.kind !== 'artist'}
      onDragStart={onDragStart && ((event) => onDragStart(hit, event))}
      onClick={open}
      onContextMenu={handlers.onContextMenu}
    >
      {content}
    </button>
  );
});
