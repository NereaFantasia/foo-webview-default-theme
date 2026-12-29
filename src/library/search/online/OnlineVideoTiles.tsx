import { useAtomValueRawSync } from 'jotai/react';
import { useState } from 'react';
import { localeAtom, translateAtom } from '../../../i18n/locale.ts';
import { useService } from '../../../kit/useService.ts';
import { objectOpenerKey } from '../../../nav/objectOpener.ts';
import { musicClientKey } from '../../../playback/musicClient.ts';
import { onlineCoverUrl } from '../../../playback/onlineTracks.ts';
import type { MusicPlaylist, MusicTrack } from '../../../server/musicObjects.ts';
import { durationText } from '../../../table/cellText.ts';
import type { TablePoint } from '../../../table/tableItems.ts';
import type { ObjectTileActions } from '../../cover-tile/ObjectTile.tsx';
import { VIDEO_GRID_SHAPE, VideoTile } from '../../cover-tile/VideoTile.tsx';
import { homeAgo } from '../../home/homeModel.ts';
import { artistNames } from './OnlineItems.tsx';
import { useOnlineDrag } from './useOnlineDrag.ts';

/** 播放次数写成「369.6万次播放」，发布日期写成「去年」这类说法；缺的那项答 null */
function useVideoMeta() {
  const t = useAtomValueRawSync(translateAtom);
  const locale = useAtomValueRawSync(localeAtom).active;
  const [now] = useState(() => Date.now());
  return (plays: number | null | undefined, date: string | null | undefined) => {
    const count =
      plays === null || plays === undefined
        ? null
        : new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(
            plays,
          );
    const at = date ? Date.parse(`${date}T00:00:00`) : Number.NaN;
    return {
      plays: count === null ? null : t('onlineList.plays', { count }),
      when: Number.isNaN(at) ? null : homeAgo(at, now, locale),
    };
  };
}

const durationOf = (ms: number | null) => (ms === null ? '' : durationText(ms / 1000));

/** 画面与头像按显示的设备像素要图 */
function sized(url: string | null | undefined, css: number): string | null {
  return url ? onlineCoverUrl(url, css * (globalThis.devicePixelRatio || 1)) : null;
}

const ART_HEIGHT = VIDEO_GRID_SHAPE.size * (VIDEO_GRID_SHAPE.ratio ?? 1);
const AVATAR = 32;

/**
 * 一个视频（曲目本身是视频）：点画面或文字起播；鼠标停在画面上时预览平台的缩略图。
 * 属于合集时点「合集」标记打开合集的列表页，定位到这个视频
 */
export function OnlineVideoTrackTile({
  track,
  onPlay,
  onMenu,
}: {
  readonly track: MusicTrack;
  onPlay(): void;
  onMenu(at: TablePoint): void;
}) {
  const meta = useVideoMeta();
  const drag = useOnlineDrag();
  const music = useService(musicClientKey);
  const opener = useService(objectOpenerKey);
  const seconds = track.durationMs === null ? 0 : track.durationMs / 1000;
  const series = track.series;
  return (
    <VideoTile
      art={sized(track.artwork, ART_HEIGHT)}
      title={track.title}
      duration={durationOf(track.durationMs)}
      parts={null}
      avatar={sized(track.artists[0]?.avatar, AVATAR)}
      byline={artistNames(track)}
      {...meta(track.playCount, track.releaseDate)}
      dataset={{ 'data-online-video': track.ref.id }}
      {...(track.video && seconds > 0
        ? { scrub: { load: () => music.videoShots(track.ref), seconds } }
        : {})}
      {...(series
        ? {
            // 卡片不知道合集的名字，列表页取到后再显示
            onSeries: () =>
              void opener.open({
                kind: 'onlineList',
                list: { kind: 'playlist', ref: series, title: '', focus: track.ref.id },
              }),
          }
        : {})}
      onOpen={onPlay}
      onMenu={onMenu}
      onDragStart={(event) => drag.tracks(event, [track], track)}
    />
  );
}

/** 多 P 视频：点画面或文字打开分 P 列表 */
export function OnlineVideoListTile({
  playlist,
  onOpen,
  onMenu,
}: { readonly playlist: MusicPlaylist } & ObjectTileActions) {
  const meta = useVideoMeta();
  const drag = useOnlineDrag();
  const video = playlist.video;
  return (
    <VideoTile
      art={sized(playlist.cover, ART_HEIGHT)}
      title={playlist.title}
      duration={durationOf(video?.durationMs ?? null)}
      parts={playlist.trackCount}
      avatar={sized(video?.owner?.avatar, AVATAR)}
      byline={video?.owner?.name ?? ''}
      {...meta(playlist.playCount, video?.releaseDate)}
      dataset={{ 'data-online-video-list': playlist.ref.id }}
      onOpen={onOpen}
      onMenu={onMenu}
      onDragStart={(event) => drag.list(event, playlist)}
    />
  );
}
