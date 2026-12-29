import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useState } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { useService } from '../../kit/useService.ts';
import { onlineListsKey } from '../../playback/onlineLists.ts';
import type { MusicTrack } from '../../server/musicObjects.ts';
import type { TablePoint } from '../../table/tableItems.ts';
import { CoverGrid } from '../cover-tile/CoverGrid.tsx';
import { VIDEO_GRID_SHAPE } from '../cover-tile/VideoTile.tsx';
import { onlinePlayKey } from '../search/online/onlinePlay.ts';
import { refKey } from '../search/online/OnlineTiles.tsx';
import { OnlineVideoTrackTile } from '../search/online/OnlineVideoTiles.tsx';
import { usePlayVideo } from '../search/online/usePlayMv.ts';
import { DISCOVER_SUBJECT } from '../../playback/playbackSource.ts';
import { useHomeServices } from './homeContext.ts';
import type { RailShape } from './homeRail.ts';
import { HomeRail } from './HomeRail.tsx';
import { HomeRow } from './HomeRow.tsx';
import { SkeletonRail, TileSkeleton } from './HomeSkeleton.tsx';
import { useRowSource } from './HomeSourceMenu.tsx';
import { HomeTrackMenu, type HomeTrackMenuState } from './HomeTrackMenu.tsx';

const VIDEO_SHAPE: RailShape = { min: 240, max: 300, per: 4 };

/** 平台在推的视频：B 站的平铺成网格，从点的那一条起依次播放；别家的 MV 排成一行，只插播这一支 */
export function HomeVideos({ rowWidth }: { readonly rowWidth: number }) {
  const t = useAtomValueRawSync(translateAtom);
  const { online } = useHomeServices();
  const read = useAtomValueRawSync(online.videos);
  const chosen = useAtomValueRawSync(online.source);
  if (read.status === 'failed') return null;
  const items = read.status === 'ready' ? read.items : [];
  if (chosen === 'all' || chosen === 'bl')
    return <VideoGrid section="bili-hot" title={t('home.biliHot')} tracks={items} />;
  return (
    <MvRail
      title={t('home.newVideos')}
      rowWidth={rowWidth}
      tracks={items}
      loading={read.status === 'loading'}
    />
  );
}

/** B 站的每周音乐榜，单看 B 站时整张平铺在音乐区热门下面 */
export function HomeBiliWeekly() {
  const t = useAtomValueRawSync(translateAtom);
  const { online } = useHomeServices();
  const lists = useService(onlineListsKey);
  const read = useAtomValueRawSync(online.charts);
  const chart = read.status === 'ready' ? read.items[0]?.chart.ref : undefined;
  const [tracks, setTracks] = useState<readonly MusicTrack[]>([]);
  useEffect(() => {
    if (!chart) return;
    let current = true;
    void lists.tracks({ kind: 'playlist', ref: chart }).then((found) => {
      if (current && found) setTracks(found);
    });
    return () => {
      current = false;
    };
  }, [lists, chart]);
  return <VideoGrid section="bili-weekly" title={t('home.biliWeekly')} tracks={tracks} />;
}

function VideoGrid({
  section,
  title,
  tracks,
}: {
  readonly section: string;
  readonly title: string;
  readonly tracks: readonly MusicTrack[];
}) {
  const home = useHomeServices();
  const player = useService(onlinePlayKey);
  const source = useRowSource(tracks.map((track) => track.ref.platform));
  const [menu, setMenu] = useState<HomeTrackMenuState | null>(null);
  if (!tracks.length) return null;
  const play = async (track: MusicTrack) => {
    home.notify(null);
    const subject = `${DISCOVER_SUBJECT}${section}`;
    if (!(await player.play(tracks, tracks.indexOf(track), { kind: 'home', subject, name: title })))
      home.notify('songs.playFailed');
  };
  return (
    <HomeRow section={section} title={title} source={source}>
      <CoverGrid
        shape={VIDEO_GRID_SHAPE}
        label={title}
        items={tracks}
        keyOf={refKey}
        render={(track) => (
          <OnlineVideoTrackTile
            track={track}
            onPlay={() => void play(track)}
            onMenu={(at) =>
              setMenu({ at, tracks: [track], modal: true, play: () => void play(track) })
            }
          />
        )}
      />
      <HomeTrackMenu opened={menu} onClose={() => setMenu(null)} />
    </HomeRow>
  );
}

function MvRail({
  title,
  rowWidth,
  tracks,
  loading,
}: {
  readonly title: string;
  readonly rowWidth: number;
  readonly tracks: readonly MusicTrack[];
  readonly loading: boolean;
}) {
  const home = useHomeServices();
  const playVideo = usePlayVideo(home.notify);
  const [menu, setMenu] = useState<HomeTrackMenuState | null>(null);
  if (!loading && !tracks.length) return null;
  const watch = (track: MusicTrack) => {
    home.notify(null);
    void playVideo(track);
  };
  const open = (track: MusicTrack, at: TablePoint) =>
    setMenu({ at, tracks: [track], modal: true, play: () => watch(track) });
  const rail = { id: 'videos', label: title, rowWidth, shape: VIDEO_SHAPE };
  return (
    <HomeRow section="videos" title={title} loading={loading}>
      {loading ? (
        <SkeletonRail {...rail} items={VIDEO_SHAPE.per + 1}>
          <TileSkeleton ratio={16 / 9} />
        </SkeletonRail>
      ) : (
        <HomeRail
          {...rail}
          items={tracks}
          keyOf={refKey}
          render={(track) => (
            <OnlineVideoTrackTile
              track={track}
              onPlay={() => watch(track)}
              onMenu={(at) => open(track, at)}
            />
          )}
        />
      )}
      <HomeTrackMenu opened={menu} onClose={() => setMenu(null)} />
    </HomeRow>
  );
}
