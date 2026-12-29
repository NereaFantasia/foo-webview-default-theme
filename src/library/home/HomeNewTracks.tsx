import { useAtomValueRawSync } from 'jotai/react';
import { useContext, useState, type ReactNode } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { useService } from '../../kit/useService.ts';
import { objectOpenerKey } from '../../nav/objectOpener.ts';
import { onlineKey } from '../../playback/onlineTracks.ts';
import { playingOnlineKeyAtom } from '../../playback/playback.ts';
import { playingAudibleAtom } from '../../playback/playingTrack.ts';
import { DISCOVER_SUBJECT, type RecordedSource } from '../../playback/playbackSource.ts';
import type { MusicTrack } from '../../server/musicObjects.ts';
import { LinkedArtists } from '../../track/TrackCredits.tsx';
import { DownloadedMark, ExplicitMark, FavoriteStarMark, MvKey } from '../../track/TitleMarks.tsx';
import { musicTrackLinks } from '../../track/trackLinks.ts';
import { usePlayMv } from '../search/online/usePlayMv.ts';
import { Cover } from '../search/online/OnlineItems.tsx';
import { onlinePlayKey } from '../search/online/onlinePlay.ts';
import { useOnlineDrag } from '../search/online/useOnlineDrag.ts';
import { HomePageContext, useHomeServices } from './homeContext.ts';
import { HOME_NEW_TRACK_COUNT } from './homeOnline.ts';
import { HomeAreaTabs, HomeRow } from './HomeRow.tsx';
import { SkeletonTrackRail } from './HomeSkeleton.tsx';
import { PlatformInline, useRowMarks, useRowSource } from './HomeSourceMenu.tsx';
import { HomeTrackRail, HomeTrackRow } from './HomeTrackRow.tsx';
import { HomeTrackMenu, type HomeTrackMenuState } from './HomeTrackMenu.tsx';
import { useOpenDiscover } from './useOpenDiscover.ts';

/**
 * 新歌速递：平台按地区给的新歌，已去掉横幅与第一屏榜单露出的几首。标题后可换地区；在首页时点标题进发现页
 */
export function HomeNewTracks({
  rowWidth,
  tracks,
  loading,
}: {
  readonly rowWidth: number;
  readonly tracks: readonly MusicTrack[];
  /** 还在取，先占一排骨架 */
  readonly loading: boolean;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const home = useHomeServices();
  const area = useAtomValueRawSync(home.online.trackArea);
  const areas = useAtomValueRawSync(home.online.trackAreas);
  const openDiscover = useOpenDiscover();
  return (
    <OnlineTrackRow
      section="new-tracks"
      title={t('home.newTracks')}
      rowWidth={rowWidth}
      tracks={tracks}
      loading={loading}
      skeleton={HOME_NEW_TRACK_COUNT}
      onOpen={openDiscover}
      extra={
        <HomeAreaTabs
          label={t('home.newTracksArea')}
          areas={areas}
          value={area}
          onChange={home.online.setTrackArea}
        />
      }
    />
  );
}

/** 因为你听了《X》：与最近听过的一首相似的歌曲 */
export function HomeBecause({ rowWidth }: { readonly rowWidth: number }) {
  const t = useAtomValueRawSync(translateAtom);
  const read = useAtomValueRawSync(useHomeServices().online.because);
  if (read.status === 'failed') return null;
  const ready = read.status === 'ready' ? read.items : null;
  return (
    <OnlineTrackRow
      section="because"
      title={ready ? t('home.becauseOf', { title: ready.title }) : t('home.because')}
      rowWidth={rowWidth}
      tracks={ready?.tracks ?? []}
      loading={!ready}
      skeleton={HOME_NEW_TRACK_COUNT}
    />
  );
}

/** 风格推荐：平台首页的一组歌。只看一家时标题后写平台给的题目 */
export function HomeStyle({ rowWidth }: { readonly rowWidth: number }) {
  const t = useAtomValueRawSync(translateAtom);
  const read = useAtomValueRawSync(useHomeServices().online.style);
  if (read.status === 'failed') return null;
  return (
    <OnlineTrackRow
      section="style"
      title={t('home.style')}
      note={read.status === 'ready' ? read.items.title : null}
      rowWidth={rowWidth}
      tracks={read.status === 'ready' ? read.items.tracks : []}
      loading={read.status === 'loading'}
      skeleton={HOME_NEW_TRACK_COUNT}
    />
  );
}

/**
 * 在线曲目的一行。点封面从这一首起播整行，播放来源记作这一行；点标题进它的单曲页。没有曲目时整行不出。
 * `skeleton` 是读取中占位的首数；`playedFrom` 是记下的播放来源，不给时按所在页面与 `section` 记
 */
export function OnlineTrackRow({
  section,
  title,
  note,
  extra,
  onOpen,
  rowWidth,
  tracks,
  loading,
  skeleton,
  playedFrom,
}: {
  readonly section: string;
  readonly title: string;
  readonly note?: string | null;
  readonly extra?: ReactNode;
  readonly onOpen?: () => void;
  readonly rowWidth: number;
  readonly tracks: readonly MusicTrack[];
  readonly loading: boolean;
  readonly skeleton: number;
  readonly playedFrom?: RecordedSource;
}) {
  const home = useHomeServices();
  const objects = useService(objectOpenerKey);
  const player = useService(onlinePlayKey);
  const drag = useOnlineDrag();
  const page = useContext(HomePageContext);
  const [trackMenu, setTrackMenu] = useState<HomeTrackMenuState | null>(null);
  const playMv = usePlayMv(home.notify);
  const playingKey = useAtomValueRawSync(playingOnlineKeyAtom);
  const audible = useAtomValueRawSync(playingAudibleAtom);
  const used = tracks.map((track) => track.ref.platform);
  const platforms = useRowSource(used);
  const marks = useRowMarks(used);
  if (!tracks.length && !loading) return null;
  const subject = page === 'discover' ? `${DISCOVER_SUBJECT}${section}` : section;
  const source: RecordedSource = playedFrom ?? { kind: 'home', subject, name: title };
  const play = async (index: number) => {
    home.notify(null);
    if (!(await player.play(tracks, index, source))) home.notify('songs.playFailed');
  };
  return (
    <HomeRow
      section={section}
      title={title}
      source={platforms}
      note={note}
      loading={loading && !tracks.length}
      extra={extra}
      onOpen={onOpen}
    >
      {loading && !tracks.length ? (
        <SkeletonTrackRail id={section} label={title} rowWidth={rowWidth} tracks={skeleton} />
      ) : (
        <HomeTrackRail
          id={section}
          label={title}
          rowWidth={rowWidth}
          items={tracks}
          keyOf={(track) => track.ref.id}
          render={(track, index) => {
            const links = musicTrackLinks(track);
            const song = links.song?.ref;
            return (
              <HomeTrackRow
                key={track.ref.id}
                id={track.ref.id}
                title={track.title}
                art={<Cover src={track.artwork} size={40} />}
                badge={
                  <>
                    {track.explicit && <ExplicitMark />}
                    <FavoriteStarMark kind="track" target={track.ref} />
                    <DownloadedMark track={track.ref} />
                    {track.mv && <MvKey onPlay={() => playMv(track)} />}
                  </>
                }
                mark={marks && <PlatformInline mark={marks(track.ref.platform)} />}
                artists={(className) => (
                  <LinkedArtists artists={links.artists} className={className} tabIndex={-1} />
                )}
                playing={
                  onlineKey(track.ref) !== playingKey ? 'none' : audible ? 'active' : 'paused'
                }
                onPlay={() => void play(index)}
                onOpen={song ? () => void objects.open(song) : undefined}
                onDragStart={(event) => drag.tracks(event, [track], track)}
                onMenu={(at) => setTrackMenu({ at, tracks: [track], play: () => void play(index) })}
              />
            );
          }}
        />
      )}
      <HomeTrackMenu opened={trackMenu} onClose={() => setTrackMenu(null)} />
    </HomeRow>
  );
}
