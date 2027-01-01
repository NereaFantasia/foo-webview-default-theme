import { Spinner } from '@fluentui/react-components';
import type { LibraryTrackPartial } from 'foo-webview-sdk';
import { useAtomValueRawSync } from 'jotai/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { MessageKey } from '../../../i18n/en.ts';
import { localeAtom, translateAtom } from '../../../i18n/locale.ts';
import { useService } from '../../../kit/useService.ts';
import { musicStatusKey } from '../../../playback/musicStatus.ts';
import { onlineKey } from '../../../playback/onlineTracks.ts';
import { playingOnlineKeyAtom } from '../../../playback/playback.ts';
import { playingAudibleAtom } from '../../../playback/playingTrack.ts';
import type { MusicTrack } from '../../../server/musicObjects.ts';
import type { TablePoint } from '../../../table/tableItems.ts';
import { PageNotice } from '../../../kit/PageNotice.tsx';
import { PlatformMark } from '../../../playback/PlatformMark.tsx';
import { PLATFORM_LABELS } from '../../../playback/musicPlatforms.ts';
import { pluralAtom } from '../../../i18n/plural.ts';
import { ResultZone } from '../overview/Overview.tsx';
import { TrackColumns } from '../overview/TrackColumns.tsx';
import { SearchResultList } from '../SearchResultList.tsx';
import { sameSong } from '../../../track/sameRecording.ts';
import {
  NcmSetupPanel,
  OnlineNoResults,
  OnlineSearchFailed,
  OnlineUnavailable,
} from './OnlineEmpty.tsx';
import { ONLINE_KIND_LABELS, ONLINE_KIND_OF } from './onlineCategories.ts';
import { OnlineCompactRow, OnlineTrackRow, useBlockedTrack, useUnblock } from './OnlineItems.tsx';
import { OnlineKindGrid } from './OnlineKindGrid.tsx';
import { OnlineMore } from './OnlineMore.tsx';
import { OnlineObjectMenu } from './OnlineObjectMenu.tsx';
import { OnlineOverview } from './OnlineOverview.tsx';
import { onlinePlayKey, onlineSearchSource } from './onlinePlay.ts';
import type { OnlineCategory, OnlineSearch } from './onlineSearch.ts';
import { onlineSourcesKey } from './onlineSources.ts';
import { OnlineTrackMenu } from './OnlineTrackMenu.tsx';
import { usePreviewOnlineTrack } from './usePreviewOnlineTrack.ts';
import { useOnlineTileActions } from './useOnlineTileActions.ts';
import styles from './OnlineResults.module.css';
import { AlbumsWithElsewhere } from './ElsewhereAlbums.tsx';
import { elsewhereHeadings } from './ElsewhereMark.tsx';
import { useOpenElsewhere } from './useElsewhere.ts';
import { useAlbumSupplement, useSearchSupplement } from './useSearchSupplement.ts';
import { usePlayMv } from './usePlayMv.ts';
import { useWatchMv } from './useWatchMv.ts';

const TRACK_CELL = { width: null, height: 40, stretch: true } as const;
const keyOfTrack = (track: MusicTrack) => onlineKey(track.ref);
const playsOnEnter = () => true;

export interface OnlineSectionProps {
  readonly text: string;
  readonly search: OnlineSearch;
  readonly category: OnlineCategory;
  /** 媒体库已取到的曲目：在线曲目里与它们同一首的不出 */
  readonly localTracks: readonly LibraryTrackPartial[];
  /** 外层的滚动区，曲目表按它虚拟化 */
  readonly scroller: HTMLElement | null;
  /** 只看这个平台的某一类：点区标题与节标题 */
  onCategory(category: OnlineCategory): void;
}

/**
 * 与媒体库合看时的在线一区，区标题写平台名。「全部」照在线总览排，其余分类列出取到的全部并接着取；
 * 第一页由结果页取；失败、没下载组件与没有结果的提示只占这一区
 */
export function OnlineSection({
  text,
  search,
  category,
  localTracks,
  scroller,
  onCategory,
}: OnlineSectionProps) {
  const t = useAtomValueRawSync(translateAtom);
  const { active: locale } = useAtomValueRawSync(localeAtom);
  const format = new Intl.NumberFormat(locale);
  const status = useService(musicStatusKey);
  const sources = useService(onlineSourcesKey);
  const options = useAtomValueRawSync(sources.options);
  const plural = useAtomValueRawSync(pluralAtom);
  const videos = useAtomValueRawSync(sources.videos);
  const player = useService(onlinePlayKey);
  const unblock = useUnblock();
  const blocked = useBlockedTrack(unblock);
  const playing = useAtomValueRawSync(playingOnlineKeyAtom);
  const audible = useAtomValueRawSync(playingAudibleAtom);
  const platform = useAtomValueRawSync(search.platform);
  const kinds = {
    artist: useAtomValueRawSync(search.kinds.artist),
    album: useAtomValueRawSync(search.kinds.album),
    track: useAtomValueRawSync(search.kinds.track),
    playlist: useAtomValueRawSync(search.kinds.playlist),
    mv: useAtomValueRawSync(search.kinds.mv),
  };
  const searchable = useAtomValueRawSync(search.searchable);
  const reload = useCallback(() => search.load(searchable), [search, searchable]);
  useEffect(() => status.refresh(), [status]);
  const [notice, setNotice] = useState<MessageKey | null>(null);
  const playMv = usePlayMv(setNotice);
  const watchMv = useWatchMv(setNotice);
  const preview = usePreviewOnlineTrack();
  const [active, setActive] = useState<string | null>(null);
  const [menu, setMenu] = useState<{
    readonly at: TablePoint;
    readonly tracks: readonly MusicTrack[];
    readonly modal?: boolean;
  } | null>(null);
  const { tileActions, menu: objectMenu, closeMenu } = useOnlineTileActions(setNotice);
  const tracks = useMemo(
    () => kinds.track.items.filter((track) => !localTracks.some((row) => sameSong(row, track))),
    [kinds.track.items, localTracks],
  );
  const found = useSearchSupplement(
    text,
    platform,
    kinds.track.items,
    kinds.track.status === 'ready' &&
      tracks.length > 0 &&
      !videos &&
      (category === 'all' || category === 'tracks'),
  );
  const elsewhere = useMemo(
    () => found.filter((track) => !localTracks.some((row) => sameSong(row, track))),
    [found, localTracks],
  );
  const listedTracks = useMemo(() => [...elsewhere, ...tracks], [elsewhere, tracks]);
  const openElsewhere = useOpenElsewhere();
  const elsewhereAlbums = useAlbumSupplement(
    text,
    platform,
    kinds.album.items,
    kinds.album.status === 'ready' && !videos && (category === 'all' || category === 'albums'),
  );
  const play = useCallback(
    (track: MusicTrack): unknown => {
      setNotice(null);
      if (watchMv(track)) return undefined;
      const index = tracks.indexOf(track);
      // 别的平台的歌不在这一批结果里，单独放
      const playing =
        index < 0
          ? player.play([track], 0, onlineSearchSource(text))
          : player.play(tracks, index, onlineSearchSource(text));
      return playing.then((ok) => {
        if (!ok) setNotice('songs.playFailed');
      });
    },
    [player, tracks, text, watchMv],
  );
  const activate = useCallback(
    (track: MusicTrack): unknown => {
      setActive(keyOfTrack(track));
      const foreign = elsewhere.includes(track);
      return foreign || blocked(track) ? openElsewhere(track, foreign) : play(track);
    },
    [play, blocked, elsewhere, openElsewhere],
  );
  const openMenu = useCallback(
    (track: MusicTrack, at: TablePoint, selection: readonly MusicTrack[] = [track]) => {
      setActive(keyOfTrack(track));
      setMenu({ at, tracks: selection });
    },
    [],
  );
  /** 最佳匹配、视频与 MV 画成卡片，菜单是模态的 */
  const openCardMenu = useCallback((track: MusicTrack, at: TablePoint) => {
    setActive(keyOfTrack(track));
    setMenu({ at, tracks: [track], modal: true });
  }, []);

  const kindOf = category === 'all' ? null : ONLINE_KIND_OF[category];
  const wanted = kindOf ? [kindOf] : searchable;
  const states = wanted.map((kind) => kinds[kind]);
  const failures = states.flatMap((state) => (state.status === 'failed' ? [state.failure] : []));
  const failedKinds = wanted.filter((kind) => kinds[kind].status === 'failed');
  const pending = wanted.filter(
    (kind) => kinds[kind].status === 'idle' || kinds[kind].status === 'loading',
  );
  const settled = pending.length === 0;
  const empty = settled && states.every((state) => state.items.length === 0);
  const rowProps = (track: MusicTrack) => ({
    track,
    playing: onlineKey(track.ref) === playing,
    paused: !audible,
    unblock,
    onPlayMv: playMv,
  });
  const listProps = {
    keyOf: keyOfTrack,
    label: t(videos ? 'online.videos' : 'search.tracks'),
    view: 'online-tracks',
    scroller,
    active,
    onActive: setActive,
    onLand: preview,
    onActivate: activate,
    onMenu: openMenu,
  };
  const body = () => {
    if (failures.includes('not-installed')) return <NcmSetupPanel onReady={reload} />;
    if (failures.includes('backend-unavailable')) return <OnlineUnavailable onRetry={reload} />;
    if (settled && failures.length === states.length)
      return <OnlineSearchFailed platform={platform} onRetry={reload} />;
    if (empty) return <OnlineNoResults platform={platform} text={text} />;
    if (category === 'all')
      return (
        <OnlineOverview
          text={text}
          pending={pending}
          artists={kinds.artist.items}
          albums={kinds.album.items}
          tracks={tracks}
          playlists={kinds.playlist.items}
          mvs={kinds.mv.items}
          elsewhere={elsewhere}
          elsewhereAlbums={elsewhereAlbums}
          onChoose={onCategory}
          onPlay={activate}
          tileActions={tileActions}
          videos={videos}
          onTrackMenu={openCardMenu}
          renderTracks={(items, foreign = false) => (
            <TrackColumns
              {...listProps}
              items={items}
              renderItem={(track, props) => (
                <OnlineCompactRow {...props} {...rowProps(track)} foreign={foreign} />
              )}
            />
          )}
        />
      );
    if (!settled)
      return <Spinner className={styles.spinner} size="small" aria-label={t('album.loading')} />;
    if (category === 'tracks' && !videos)
      return (
        <div className={`${styles.table} ${styles.flush}`}>
          <SearchResultList
            {...listProps}
            items={listedTracks}
            headings={elsewhereHeadings(t, platform, elsewhere, tracks)}
            cell={TRACK_CELL}
            playsOnEnter={playsOnEnter}
            renderItem={(track, props) => (
              <OnlineTrackRow {...props} {...rowProps(track)} foreign={elsewhere.includes(track)} />
            )}
            onAll={async () => tracks}
          />
        </div>
      );
    const grid = (
      <OnlineKindGrid
        category={category}
        centered={false}
        artists={kinds.artist}
        albums={kinds.album.items}
        playlists={kinds.playlist.items}
        tracks={category === 'mvs' ? kinds.mv.items : tracks}
        videos={videos}
        scroller={scroller}
        tileActions={tileActions}
        onPlay={activate}
        onTrackMenu={openCardMenu}
      />
    );
    if (category !== 'albums') return grid;
    return (
      <AlbumsWithElsewhere platform={platform} albums={elsewhereAlbums} tileActions={tileActions}>
        {grid}
      </AlbumsWithElsewhere>
    );
  };
  const counted = (value: number | null, one: MessageKey, many: MessageKey) =>
    value ? [t(plural(value, one, many), { count: format.format(value) })] : [];
  const counts = [
    ...(category === 'all' || category === 'artists'
      ? counted(kinds.artist.total, 'search.artistCountOne', 'search.artistCount')
      : []),
    ...(category === 'all' || category === 'albums'
      ? counted(kinds.album.total, 'search.albumCountOne', 'search.albumCount')
      : []),
    ...(category === 'all' || category === 'tracks'
      ? counted(kinds.track.total, 'album.menuTracksOne', 'album.menuTracks')
      : []),
  ];
  const listed = kindOf && kinds[kindOf];
  return (
    <ResultZone
      title={t(PLATFORM_LABELS[platform])}
      mark={
        <PlatformMark logo={options.find((option) => option.platform === platform)?.logo ?? null} />
      }
      counts={counts}
      onOpen={() => onCategory(category)}
      busy={!settled}
      dataset={{ 'data-online-section': true }}
    >
      {/* 部分类别失败：已取到的照常画，提示放在上面 */}
      {settled && failures.length > 0 && failures.length < states.length && (
        <PageNotice intent="warning" action={{ label: t('album.retry'), run: reload }}>
          {t('online.partialFailed', {
            kinds: new Intl.ListFormat(locale, { type: 'conjunction' }).format(
              failedKinds.map((kind) => t(ONLINE_KIND_LABELS[kind])),
            ),
          })}
        </PageNotice>
      )}
      {notice && (
        <PageNotice intent="warning" onDismiss={() => setNotice(null)}>
          {t(notice)}
        </PageNotice>
      )}
      {body()}
      {listed && settled && (
        <OnlineMore
          more={listed.cursor !== null}
          loadingMore={listed.loadingMore}
          moreFailed={listed.moreFailed}
          scroller={scroller}
          onMore={() => void search.more(kindOf)}
        />
      )}
      <OnlineTrackMenu
        menu={menu}
        onClose={() => setMenu(null)}
        onPlay={(picked) => {
          if (picked.length === 1 && picked[0]) play(picked[0]);
          else
            void player.play(picked, 0, onlineSearchSource(text)).then((ok) => {
              if (!ok) setNotice('songs.playFailed');
            });
        }}
        onQueued={(ok) => setNotice(ok ? null : 'online.queueFailed')}
        onFailed={setNotice}
      />
      <OnlineObjectMenu menu={objectMenu} onClose={closeMenu} onFailed={setNotice} />
    </ResultZone>
  );
}
