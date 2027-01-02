import type { Track } from 'foo-webview-sdk';
import { fb } from 'foo-webview-sdk/bridge';
import { useStore } from 'jotai/react';
import { atom, type Atom } from 'jotai/vanilla';
import { useMemo, type ReactNode } from 'react';
import { windowActivityAtom } from '../host/windowActivity.ts';
import type { Store } from '../kit/store.ts';
import { useService } from '../kit/useService.ts';
import { SongContext } from '../library/song/songContext.ts';
import type { SongDeps } from '../library/song/songSession.ts';
import { startLocalLyrics } from '../lyrics/lyricsLocal.ts';
import { startLyrics } from '../lyrics/lyricsService.ts';
import { historyAtom } from '../nav/navHistory.ts';
import { listenHistoryKey } from '../playback/listenHistory.ts';
import { musicClientKey } from '../playback/musicClient.ts';
import { onlineTracksAtom, onlineTracksKey } from '../playback/onlineTracks.ts';
import { onlinePlayKey } from '../library/search/online/onlinePlay.ts';
import { playbackConnectedAtom } from '../playback/playerAtoms.ts';
import { analysisCacheKey } from '../server/analysisCache.ts';
import { spectrogramCacheKey } from '../track/info/spectrogramCache.ts';
import { backendStateKey } from '../server/backendConnection.ts';
import { downloadDetailsKey } from '../server/downloadDetails.ts';
import {
  lyricsIntegrationKey,
  lyricsTargetOf,
  type LyricsIntegration,
} from './lyricsIntegration.ts';
import { sharedAnalysisKey } from './sharedAnalysis.ts';
import { startTrackSound } from './trackSound.ts';

/**
 * 一首曲目的歌词，来源与次序跟随歌词设置，取到的与右侧卡共用缓存。正在播放的就是这一首时使用
 * 右侧卡的结果，其中包含手选的歌词
 */
function songLyrics(
  store: Store,
  lyrics: Pick<LyricsIntegration, 'service' | 'track' | 'prefs' | 'cache' | 'display'>,
  song: Atom<Track | null>,
  active: Atom<boolean>,
) {
  const track = atom((get) => lyricsTargetOf(get(song), get(onlineTracksAtom)));
  const local = startLocalLyrics(store, { host: fb, track, connected: playbackConnectedAtom });
  const own = startLyrics(store, {
    host: fb,
    track,
    active,
    connected: playbackConnectedAtom,
    prefs: lyrics.prefs,
    local,
    cache: lyrics.cache,
    display: lyrics.display.display,
  });
  return {
    state: atom((get) => {
      const playing = get(lyrics.service.state);
      const same = get(track)?.key === get(lyrics.track)?.key;
      return same && playing.status === 'ready' ? playing : get(own.state);
    }),
    dispose() {
      own.dispose();
      local.dispose();
    },
  };
}

export function SongRoot({ children }: { readonly children: ReactNode }) {
  const store = useStore();
  const lyrics = useService(lyricsIntegrationKey);
  const analysis = useService(sharedAnalysisKey);
  const cache = useService(analysisCacheKey);
  const spectrogramCache = useService(spectrogramCacheKey);
  const details = useService(downloadDetailsKey);
  const music = useService(musicClientKey);
  const listens = useService(listenHistoryKey);
  const tracks = useService(onlineTracksKey);
  const player = useService(onlinePlayKey);
  const backend = useService(backendStateKey);
  const deps = useMemo<SongDeps>(
    () => ({
      // 沉浸视图覆盖主窗口时页面仍挂载，此时不读取；在它的浏览面板里打开的页面照常读取
      active: atom(
        (get) =>
          get(windowActivityAtom).documentVisible && get(historyAtom).place.id !== 'nowPlaying',
      ),
      sound: (track, active) => startTrackSound(store, { track, active, analysis, cache }),
      readings: async (track, signal) => {
        const { readTrackSound } = await import('./trackSoundRun.ts');
        return readTrackSound(cache, track, signal);
      },
      spectrogramCache,
      spectrogram: async (track, signal, report) => {
        const [{ createHostFullRatePcm }, { measureSpectrogram }] = await Promise.all([
          import('../immersive/analysis/hostPcmSource.ts'),
          import('../immersive/gauges/spectrogram.ts'),
        ]);
        return measureSpectrogram(track, createHostFullRatePcm(fb), signal, report);
      },
      lyrics: (track, active) => songLyrics(store, lyrics, track, active),
      online: {
        facts: (ref) => music.facts(ref),
        about: (ref) => music.about(ref),
        savedDetails: (ref) => details.get(ref),
        saveDetails: (ref, saved) => details.put(ref, saved),
        videoFormat: (ref) => music.videoFormat(ref),
        plays: (ref) => listens.count(ref),
        want: (ref) => tracks.want([ref]),
        offline: backend.failed,
        address: (ref) =>
          atom((get) => {
            // 占位地址包含端口，端口变化时重新计算
            get(backend.port);
            get(backend.failed);
            return player.path({ ref });
          }),
      },
    }),
    [
      store,
      lyrics,
      analysis,
      cache,
      spectrogramCache,
      details,
      music,
      listens,
      tracks,
      player,
      backend,
    ],
  );
  return <SongContext value={deps}>{children}</SongContext>;
}
