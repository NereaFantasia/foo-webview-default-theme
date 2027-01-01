import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useMemo, type ReactNode } from 'react';
import type { MessageKey } from '../../i18n/en.ts';
import { localeAtom, translateAtom } from '../../i18n/locale.ts';
import { useService } from '../../kit/useService.ts';
import { useObjectOpener } from '../../nav/ObjectLink.tsx';
import { onlineListKey, onlineListsKey } from '../../playback/onlineLists.ts';
import { onlineKey } from '../../playback/onlineTracks.ts';
import { playingOnlineKeyAtom } from '../../playback/playback.ts';
import { trackKeyOf } from '../../playback/playbackContract.ts';
import { onlineSeed } from '../../playback/radioSeed.ts';
import type { MusicAbout, MusicRelease } from '../../server/musicFacts.ts';
import type { MusicPlaylist, MusicRef, MusicTrack } from '../../server/musicObjects.ts';
import { onlineAddress } from '../../server/onlineAddress.ts';
import { durationText } from '../../table/cellText.ts';
import type { TablePoint } from '../../table/tableItems.ts';
import { InfoAction, InfoBars, InfoSection, InfoTable } from '../../track/info/InfoParts.tsx';
import { LinkedAlbum, LinkedArtists } from '../../track/TrackCredits.tsx';
import { musicArtistLinks, musicTrackLinks } from '../../track/trackLinks.ts';
import { useCreateStation } from '../../track/useCreateStation.ts';
import { RailSection } from '../home/RailSection.tsx';
import { discPositions } from '../online/onlineListRows.ts';
import { OnlineTopTrack } from '../online/OnlineTopTracks.tsx';
import { playbackPausedAtom } from '../playingAlbum.ts';
import { useBlockedTrack } from '../search/online/OnlineItems.tsx';
import { OnlineObjectMenu } from '../search/online/OnlineObjectMenu.tsx';
import { OnlinePlaylistTile, refKey } from '../search/online/OnlineTiles.tsx';
import { useOnlineDrag } from '../search/online/useOnlineDrag.ts';
import { useOnlineTileActions } from '../search/online/useOnlineTileActions.ts';
import { AlbumLines } from './SongAlbum.tsx';
import styles from './OnlineSections.module.css';

/** 「歌曲百科」：平台写的影视、获奖与标签；曲风与语种在页头 */
export function SongWiki({ about }: { readonly about: MusicAbout }) {
  const t = useAtomValueRawSync(translateAtom);
  const { screen, awards, tags } = about;
  if (!screen.length && !awards.length && !tags.length) return null;
  return (
    <InfoSection title={t('song.wiki')} name="wiki">
      <div className={styles.wiki}>
        <InfoTable
          rows={[
            [t('song.screen'), screen.join('\n')],
            [t('song.awards'), awards.join('\n')],
            [t('song.tags'), tags.join(t('trackInfo.roleSeparator'))],
          ]}
        />
      </div>
    </InfoSection>
  );
}

/** 列出的曲目数；起播时平台给出的全部曲目都进入队列 */
const SONGS_SHOWN = 10;

interface SongRowActions {
  readonly unblock: boolean | null;
  /** 从 `tracks` 的第 `index` 首起播，其余的接在后面 */
  onPlay(tracks: readonly MusicTrack[], index: number): void;
  onMenu(track: MusicTrack, at: TablePoint): void;
  onPlayMv(track: MusicTrack): void;
}

/** 几首别的歌，双击从那一首起播 */
function SongRows({
  tracks,
  sub,
  unblock,
  onPlay,
  onMenu,
  onPlayMv,
}: SongRowActions & {
  readonly tracks: readonly MusicTrack[];
  /** 曲名下面的一行 */
  sub(track: MusicTrack): ReactNode;
}) {
  const playing = useAtomValueRawSync(playingOnlineKeyAtom);
  const paused = useAtomValueRawSync(playbackPausedAtom);
  const drag = useOnlineDrag();
  return (
    <ul className={styles.similar}>
      {tracks.slice(0, SONGS_SHOWN).map((track, index) => (
        <OnlineTopTrack
          key={track.ref.id}
          track={track}
          sub={sub(track)}
          playing={onlineKey(track.ref) !== playing ? 'none' : paused ? 'paused' : 'active'}
          unblock={unblock}
          onPlay={() => onPlay(tracks, index)}
          onMenu={(at) => onMenu(track, at)}
          onDragStart={(event) => drag.tracks(event, [track], track)}
          onPlayMv={onPlayMv}
        />
      ))}
    </ul>
  );
}

/** 「相似歌曲」 */
export function SimilarSongs({
  seed,
  tracks,
  ...actions
}: SongRowActions & {
  /** 页面上的这一首，「创建电台」的种子 */
  readonly seed: MusicTrack;
  readonly tracks: readonly MusicTrack[];
}) {
  const t = useAtomValueRawSync(translateAtom);
  const station = useCreateStation(useMemo(() => onlineSeed(seed), [seed]));
  return (
    <InfoSection
      title={t('song.similar')}
      name="similar"
      action={
        station?.reason === null && (
          <InfoAction onClick={() => void station.run()}>{t('home.createStation')}</InfoAction>
        )
      }
    >
      <SongRows
        tracks={tracks}
        sub={(track) => <LinkedArtists artists={musicArtistLinks(track.artists)} tabIndex={-1} />}
        {...actions}
      />
    </InfoSection>
  );
}

/** 热门歌曲读取期间占位的各行宽度，百分比 */
const WAITING = [58, 42, 66, 50];

/** 第一位艺人的热门歌曲，平台没有相似歌曲时放在同一处。与页头的头像共用艺人页的数据 */
export function ArtistTopSongs({
  track,
  ...actions
}: SongRowActions & { readonly track: MusicTrack }) {
  const t = useAtomValueRawSync(translateAtom);
  const opener = useObjectOpener();
  const lists = useService(onlineListsKey);
  const artist = track.artists[0];
  const list = useMemo(
    () => (artist?.ref ? { kind: 'artist' as const, ref: artist.ref, title: artist.name } : null),
    [artist],
  );
  const state = useAtomValueRawSync(lists.lists).get(list ? onlineListKey(list) : '');
  useEffect(() => (list ? lists.want(list) : undefined), [lists, list]);
  const tracks = state?.items.filter((item) => item.ref.id !== track.ref.id) ?? [];
  if (!list) return null;
  const title = t('song.topSongs', { name: list.title });
  if (!tracks.length)
    return (
      (!state || state.phase === 'loading') && (
        <InfoSection title={title} name="similar">
          <InfoBars widths={WAITING} label={t('album.loading')} />
        </InfoSection>
      )
    );
  return (
    <InfoSection
      title={title}
      name="similar"
      action={
        <InfoAction onClick={() => void opener.open({ kind: 'onlineList', list })}>
          {t('song.openArtist')}
        </InfoAction>
      }
    >
      <SongRows
        tracks={tracks}
        sub={(item) => <LinkedAlbum album={musicTrackLinks(item).album} tabIndex={-1} />}
        {...actions}
      />
    </InfoSection>
  );
}

/** 「发行」：厂牌、编码与版权行 */
export function SongRelease({ release }: { readonly release: MusicRelease }) {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <InfoSection title={t('song.release')} name="release">
      <InfoTable
        rows={[
          [t('trackInfo.label'), release.label],
          ['ISRC', release.isrc],
          ['UPC', release.upc],
          [t('song.copyright'), release.copyright],
        ]}
      />
    </InfoSection>
  );
}

/** 「相关歌单」：一横排，放不下时翻页键在标题行右端 */
export function RelatedPlaylists({
  playlists,
  setNotice,
}: {
  readonly playlists: readonly MusicPlaylist[];
  setNotice(notice: MessageKey | null): void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const locale = useAtomValueRawSync(localeAtom).active;
  const { tileActions, menu, closeMenu } = useOnlineTileActions(setNotice);
  const compact = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 });
  if (!playlists.length) return null;
  return (
    <>
      <RailSection
        name="playlists"
        title={t('song.playlists')}
        items={playlists}
        keyOf={refKey}
        render={(playlist, side) => (
          <OnlinePlaylistTile
            playlist={playlist}
            size={side}
            detail={
              playlist.playCount === null
                ? undefined
                : t('home.onlinePlays', { plays: compact.format(playlist.playCount) })
            }
            {...tileActions(playlist)}
          />
        )}
      />
      <OnlineObjectMenu menu={menu} onClose={closeMenu} onFailed={setNotice} />
    </>
  );
}

/** `trackKeyOf` 认的身份；与端口、音质无关 */
const keyOf = (ref: MusicRef) =>
  trackKeyOf({ path: onlineAddress(1024, ref, '128k') ?? onlineKey(ref), subsong: 0 });

/** 「来自《专辑》」：平台上那张专辑的曲目 */
/** 曲目所属专辑的列表与读到的内容，挂着时保持读取；没有可打开的专辑时都为空 */
export function useTrackAlbum(album: MusicTrack['album'] | undefined) {
  const lists = useService(onlineListsKey);
  const list = useMemo(
    () => (album?.ref ? { kind: 'album' as const, ref: album.ref, title: album.title } : null),
    [album],
  );
  const state = useAtomValueRawSync(lists.lists).get(list ? onlineListKey(list) : '');
  useEffect(() => (list ? lists.want(list) : undefined), [lists, list]);
  return { list, state };
}

export function OnlineAlbumLines({
  track,
  unblock,
  onPlay,
  onMenu,
}: {
  readonly track: MusicTrack;
  readonly unblock: boolean | null;
  onPlay(tracks: readonly MusicTrack[], index: number): void;
  onMenu(track: MusicTrack, at: TablePoint): void;
}) {
  const drag = useOnlineDrag();
  const blocked = useBlockedTrack(unblock);
  const { list, state } = useTrackAlbum(track.album);
  const tracks = state?.items ?? [];
  // 只有一首的专辑，标热门没有意义
  const popular = tracks.length > 1 ? state?.about?.popular : undefined;
  if (!list || !tracks.length) return null;
  const positions = discPositions(tracks);
  return (
    <AlbumLines
      title={list.title}
      to={{ kind: 'onlineList', list }}
      current={keyOf(track.ref)}
      lines={tracks.map((row) => ({
        key: keyOf(row.ref),
        number: String(positions.get(row)),
        song: { ref: row.ref, title: row.title },
        duration: row.durationMs === null ? '' : durationText(row.durationMs / 1000),
        dimmed: blocked(row),
        popular: popular?.includes(row.ref.id) ?? false,
        explicit: row.explicit,
      }))}
      onPlay={(index) => onPlay(tracks, index)}
      onMenu={(index, at) => {
        const row = tracks[index];
        if (row) onMenu(row, at);
      }}
      onDragStart={(index, event) => {
        const row = tracks[index];
        if (row) drag.tracks(event, [row], row);
      }}
    />
  );
}
