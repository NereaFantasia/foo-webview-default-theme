import { atom } from 'jotai/vanilla';
import type { ConfigWriter } from '../host/configWrite.ts';
import { isNightlyVersion } from '../kit/nightlyVersion.ts';
import type { ServiceKey } from '../kit/serviceKey.ts';
import type { Store } from '../kit/store.ts';
import { musicCategoriesKey, startMusicCategories } from '../library/category/musicCategories.ts';
import { createOnlinePlay, onlinePlayKey } from '../library/search/online/onlinePlay.ts';
import { onlineSourcesKey, startOnlineSources } from '../library/search/online/onlineSources.ts';
import { mainHistoryAtom, type StackHistoryService } from '../nav/navHistory.ts';
import { readSongSubject, type Place, type PlaceId } from '../nav/places.ts';
import { accountFavoritesKey, startAccountFavorites } from '../playback/accountFavorites.ts';
import { accountProfilesKey, startAccountProfiles } from '../playback/accountProfiles.ts';
import { startAutoplay } from '../playback/autoplay.ts';
import { elsewhereKey, startElsewhere } from '../playback/elsewhere.ts';
import { startElsewhereMatches } from '../playback/elsewhereMatches.ts';
import { ELSEWHERE_HIDDEN, ELSEWHERE_SHOWN } from '../playback/elsewherePref.ts';
import type { MusicClient } from '../playback/musicClient.ts';
import { musicComponentsKey, startMusicComponents } from '../playback/musicComponents.ts';
import { musicSourcesAtom, musicStatusKey, startMusicStatus } from '../playback/musicStatus.ts';
import { musicUninstallKey, startMusicUninstall } from '../playback/musicUninstall.ts';
import { onlineFailuresKey, startOnlineFailures } from '../playback/onlineFailures.ts';
import { launchOnline } from '../playback/onlineLaunch.ts';
import { onlinePlaybackKey, startOnlinePlayback } from '../playback/onlinePlayback.ts';
import { onlineRadioKey, startOnlineRadio } from '../playback/onlineRadio.ts';
import {
  APPLE_MIX,
  APPLE_LOUDNESS,
  ONLINE_QUALITY,
  onlineQualityKey,
  startOnlineQuality,
} from '../playback/onlineQuality.ts';
import { startAudioMix } from '../playback/audioMix.ts';
import type { OnlineTracksService } from '../playback/onlineTracks.ts';
import type { PlaybackService } from '../playback/playbackContract.ts';
import { playReportsKey, startPlayReports } from '../playback/playReports.ts';
import { PREFERRED_PLATFORM } from '../playback/preferredPlatform.ts';
import { searchOnlinePrefKey, startSearchOnlinePref } from '../playback/searchOnlinePref.ts';
import type { BackendConnection } from '../server/backendConnection.ts';
import { connectDevBackend } from '../server/devBackend.ts';
import type { TrackActionsService } from '../track/trackActions.ts';
import { THEME_VERSION } from '../settings/about.ts';
import type { BackendBootstrap } from '../update/backendBootstrap.ts';
import type { UpdaterService } from '../update/updater.ts';
import { addFavoriteToLibrary } from '../playback/appleLibrary.ts';
import { appleMusicKey, startAppleMusic } from '../playback/appleMusic.ts';
import { startOnlineListServices } from './onlineListServices.ts';
import { themeAfterRestart } from './updateIntegration.ts';

interface ServiceScope {
  add<T extends { dispose(): void }>(key: ServiceKey<T>, service: T): T;
  bind<T>(key: ServiceKey<T>, service: T): T;
  stop(stop: () => void): void;
}

/** 在线音乐的地点：没有来源时经后退、前进或刷新到了这里，改去首页 */
const ONLINE_PLACES: ReadonlySet<PlaceId> = new Set([
  'discover',
  'favorites',
  'downloads',
  'onlineList',
  'onlineAlbums',
  'category',
]);

/** 单曲页本地与在线曲目共用一个地点，按主体认 */
function isOnlinePlace({ id, subject = '' }: Place): boolean {
  const song = id === 'song' ? readSongSubject(subject) : null;
  return ONLINE_PLACES.has(id) || (song !== null && 'ref' in song);
}

/**
 * 在线音乐：状态与来源、账号资料、搜索与起播、换址、收藏与在线列表、组件的卸载。`main` 是主窗的历史，
 * 没有来源时它停在在线地点上就改写成首页
 */
export function startMusicServices(
  store: Store,
  scope: ServiceScope,
  deps: {
    readonly music: MusicClient;
    readonly connection: BackendConnection;
    readonly backend: Pick<BackendBootstrap, 'retry'>;
    readonly configWriter: ConfigWriter;
    readonly trackActions: TrackActionsService;
    readonly onlineTracks: OnlineTracksService;
    readonly playback: PlaybackService;
    readonly main: Pick<StackHistoryService, 'replace'>;
    readonly updater: Pick<UpdaterService, 'publication' | 'mode' | 'channel' | 'status'>;
  },
) {
  const { music, connection, backend, configWriter } = deps;
  PREFERRED_PLATFORM.load(store);
  ELSEWHERE_SHOWN.load(store);
  ELSEWHERE_HIDDEN.load(store);
  const status = scope.add(
    musicStatusKey,
    startMusicStatus(store, music, connection.port, async () => {
      // 连着时不重走引导；判停或没连上时由引导重连：原进程还活着就接上，否则另起
      if (store.get(connection.failed) || store.get(connection.port) === null)
        await backend.retry();
    }),
  );
  scope.add(accountProfilesKey, startAccountProfiles(store, { client: music, status }));
  scope.add(
    accountFavoritesKey,
    startAccountFavorites(store, {
      client: music,
      status,
      onSaved: (kind, ref) => addFavoriteToLibrary(store, appleMusic.library, kind, ref),
    }),
  );
  const onlineSources = scope.add(
    onlineSourcesKey,
    startOnlineSources(store, { status, client: music }),
  );
  scope.add(
    elsewhereKey,
    startElsewhere(store, { client: music, matches: startElsewhereMatches(connection), status }),
  );
  scope.add(
    musicCategoriesKey,
    startMusicCategories(store, { client: music, status, platform: onlineSources.selected }),
  );
  const components = scope.add(
    musicComponentsKey,
    startMusicComponents(store, {
      client: music,
      status,
      updates: {
        roots: atom((get) => {
          const found = get(deps.updater.publication);
          if (!found) return null;
          const { text: root, nightly } = found;
          return nightly === undefined ? { root } : { root, nightly };
        }),
        auto: atom((get) => get(deps.updater.mode) === 'auto'),
        revert: atom(
          (get) =>
            get(deps.updater.channel) === 'stable' &&
            !isNightlyVersion(themeAfterRestart(get(deps.updater.status), THEME_VERSION)),
        ),
      },
    }),
  );
  const appleMusic = scope.add(
    appleMusicKey,
    startAppleMusic(store, { client: music, components, port: connection.port }),
  );
  const favorites = startOnlineListServices(store, scope, music, connection.port);
  scope.add(onlineQualityKey, startOnlineQuality(store, configWriter));
  scope.stop(
    startAudioMix(store, { client: music, port: connection.port, apple: appleMusic, status })
      .dispose,
  );
  scope.add(searchOnlinePrefKey, startSearchOnlinePref(store, configWriter));
  const playDeps = {
    port: connection.port,
    failed: connection.failed,
    quality: ONLINE_QUALITY.atom,
    mix: APPLE_MIX.atom,
    loudness: APPLE_LOUDNESS.atom,
    actions: deps.trackActions,
    tracks: deps.onlineTracks,
    status,
  };
  const player = scope.bind(
    onlinePlayKey,
    createOnlinePlay(store, { ...playDeps, launch: launchOnline }),
  );
  const { addressed } = scope.add(
    onlinePlaybackKey,
    startOnlinePlayback(store, connection.port, deps.playback),
  );
  const radio = scope.add(
    onlineRadioKey,
    startOnlineRadio(store, {
      client: music,
      // 电台连着播放，第一首打不开时应接着放下一首，因此不核对
      player: createOnlinePlay(store, playDeps),
      status,
      actions: deps.trackActions,
    }),
  );
  const autoplay = startAutoplay(store, { radio, player });
  scope.stop(() => autoplay.dispose());
  const onlineFailures = scope.add(onlineFailuresKey, startOnlineFailures(store, music));
  scope.add(
    playReportsKey,
    startPlayReports(store, { client: music, status, failures: onlineFailures }),
  );
  scope.bind(
    musicUninstallKey,
    startMusicUninstall(store, {
      client: music,
      status,
      favorites,
      async restart() {
        // 旧后端答复前已删掉自己的描述文件：引导与开发服务器页面都读不到它，就另起一个
        const started = import.meta.env.DEV ? connectDevBackend(connection) : backend.retry();
        await started.catch(() => {});
        return store.get(connection.port) !== null && !store.get(connection.failed);
      },
    }),
  );
  const leave = () => {
    if (!store.get(musicSourcesAtom) && isOnlinePlace(store.get(mainHistoryAtom).place))
      deps.main.replace({ id: 'home' });
  };
  scope.stop(store.sub(musicSourcesAtom, leave));
  scope.stop(store.sub(mainHistoryAtom, leave));
  leave();
  return {
    status,
    onlineSources,
    onlinePlay: player,
    addressed,
    appleMusic,
    components,
    onlineFailures,
  };
}
