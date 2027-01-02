import type { Track } from 'foo-webview-sdk';
import { fb } from 'foo-webview-sdk/bridge';
import { atom } from 'jotai/vanilla';
import { mainHistoryAtom } from '../nav/navHistory.ts';
import type { MusicClient } from '../playback/musicClient.ts';
import type { AppServices } from './services.ts';
import { shownPageOf } from '../shell/right-card/rightCard.ts';
import type { ListenHistoryService } from '../playback/listenHistory.ts';
import { startTrackInfo, type TrackInfoHost } from '../track/info/trackInfo.ts';
import type { TrackInfoTarget } from '../shell/track-info/trackInfoTarget.ts';
import { NO_SOUND } from '../track/info/trackSound.ts';
import type { TableTrack } from '../table/tableItems.ts';
import { startTrackSound, type TrackSoundOptions } from './trackSound.ts';

/** 表格省略的字段按 SDK 的未知值表示，不从合并署名反推多值标签 */
export function infoTrackFromRow(row: TableTrack): Track {
  return {
    ...row,
    artists: [...(row.artists ?? [])],
    albumArtists: [...(row.albumArtists ?? [])],
    albumArtist: row.albumArtist ?? '',
    genre: row.genre ?? '',
    genres: [],
    date: row.date ?? '',
    codec: row.codec ?? '',
    bitrate: row.bitrate ?? 0,
    sampleRate: row.sampleRate ?? 0,
    channels: row.channels ?? 0,
    fileSize: row.fileSize ?? -1,
  };
}

export function startTrackInfoIntegration(
  {
    store,
    rightCard,
    music,
    listens,
    sound,
  }: Pick<AppServices, 'store'> & {
    readonly rightCard: Pick<AppServices['rightCard'], 'card'>;
    /** 在线曲目的画面参数与资料从这里要；不给时不出「视频」节，也没有平台的规格与分析 */
    readonly music?: Pick<MusicClient, 'videoFormat' | 'facts' | 'about'>;
    /** 收听记录从这里查；不给时在线曲目没有热度、制作名单与播放次数 */
    readonly listens?: Pick<ListenHistoryService, 'count'>;
    /** 整首解码的声音数据；不给时没有「声音」节 */
    readonly sound?: Pick<TrackSoundOptions, 'analysis' | 'cache'>;
  },
  target: TrackInfoTarget,
  host: TrackInfoHost = fb,
  documentState: Pick<Document, 'visibilityState'> &
    Pick<EventTarget, 'addEventListener' | 'removeEventListener'> = document,
) {
  const visible = atom(documentState.visibilityState !== 'hidden');
  const updateVisibility = () => store.set(visible, documentState.visibilityState !== 'hidden');
  documentState.addEventListener('visibilitychange', updateVisibility);
  const active = atom((get) => {
    return (
      get(visible) &&
      get(mainHistoryAtom).place.id !== 'nowPlaying' &&
      shownPageOf(get(rightCard.card.view)) === 'info'
    );
  });
  const service = startTrackInfo(
    store,
    {
      track: target.track,
      active,
      ...(music
        ? {
            videoFormat: (ref) => music.videoFormat(ref),
            // 只有 Apple Music 的资料带各档规格与音频分析；其他平台取它要多发请求，这一页不取
            about: (ref) => (ref.platform === 'am' ? music.about(ref) : Promise.resolve(null)),
          }
        : {}),
      ...(music && listens
        ? {
            facts: (ref) => music.facts(ref),
            plays: (ref) => listens.count(ref),
          }
        : {}),
    },
    host,
  );
  const measured = sound && startTrackSound(store, { track: target.track, active, ...sound });
  return {
    service,
    target,
    sound: measured?.sound ?? atom(NO_SOUND),
    dispose() {
      documentState.removeEventListener('visibilitychange', updateVisibility);
      service.dispose();
      measured?.dispose();
    },
  };
}

export type TrackInfoIntegration = ReturnType<typeof startTrackInfoIntegration>;
