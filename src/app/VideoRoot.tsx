import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useAtomValueRawSync } from 'jotai/react';
import { atom } from 'jotai/vanilla';
import { CapsuleVolume } from '../playback/volume/CapsuleVolume.tsx';
import { SEEK_FOCUS } from '../playback/controls/playerFocus.ts';
import { SeekBar, type SeekBarProps } from '../playback/seek/SeekBar.tsx';
import { createSeekStepper } from '../playback/seekStepper.ts';
import { currentTrackAtom, playbackAtom } from '../playback/playback.ts';
import { AudioStreamButton, AudioStreamSubmenu } from '../playback/AudioStreamMenu.tsx';
import { positionOf, volumeScaleAtom } from '../playback/volumeScale.ts';
import { displayTitle, nowPlayingAtom } from '../playback/now-playing/nowPlaying.ts';
import { trackKeyOf } from '../playback/playbackContract.ts';
import { CaptionButtons } from '../shell/CaptionButtons.tsx';
import { infoFilePath } from '../track/info/trackInfoModel.ts';
import type { AppServices } from './services.ts';
import { VideoContext, type VideoPlayback } from '../video/videoContext.ts';
import { loadVideoQuality, preferredTier, videoQualityAtom } from '../video/videoQualityPref.ts';
import { startVideo, type VideoService } from '../video/videoService.ts';
import styles from './VideoRoot.module.css';
import { VideoEntryContext } from '../nav/videoEntry.ts';
import { VideoEntry } from '../video/VideoEntry.tsx';
import { historyAtom } from '../nav/navHistory.ts';
import { START_PLACE } from '../nav/places.ts';
import { useService } from '../kit/useService.ts';
import { foldersKey } from '../library/folders/foldersServices.ts';
import {
  ONLINE_PLAY_LIMIT,
  onlineListSource,
  onlinePlayKey,
} from '../library/search/online/onlinePlay.ts';
import { useInterject } from '../library/search/online/usePlayMv.ts';
import { allOnlineTracks } from '../playback/onlineLists.ts';
import { objectOpenerKey } from '../nav/objectOpener.ts';
import { localeAtom, localeKey } from '../i18n/locale.ts';
import { settingsNavKey } from '../settings/settingsNav.ts';
import { VideoSettingsContext } from '../settings/videoSettingsContext.ts';
import { startSubtitles, type SubtitlesService } from '../video/subtitles/subtitles.ts';
import { VideoSettings } from './VideoSettings.tsx';
import { musicClientKey } from '../playback/musicClient.ts';
import { requestedMvAtom } from '../playback/onlineLaunch.ts';
import { progressStyleAtom } from '../theme/playerBarStyle.ts';

/** 视频页的进度条：粗细与有无手柄跟着设置里播放栏的「进度条样式」 */
function VideoSeekBar(decor: Pick<SeekBarProps, 'marks' | 'preview'>) {
  const progress = useAtomValueRawSync(progressStyleAtom);
  return (
    <SeekBar
      interactive
      thickness={progress === 'bar' ? 6 : 4}
      thumb={progress !== 'bar'}
      clock
      {...SEEK_FOCUS}
      {...decor}
    />
  );
}

export function VideoRoot({
  services,
  children,
}: {
  readonly services: Pick<AppServices, 'store' | 'playback' | 'history' | 'backend'>;
  readonly children: ReactNode;
}) {
  const { store, playback, history, backend } = services;
  const music = useService(musicClientKey);
  const folders = useService(foldersKey);
  const onlinePlay = useService(onlinePlayKey);
  const interject = useInterject();
  const objects = useService(objectOpenerKey);
  const locale = useService(localeKey);
  const settingsNav = useService(settingsNavKey);
  const [service, setService] = useState<VideoService | null>(null);
  const [expanded, expand] = useState(false);
  const closeVideo = () => {
    if (store.get(historyAtom).place.id !== 'video') return;
    if (!history.back()) history.navigate(START_PLACE);
  };
  const state = useMemo(
    () =>
      atom<VideoPlayback>((get) => {
        const value = get(playbackAtom);
        const cover = get(nowPlayingAtom);
        return {
          connected: value.status === 'connected',
          playing: value.state === 'playing',
          canSeek: value.canSeek,
          position: value.position,
          duration: value.duration,
          title: value.track ? displayTitle(value.track) : '',
          cover: cover.key === trackKeyOf(value.track) ? cover.cover : null,
          file: value.track ? infoFilePath(value.track) : null,
          opened: value.opened,
          resuming: value.resuming,
          stalled: value.stalled,
          volume: Math.round(positionOf(value.volumeDb, get(volumeScaleAtom))),
          muted: value.muted,
        };
      }),
    [],
  );
  useEffect(() => {
    loadVideoQuality(store);
    const next = startVideo(
      store,
      currentTrackAtom,
      undefined,
      (seconds) => playback.seek(seconds),
      {
        fetch: (ref, signal, tier) => music.video(ref, { signal, tier }),
        stream: (ref, signal, tier) => music.videoStream(ref, { signal, tier }),
        port: backend.port,
        showing: atom((get) => get(historyAtom).place.id === 'video'),
        preferred: (platform) => preferredTier(store.get(videoQualityAtom), platform),
        requested: requestedMvAtom,
      },
    );
    setService(next);
    return () => next.dispose();
  }, [store, playback, music, backend]);
  const [subtitles, setSubtitles] = useState<SubtitlesService | null>(null);
  useEffect(() => {
    if (!service) return;
    // 字幕跟着画面就绪的那个视频走：本地文件按路径，同一文件换章节时路径不变，不重新查找；
    // 在线视频按平台与 ID，地址里的端口与令牌每次启动都变
    const next = startSubtitles(store, {
      video: atom((get) => {
        const value = get(service.state);
        if (value.status !== 'ready') return null;
        return value.online ? `${value.online.platform}:${value.online.id}` : value.path;
      }),
      provided: atom((get) => {
        const value = get(service.state);
        return value.online ? value.subtitles : null;
      }),
      needLogin: atom((get) => get(service.state).subtitlesNeedLogin),
      embedded: atom((get) => get(service.state).subtitleTracks),
      locale: atom((get) => get(localeAtom).active),
      localeReady: locale.ready,
      openSettings: () => settingsNav.open('video'),
    });
    setSubtitles(next);
    return () => next.dispose();
  }, [store, service, locale, settingsNav]);
  const stepper = useMemo(() => createSeekStepper(store, playback), [store, playback]);
  useEffect(() => stepper.release, [stepper]);
  return (
    <VideoContext
      value={
        service && subtitles
          ? {
              service,
              playback: state,
              expanded,
              expand,
              seekBar: (decor) => <VideoSeekBar {...decor} />,
              volume: <CapsuleVolume roomy outline />,
              captions: <CaptionButtons />,
              audioStream: <AudioStreamButton track={currentTrackAtom} />,
              audioStreamItem: <AudioStreamSubmenu track={currentTrackAtom} />,
              subtitles,
              toggle: () => void playback.playOrPause(),
              previous: () => void playback.previous(),
              next: () => void playback.next(),
              seekBy: stepper.by,
              seekTo: stepper.to,
              browse: () => void folders.browseVideo(store.get(state).file),
              playSong: interject,
              playSeries: async (series) => {
                const playing = store.get(service.state).online;
                const list = { kind: 'playlist', ref: series.ref, title: series.title } as const;
                const tracks = playing
                  ? await allOnlineTracks(music, list, ONLINE_PLAY_LIMIT).catch(() => [])
                  : [];
                const index = tracks.findIndex(
                  (track) =>
                    track.ref.platform === playing?.platform && track.ref.id === playing.id,
                );
                return index >= 0 && onlinePlay.playAround(tracks, index, onlineListSource(list));
              },
              reveal: async () => {
                const file = store.get(state).file;
                if (file === null) return false;
                const result = await objects.open({ kind: 'folder', path: file });
                return result === 'done' || result === 'external';
              },
              stepVolume: (up) => void playback.stepVolume(up),
              toggleMute: () => void playback.toggleMute(),
              open: () => history.navigate({ id: 'video' }, 'drill'),
              close: closeVideo,
            }
          : null
      }
    >
      <VideoSettingsContext value={<VideoSettings />}>
        <VideoEntryContext value={<VideoEntry />}>
          <div className={styles.root} inert={expanded}>
            {children}
          </div>
        </VideoEntryContext>
      </VideoSettingsContext>
    </VideoContext>
  );
}
