import type { Track } from 'foo-webview-sdk';
import { fb, PlaybackClock } from 'foo-webview-sdk/bridge';
import { atom } from 'jotai/vanilla';
import { serviceKey } from '../kit/serviceKey.ts';
import type { Store } from '../kit/store.ts';
import { miniWindowAtom } from '../host/miniWindow.ts';
import { trackAbilities } from '../host/trackOrigin.ts';
import { startLyricLog } from '../immersive/lyrics/lyricLog.ts';
import { mainHistoryAtom } from '../nav/navHistory.ts';
import { currentLyricsShownAtom, miniLyricsShownAtom } from '../lyrics/currentLyricsShown.ts';
import { startLocalLyrics } from '../lyrics/lyricsLocal.ts';
import { startLyricsMotion } from '../lyrics/lyricsMotion.ts';
import { startLyricsArchive } from '../lyrics/lyricsArchive.ts';
import { startLyricsCache, type LyricsCacheService } from '../lyrics/lyricsCache.ts';
import { startLyricsDisplay } from '../lyrics/lyricsDisplay.ts';
import { startLyricsPrefs } from '../lyrics/lyricsPrefs.ts';
import { startLyrics, type LyricsTarget } from '../lyrics/lyricsService.ts';
import { startLyricsSignal } from '../lyrics/lyricsSignal.ts';
import { desktopLyricsPrefAtom } from '../lyrics/desktop/desktopLyricsPrefs.ts';
import { currentTrackAtom } from '../playback/playback.ts';
import { onlineInfoOf, onlineSourceOf, onlineTracksAtom } from '../playback/onlineTracks.ts';
import { trackKeyOf } from '../playback/playbackContract.ts';
import { isMvTrack, type MusicTrack } from '../server/musicObjects.ts';
import { isInstrumentalTitle } from '../track/sameRecording.ts';
import { localeAtom } from '../i18n/locale.ts';
import type { AppleMusicService } from '../playback/appleMusic.ts';
import { appleLyricsAccess } from './appleLyricsAccess.ts';
import { playbackCanSeekAtom, playbackConnectedAtom } from '../playback/playerAtoms.ts';
import type { AppServices } from './services.ts';
import { shownPageOf } from '../shell/right-card/rightCard.ts';

const NO_UNBLOCKED: ReadonlySet<string> = new Set();

const artistNames = (values: readonly string[] | undefined, fallback: string) =>
  (values?.length ? values : [fallback])
    .flatMap((value) => value.split(', '))
    .map((value) => value.trim())
    .filter(Boolean);

/** `tracks` 是 `onlineTracksAtom` 的值 */
export function lyricsTargetOf(
  track: Track | null,
  tracks: ReadonlyMap<string, MusicTrack | null>,
): LyricsTarget | null {
  if (!track) return null;
  // 只需要平台与 ID，与曲目信息是否已补全无关
  const online = onlineSourceOf(track.path, NO_UNBLOCKED)?.ref;
  // MV 的 ID 不是曲目 ID，按曲名与艺人搜
  const song = online && !isMvTrack(online) ? online : null;
  return {
    key: trackKeyOf(track),
    handle: track.handle,
    local: trackAbilities(track.path).opensLocally,
    // 平台常给伴奏挂上人声版的词
    ...(onlineInfoOf(track.path, tracks)?.instrumental || isInstrumentalTitle(track.title)
      ? { instrumental: true }
      : {}),
    query: {
      title: track.title,
      artists: artistNames(track.artists, track.artist),
      album: track.album,
      albumArtists: artistNames(track.albumArtists, track.albumArtist),
      durationMs: Math.max(0, track.duration * 1000),
      ...(song?.platform === 'wy' ? { neteaseId: song.id } : {}),
      ...(song?.platform === 'tx' ? { qqId: song.id } : {}),
    },
  };
}

/** 登录退出、过期或随模块删除后，不留用那个账号取到的歌词。缓存不分来源，整份清掉 */
function clearOnSignOut(
  store: Store,
  account: AppleMusicService['account'],
  cache: Pick<LyricsCacheService, 'clear'>,
) {
  let signedIn = store.get(account).status === 'signed-in';
  return store.sub(account, () => {
    const { status } = store.get(account);
    if (status === 'unknown') return;
    if (signedIn && status !== 'signed-in') void cache.clear();
    signedIn = status === 'signed-in';
  });
}

export function startLyricsIntegration(
  {
    store,
    rightCard,
    playback,
    configWriter,
    backend,
    appleMusic,
  }: Pick<AppServices, 'store' | 'configWriter'> & {
    readonly rightCard: Pick<AppServices['rightCard'], 'card'>;
    readonly playback: Pick<AppServices['playback'], 'seek'>;
    /** 本地后端。未提供时歌词缓存不可用，取词照常进行 */
    readonly backend?: AppServices['backend'];
    /** 未提供时没有 Apple Music 这个来源 */
    readonly appleMusic?: Pick<AppleMusicService, 'installed' | 'account' | 'ask'>;
  },
  host: typeof fb = fb,
) {
  let disposed = false;
  const visible = atom(document.visibilityState !== 'hidden');
  const updateVisibility = () => store.set(visible, document.visibilityState !== 'hidden');
  document.addEventListener('visibilitychange', updateVisibility);
  const track = atom((get) => lyricsTargetOf(get(currentTrackAtom), get(onlineTracksAtom)));
  const active = atom((get) => {
    return (
      get(visible) &&
      get(playbackConnectedAtom) &&
      get(mainHistoryAtom).place.id !== 'nowPlaying' &&
      shownPageOf(get(rightCard.card.view)) === 'lyrics'
    );
  });
  const immersiveActive = atom(
    (get) => get(visible) && get(mainHistoryAtom).place.id === 'nowPlaying',
  );
  // ponytail: 沉浸视图开着就当它在显示歌词；有的场景没有歌词，要分场景时改看沉浸视图的歌词部件
  const shown = atom((get) =>
    // 迷你播放器与完整界面是同一个窗口。它开着时完整界面没有画出来，停在歌词页也看不到歌词
    get(miniWindowAtom).active
      ? get(miniLyricsShownAtom)
      : get(active) || get(immersiveActive) || get(currentLyricsShownAtom),
  );
  // 取词需求包括沉浸视图与已打开的桌面歌词。被沉浸视图遮住的预览播放器仍使用自身的可见状态
  const wanted = atom(
    (get) =>
      get(active) ||
      ((get(immersiveActive) || get(desktopLyricsPrefAtom).open) && get(playbackConnectedAtom)),
  );
  const prefs = startLyricsPrefs(store, host, configWriter);
  const display = startLyricsDisplay(store, host, configWriter);
  const motion = startLyricsMotion(store, host, configWriter, display.views);
  const apple = appleMusic && appleLyricsAccess(store, appleMusic, prefs);
  // 各来源的译文都是中文
  const pref = atom((get) => ({
    ...get((apple ?? prefs).pref),
    translated:
      get(localeAtom).active.toLowerCase().startsWith('zh') &&
      Object.values(display.views).some((view) => get(view).showTranslation),
  }));
  const local = startLocalLyrics(store, { host, track, connected: playbackConnectedAtom });
  const archive = startLyricsArchive(store, track, host, configWriter);
  const cache = startLyricsCache(store, backend, host, configWriter);
  const offAccount = appleMusic && clearOnSignOut(store, appleMusic.account, cache);
  const service = startLyrics(store, {
    host,
    track,
    active: wanted,
    visible,
    connected: playbackConnectedAtom,
    prefs: { pref },
    local,
    archive,
    cache,
    display: display.display,
    ...(apple ? { apple: apple.access } : {}),
  });
  const signal = startLyricsSignal(store, service);
  const immersive = startLyricLog(store, {
    lyrics: service,
    active: immersiveActive,
    offset: service.offset,
    display: display.immersiveDisplay,
  });
  const history = rightCard.card.history;
  const stopSubjects = (
    ['lyricsSearch', 'lyricsCandidate', 'lyricsDetails', 'lyricsTiming'] as const
  ).map((id) =>
    history.registerSubject(id, { exists: (subject) => subject === store.get(service.subject) }),
  );
  const stopSubject = store.sub(service.subject, () => {
    const place = store.get(rightCard.card.navigation).place;
    if (
      place.id.startsWith('lyrics') &&
      place.subject &&
      place.subject !== store.get(service.subject)
    )
      history.replace({ id: 'lyrics' });
    history.subjectsChanged();
  });
  const clock = new PlaybackClock();
  // 沉浸视图与迷你播放器的歌词显示出来时同样重新校准时钟：不可见期间没有任何一方校准时钟
  const stopActive = [active, immersiveActive, miniLyricsShownAtom].map((viewActive) =>
    store.sub(viewActive, () => {
      if (store.get(viewActive)) void clock.resync();
    }),
  );
  return {
    service,
    prefs,
    motion,
    display,
    archive,
    cache,
    clock,
    active,
    immersiveActive,
    shown,
    track,
    async seek(key: string, seconds: number) {
      if (
        disposed ||
        store.get(track)?.key !== key ||
        !store.get(playbackConnectedAtom) ||
        !store.get(playbackCanSeekAtom)
      )
        return;
      await playback.seek(service.seekTime(seconds));
      if (!disposed) await clock.resync();
    },
    dispose() {
      disposed = true;
      document.removeEventListener('visibilitychange', updateVisibility);
      stopActive.forEach((stop) => stop());
      stopSubject();
      stopSubjects.forEach((stop) => stop());
      immersive.dispose();
      signal.dispose();
      service.dispose();
      archive.dispose();
      offAccount?.();
      cache.dispose();
      local.dispose();
      prefs.dispose();
      motion.dispose();
      display.dispose();
      clock.dispose();
    },
  };
}

export type LyricsIntegration = ReturnType<typeof startLyricsIntegration>;
export const lyricsIntegrationKey = serviceKey<LyricsIntegration>('lyricsIntegration');
