import type { Track } from 'foo-webview-sdk';
import { fb } from 'foo-webview-sdk/bridge';
import { atom, createStore } from 'jotai/vanilla';
import { startDragOut, dragOutKey } from '../host/dragOut.ts';
import { dropsKey, startDrops, type DropsService } from '../track/drop/drops.ts';
import { startLocale, localeKey } from '../i18n/locale.ts';
import { dismissTooltips } from '../kit/Tooltip.tsx';
import { startCommandRegistry, type CommandRegistry, commandsKey } from '../nav/commandRegistry.ts';
import { registerFullscreenCommand } from '../nav/fullscreenCommand.ts';
import { trackFocusOrigin } from '../nav/keyFocus.ts';
import { registerNavCommands } from '../nav/navCommands.ts';
import { type NavHistoryService, historyKey } from '../nav/navHistory.ts';
import { browserPanelKey } from '../nav/browserPanel.ts';
import { startBrowserIntegration } from './browserIntegration.ts';
import { albumShelfSource } from './albumShelfIntegration.ts';
import { albumShelfKey } from '../immersive/jewel-case/albumShelf.ts';
import { EMPTY_GENRE } from '../nav/places.ts';
import { startPageResume, type PageResumeService } from './pageResume.ts';
import { startSidebarPrefs, sidebarPrefsKey } from '../nav/sidebar/sidebarPrefs.ts';
import { startSidebarView, sidebarViewKey } from '../nav/sidebar/sidebarView.ts';
import type { AlbumDetailService } from '../library/album-detail/albumDetail.ts';
import { albumBatchKey, startAlbumBatch } from '../library/album-info/albumBatch.ts';
import { albumInfoKey, startAlbumInfo } from '../library/album-info/albumInfo.ts';
import { createAlbumInfoEntry } from '../library/album-info/albumInfoEntry.ts';
import { albumInfoEntryKey } from '../track/albumInfoEntry.ts';
import { albumLookupsKey, startAlbumLookups } from '../server/albumLookups.ts';
import {
  createMusicbrainzClient,
  type MusicbrainzClient,
} from '../library/biography/identity/musicbrainzApi.ts';

import {
  startAlbumList,
  type AlbumListServices,
  albumListKey,
} from '../library/album-list/albumList.ts';
import { startAlbumServices, type AlbumServices, albumsKey } from '../library/albumServices.ts';
import { libraryNotConfiguredAtom } from '../library/albums.ts';
import { playcountMissingAtom } from '../library/playStats.ts';
import { trackPathOf } from '../host/libraryContract.ts';
import { startSongs, type SongsServices, songsKey } from '../library/songs/songsServices.ts';
import { autoplaylistEditKey, startAutoplaylistEdit } from '../playlist/autoplaylistEdit.ts';
import {
  autoplaylistPreviewKey,
  startAutoplaylistPreview,
} from '../track/autoplaylist/autoplaylistPreview.ts';
import { startFavoritesPlace } from '../library/favorites/favoritesPlace.ts';
import { startGenres, genresKey } from '../library/genres/genresServices.ts';
import { startGenreValues, genreValuesKey } from '../library/genreValues.ts';
import { startFolders, foldersKey } from '../library/folders/foldersServices.ts';
import { startLibraryRoots } from '../library/albums/libraryRoots.ts';
import { genresQuery } from '../library/genres/genresModel.ts';
import { genresSubject } from '../library/genres/genresSubject.ts';
import { startMainMenu, mainMenuKey } from '../shell/mainMenu.ts';
import { libraryMirrorKey, startLibraryMirror } from '../library/mirror/libraryMirror.ts';
import { coverThumbsKey, startCoverThumbs } from '../covers/coverThumbs.ts';
import { loadMotionChoice, watchReducedMotion } from '../motion/reducedMotion.ts';
import { startNowPlaying } from '../playback/now-playing/nowPlaying.ts';
import { startNowPlayingMenu, nowPlayingMenuKey } from '../playback/now-playing/nowPlayingMenu.ts';
import { audioSettingsKey, startAudioSettings } from '../playback/audioSettings.ts';
import { startOutputDevices, outputDevicesKey } from '../playback/outputDevices.ts';
import { signalReadingsKey, startSignalReadings } from '../playback/signalPath.ts';
import { playbackAtom, startPlayback } from '../playback/playback.ts';
import { startResumePoint } from '../playback/resumePoint.ts';
import { startFollowCursorNotice } from '../playback/followCursorNotice.ts';
import { playbackFollowsCursorAtom } from '../playback/queue/upNext.ts';
import { startSequenceExitLog } from '../playback/sequenceExit.ts';
import type { PlaybackService } from '../playback/playbackContract.ts';
import { registerPlayPauseCommand } from '../playback/playPauseCommand.ts';
import { litBeatsKey, startLitBeats } from '../playback/litBeats.ts';
import { positionClockKey, startPositionClock } from '../playback/positionClock.ts';
import {
  listenHistoryKey,
  readRecentListens,
  startListenHistory,
} from '../playback/listenHistory.ts';
import { LISTEN_RECENT_LIMIT } from '../server/listenHistoryProtocol.ts';
import {
  startPlaybackSource,
  type PlaybackSourceService,
  playbackSourceKey,
} from '../playback/playbackSource.ts';
import { loadPlayerBarStyle } from '../theme/playerBarStyle.ts';
import { loadPlayerBarDisplay } from '../theme/playerBarDisplay.ts';
import { startQueueCount, queueCountKey } from '../playback/queueCount.ts';
import { loadVolumeScale } from '../playback/volumeScale.ts';
import { playingTrackKeyAtom } from '../playback/playingTrack.ts';
import { createPlaylistActions, playlistActionsKey } from '../playlist/playlistActions.ts';
import { startPlaylistPageServices, playlistPageKey } from '../playlist/playlistPageServices.ts';
import {
  startPlaylistPlaces,
  type PlaylistPlaces,
  playlistPlacesKey,
} from '../playlist/playlistPlaces.ts';
import { startPlaylistRows, playlistRowsKey } from '../playlist/playlistRows.ts';
import { startPlaylists, playlistsKey } from '../playback/playlists.ts';
import {
  ratingsRefetchAtom,
  startTrackRatings,
  type TrackRatingsService,
  ratingsKey,
} from '../track/trackRatings.ts';
import { startTrackFields, trackFieldsKey, type TrackFieldsService } from '../track/trackFields.ts';
import { watchColorScheme } from '../theme/colorScheme.ts';
import { browserMatchMedia } from '../theme/mediaQuery.ts';
import {
  startBackdrop,
  backdropKey,
  backdropNoticeAtom,
  backdropDiagnosticsAtom,
} from '../theme/backdrop.ts';
import { hasBlockingAtom, startInfoCenter, infoCenterKey } from '../host/infoCenter.ts';
import type { Store } from '../kit/store.ts';
import type { BrowserDataWriter } from '../kit/browserDataStorage.ts';
import { createConfigWriter, type ConfigWriter } from '../host/configWrite.ts';
import { startTray, trayKey } from '../playback/tray.ts';
import { desktopLyricsSwitchesAtom } from '../lyrics/desktop/desktopLyricsPrefs.ts';
import { createTrayIcons } from '../shell/trayIcons.ts';
import { startWindowShell, windowShellKey } from '../host/windowShell.ts';
import { startWindowZoom, windowZoomKey } from '../host/windowZoom.ts';
import { startWindowActivity } from '../host/windowActivity.ts';
import { startMiniWindow, miniWindowKey } from '../host/miniWindow.ts';
import { globalHotkeysKey } from '../host/globalHotkeys.ts';
import { startHotkeyIntegration } from './hotkeyIntegration.ts';
import { createNetworkProxy, networkProxyKey } from '../server/networkProxy.ts';
import { sleepTimerKey, startSleepTimer } from '../playback/sleepTimer.ts';
import { favorablePlatformsAtom } from '../playback/musicStatus.ts';
import { createAppleTracks } from '../playback/song-transition/appleTracks.ts';
import { createFoundBeats } from '../playback/song-transition/foundBeats.ts';
import { startSongTransitions } from '../playback/song-transition/songTransitions.ts';
import { startWindowTitle } from '../playback/windowTitle.ts';
import { atmosComponentMissingAtom, startAtmosComponent } from '../playback/atmosComponent.ts';
import type { RightCardServices } from '../shell/right-card/rightCardServices.ts';
import { loadWaveStyle } from '../track/info/waveStyles.ts';
import { startTagEdits, tagEditsKey } from '../track/tagEdits.ts';
import { startSearchServices, searchKey } from '../library/search/searchServices.ts';
import { playbackKey } from '../playback/playbackContract.ts';
import { bindService, type ServiceBinding, type ServiceKey } from '../kit/serviceKey.ts';
import {
  startTrackActions,
  type TrackActionsService,
  trackActionsKey,
} from '../track/trackActions.ts';
import {
  startLoaderConfirmation,
  loaderConfirmationAtom,
  type LoaderConfirmationService,
} from '../update/loaderConfirmation.ts';
import { startUpdater, updaterKey } from '../update/updater.ts';
import {
  backendStateKey,
  startBackendConnection,
  type BackendConnection,
} from '../server/backendConnection.ts';
import { connectDevBackend } from '../server/devBackend.ts';
import { analysisCacheKey, startAnalysisCache } from '../server/analysisCache.ts';
import { spectrogramCacheKey, startSpectrogramCache } from '../track/info/spectrogramCache.ts';
import { downloadDetailsKey, startDownloadDetails } from '../server/downloadDetails.ts';
import { settle } from '../host/hostCall.ts';
import { trackAbilities } from '../host/trackOrigin.ts';
import { parseSourceMark } from '../track/download/tags.ts';
import { sharedAnalysisKey, startSharedAnalysis, windowLiveAtom } from './sharedAnalysis.ts';
import type { AppleMusicService } from '../playback/appleMusic.ts';
import { musicClientKey, startMusicClient } from '../playback/musicClient.ts';
import { onlineTracksKey, startOnlineTracks } from '../playback/onlineTracks.ts';
import { startAnimatedCover } from '../covers/animatedCover.ts';
import { createTrackArtwork, trackArtworkKey, type TrackArtwork } from '../covers/trackArtwork.ts';
import { startBackendBootstrap, backendBootstrapKey } from '../update/backendBootstrap.ts';
import { startPluginUpdater, pluginUpdaterKey } from '../update/pluginUpdater.ts';
import { startChangelogView, changelogViewKey } from '../update/changelogView.ts';
import { startThemeLinks, themeLinksKey } from './changelogLinks.ts';
import { startRuntimeLogIntegration } from './runtimeLogIntegration.ts';
import { createRuntimeReport } from './runtimeReport.ts';
import { runtimeReportKey } from '../settings/about.ts';
import { sourcedNotices } from './noticeIntegration.ts';
import { updateFailure, updateNotice } from './updateIntegration.ts';
import { startObjectOpeners } from './objectOpeners.ts';
import { startMusicServices } from './musicServices.ts';
import { startDownloadIntegration } from './downloadIntegration.ts';
import { downloadsKey } from '../track/download/service.ts';
import { startQueueAndCard } from './queueServices.ts';
import { startOnboarding, onboardingKey } from '../settings/onboarding/onboarding.ts';
import { createSettingsBackup, settingsBackupKey } from '../settings/settingsBackup.ts';
import { settingsNavKey, startSettingsNav } from '../settings/settingsNav.ts';
import { startupOverlay } from './startupOverlay.ts';
import { immersiveIntegrationKey, startImmersiveIntegration } from './immersiveIntegration.ts';
import {
  prefSaveStatesAtom,
  prefStorageAvailableAtom,
  prefStorageKey,
  type PagePrefStorage,
} from '../kit/prefStorage.ts';

/**
 * 整页的服务。只有一份：在首帧之前建好，随页面存活；状态都写在 `store` 里。组件经 `useService(键)` 取单个
 * 服务，这里只留装配层（`app/` 的各个 Root 与整合）直接要用的几项
 */
export interface AppServices {
  readonly startup: LoaderConfirmationService;
  /** 界面因渲染出错被卸掉后，不再恢复出错的页面 */
  readonly resume: Pick<PageResumeService, 'abandon'>;
  readonly store: Store;
  /** 各项宿主偏好共用的持久化入口，生命周期由页面管理 */
  readonly configWriter: Pick<ConfigWriter, 'set' | 'remove'>;
  readonly history: NavHistoryService;
  /** 按键与鼠标侧键的命令登记处，监听挂在 window 上 */
  readonly commands: CommandRegistry;
  readonly playback: PlaybackService;
  /** 按一批路径起播、入队、发送与执行宿主命令，失败与忙碌的提示整页一份 */
  readonly trackActions: TrackActionsService;
  readonly albums: AlbumServices;
  /** 侧边栏点列表时去它的地点，并让历史认得列表主体 */
  readonly playlistPlaces: PlaylistPlaces;
  /** 曲目评分：各张表与面板共用一份 */
  readonly ratings: TrackRatingsService;
  /** 表格里按标签现算的列（作曲、注释等）：各张表共用一份缓存 */
  readonly trackFields: TrackFieldsService;
  /** 拖放：表格起拖时在这里登记曲目 */
  readonly drops: DropsService;
  /** 专辑页的列表形态：整库曲目、排序、两层折叠、多选与曲目菜单 */
  readonly albumList: AlbumListServices;
  /** 正在播的从哪来：主题起播时记下，宿主那边换了表时跟着改，跨重启保留 */
  readonly playbackSource: PlaybackSourceService;
  /** 专辑详情页：进页前取曲目，正在看的几张跟着库变更重取 */
  readonly albumDetail: AlbumDetailService;
  /** 歌曲页：筛选、宿主排好的顺序与按查询填表的起播 */
  readonly songs: SongsServices;
  /** 右侧卡的开合、换页与宽度；队列服务另有自己的键 */
  readonly rightCard: RightCardServices;
  /** 取曲目封面，在线曲目也认得；页面外的取图服务（窗口取色）用 */
  readonly artwork: TrackArtwork;
  /** Apple Music 模块：账号、歌词与艺人资料的请求 */
  readonly appleMusic: AppleMusicService;
  /** MusicBrainz 的请求队列：艺人身份与补全专辑信息合用，才守得住每秒一次 */
  readonly musicbrainz: MusicbrainzClient;
  /** 本地服务的请求入口，只给服务层（歌词缓存）用；组件经各自的服务键取，不碰它 */
  readonly backend: Pick<BackendConnection, 'request' | 'port'>;
  /** 全部服务与它们的键 */
  readonly bindings: readonly ServiceBinding[];
  /** 释放全部订阅、监听与定时器，按启动的逆序 */
  dispose(): void;
}

/** 启动时逐个记下释放与键：释放倒着来，后启动的先停，依赖它的总比它先停 */
function serviceScope() {
  const stops: (() => void)[] = [];
  const bindings: ServiceBinding[] = [];
  function bind<T>(key: ServiceKey<T>, service: T): T {
    bindings.push(bindService(key, service));
    return service;
  }
  return {
    bindings,
    bind,
    /** 停止函数，如监听的退订 */
    stop(stop: () => void): void {
      stops.push(stop);
    },
    own<T extends { dispose(): void }>(service: T): T {
      stops.push(() => service.dispose());
      return service;
    },
    /** 要释放、组件又要取用的服务 */
    add<T extends { dispose(): void }>(key: ServiceKey<T>, service: T): T {
      stops.push(() => service.dispose());
      return bind(key, service);
    },
    dispose(): void {
      for (let at = stops.length - 1; at >= 0; at -= 1) stops[at]?.();
    },
  };
}

/**
 * 建 store 并启动各服务。深浅、减弱动效与浏览器语言在这里同步定下，首帧就是对的；
 * 宿主那一侧的初读随后异步到。写入助手与偏好存储由调用方先建好（偏好要在服务之前读完），这里接管释放：
 * 偏好存储先于写入助手释放
 */
export function startServices(dataWriter: BrowserDataWriter, prefs: PagePrefStorage): AppServices {
  const store = createStore();
  const scope = serviceScope();
  scope.own(dataWriter);
  scope.own(prefs);
  scope.bind(prefStorageKey, prefs);
  store.set(prefStorageAvailableAtom, prefs.available);
  const publishSaving = () => store.set(prefSaveStatesAtom, prefs.snapshot());
  scope.stop(prefs.subscribe(publishSaving));
  publishSaving();
  const startup = scope.own(startLoaderConfirmation(store));
  const connection = scope.own(startBackendConnection(store));
  scope.bind(backendStateKey, connection);
  scope.bind(networkProxyKey, createNetworkProxy(connection));
  const backend = scope.add(
    backendBootstrapKey,
    startBackendBootstrap(store, connection, {
      storageAvailable: prefs.available,
    }),
  );
  if (import.meta.env.DEV) {
    // 引导的互信链是给磁盘上的安装定的，开发服务器页面用不上；短路为自取身份直连/拉起，失败保持不可用
    void connectDevBackend(connection).catch(() => {});
  }
  const configWriter = createConfigWriter(fb, dataWriter);
  const resume = scope.own(
    startPageResume(store, undefined, undefined, { settled: () => prefs.settled() }),
  );
  const updater = scope.add(
    updaterKey,
    startUpdater(store, {
      writer: configWriter,
      storageAvailable: prefs.available,
      leaving: resume.leaving,
      backend,
    }),
  );
  const pluginUpdater = scope.add(
    pluginUpdaterKey,
    startPluginUpdater(store, updater, backend, connection, { leaving: resume.leaving }),
  );
  scope.stop(startRuntimeLogIntegration(store, { backend, updater }));
  const changelog = scope.add(changelogViewKey, startChangelogView(store, updater, configWriter));
  const media = browserMatchMedia();
  scope.stop(watchColorScheme(store, media));
  loadMotionChoice(store);
  scope.stop(watchReducedMotion(store, media));
  scope.add(localeKey, startLocale(store, fb, undefined, dataWriter));
  scope.add(backdropKey, startBackdrop(store));
  scope.add(windowZoomKey, startWindowZoom(store));
  const browser = scope.add(browserPanelKey, startBrowserIntegration(store, { main: resume.main }));
  const history = scope.bind(historyKey, browser.history);
  const settingsNav = scope.add(settingsNavKey, startSettingsNav(store, { history }));
  scope.stop(startFavoritesPlace(store, history));
  const commands = scope.add(commandsKey, startCommandRegistry(window, dismissTooltips));
  scope.stop(trackFocusOrigin(window));
  scope.stop(registerNavCommands(commands, history));
  scope.stop(registerFullscreenCommand(commands));
  const music = scope.add(musicClientKey, startMusicClient(connection));
  scope.bind(settingsBackupKey, createSettingsBackup({ prefs, config: configWriter, music }));
  const analysisCache = scope.bind(analysisCacheKey, startAnalysisCache(connection));
  scope.bind(
    spectrogramCacheKey,
    startSpectrogramCache(startAnalysisCache(connection, 'spectrogram')),
  );
  const downloadDetails = scope.bind(downloadDetailsKey, startDownloadDetails(connection));
  /** 本地文件是从哪个平台的哪一首下载来的，不是下载的或认不出时为 null */
  const downloadedFrom = async (track: Pick<Track, 'path' | 'handle'>) => {
    if (!trackAbilities(track.path).opensLocally) return null;
    const answer = await settle(() =>
      fb.titleformat.evalFields(track.handle, { source: '%online_source%' }),
    );
    return answer?.success === true ? parseSourceMark(String(answer['source'] ?? '')) : null;
  };
  const analysis = scope.add(
    sharedAnalysisKey,
    startSharedAnalysis(
      store,
      analysisCache,
      undefined,
      { about: music.about, savedTrackDetails: downloadDetails.get },
      downloadedFrom,
    ),
  );
  const onlineTracks = scope.add(onlineTracksKey, startOnlineTracks(store, music, connection.port));
  const artwork = scope.bind(trackArtworkKey, createTrackArtwork(store, onlineTracks));
  const playback = scope.add(playbackKey, startPlayback(store, fb, onlineTracks));
  scope.stop(registerPlayPauseCommand(commands, playback));
  scope.add(sleepTimerKey, startSleepTimer(store));
  const appleTracks = createAppleTracks(
    music,
    () => store.get(favorablePlatformsAtom).has('am'),
    downloadedFrom,
  );
  const mixSources = { apple: appleTracks, found: createFoundBeats(music) };
  scope.own(startSongTransitions(store, artwork, mixSources, onlineTracks));
  const positionClock = scope.add(positionClockKey, startPositionClock());
  scope.add(
    litBeatsKey,
    startLitBeats(store, {
      times: analysis.beats,
      visible: windowLiveAtom,
      clock: positionClock,
      analyse: analysis.request,
    }),
  );
  loadVolumeScale(store);
  scope.own(startNowPlaying(store, artwork));
  scope.own(startAtmosComponent(store));
  scope.own(startAnimatedCover(store, { artwork }));
  const windowShell = scope.add(windowShellKey, startWindowShell(store));
  scope.own(startWindowActivity(store, windowShell));
  const mini = scope.add(miniWindowKey, startMiniWindow(store, prefs, windowShell));
  scope.add(globalHotkeysKey, startHotkeyIntegration(store, { playback, mini }));
  scope.add(
    immersiveIntegrationKey,
    startImmersiveIntegration(store, {
      history: { back: browser.leave, navigate: resume.main.navigate },
      browser,
      commands,
      playback,
      windowShell,
      resumed: resume.immersive,
    }),
  );
  scope.own(startWindowTitle(store));
  scope.add(mainMenuKey, startMainMenu(store));
  scope.add(
    trayKey,
    startTray(store, {
      icon: createTrayIcons(),
      configWriter,
      desktopLyrics: desktopLyricsSwitchesAtom,
      history,
      mini,
    }),
  );
  const dragOut = scope.add(dragOutKey, startDragOut());
  const playbackSource = scope.add(
    playbackSourceKey,
    startPlaybackSource(store, undefined, configWriter),
  );
  const trackActions = scope.add(trackActionsKey, startTrackActions(store, playbackSource));
  const drops = scope.add(dropsKey, startDrops(store));
  const {
    status: musicStatus,
    onlineSources,
    onlinePlay,
    addressed,
    appleMusic,
    components: musicModules,
    onlineFailures,
  } = startMusicServices(store, scope, {
    music,
    connection,
    backend,
    configWriter,
    trackActions,
    onlineTracks,
    playback,
    main: resume.main,
    updater,
  });
  const listenHistory = scope.add(
    listenHistoryKey,
    startListenHistory(store, connection, fb, Date.now, onlineFailures),
  );
  scope.own(startResumePoint(store, { state: playbackAtom, addressed }));
  scope.own(startSequenceExitLog(store));
  const mirror = scope.add(
    libraryMirrorKey,
    startLibraryMirror(store, connection, fb, configWriter),
  );
  const libraryRoots = scope.own(startLibraryRoots(store));
  const downloads = scope.add(
    downloadsKey,
    startDownloadIntegration(
      store,
      libraryRoots.ready,
      settingsNav,
      music,
      connection,
      resume.main,
      downloadDetails,
    ),
  );
  scope.bind(runtimeReportKey, createRuntimeReport(store, connection));
  const albums = scope.add(
    albumsKey,
    startAlbumServices(
      store,
      dragOut,
      trackActions,
      fb,
      configWriter,
      mirror,
      scope.add(coverThumbsKey, startCoverThumbs(store, connection)),
    ),
  );
  scope.bind(sidebarPrefsKey, startSidebarPrefs(store));
  loadPlayerBarStyle(store);
  loadPlayerBarDisplay(store);
  loadWaveStyle(store);
  scope.add(sidebarViewKey, startSidebarView(store, media));
  scope.add(queueCountKey, startQueueCount(store));
  const playlists = scope.add(playlistsKey, startPlaylists(store));
  const ratings = scope.add(ratingsKey, startTrackRatings(store));
  const trackFields = scope.add(trackFieldsKey, startTrackFields(store));
  const tagEdits = scope.add(tagEditsKey, startTagEdits(store));
  const { albumDetail, objects } = startObjectOpeners(store, scope, {
    history,
    ratings,
    playlists,
    folders: () => folders,
  });
  const musicbrainz = createMusicbrainzClient();
  const albumInfo = scope.add(
    albumInfoKey,
    startAlbumInfo(store, {
      client: music,
      status: musicStatus,
      musicbrainz,
      tags: tagEdits,
      openAccounts: () => settingsNav.open('music'),
    }),
  );
  const albumLookups = scope.bind(albumLookupsKey, startAlbumLookups(store, connection));
  const albumBatch = scope.add(
    albumBatchKey,
    startAlbumBatch(store, {
      history,
      client: music,
      status: musicStatus,
      musicbrainz,
      tags: tagEdits,
      single: albumInfo,
      archive: albumLookups,
      port: connection.port,
    }),
  );
  scope.bind(
    albumInfoEntryKey,
    createAlbumInfoEntry(store, { single: albumInfo, batch: albumBatch }),
  );
  const playlistPlaces = scope.add(
    playlistPlacesKey,
    startPlaylistPlaces(store, history, playlists, objects),
  );
  scope.bind(
    playlistActionsKey,
    createPlaylistActions(store, playlistPlaces, playlists, fb, playbackSource),
  );
  const albumList = scope.add(
    albumListKey,
    startAlbumList(
      store,
      {
        stamp: () => ratings.stamp(),
        updateCollapsed: (change) => albums.browse.updateCollapsed(change),
        play: trackActions,
        mirror,
        statsBackend: { ...connection, enabled: mirror.enabled, ready: mirror.ready },
      },
      fb,
      configWriter,
    ),
  );
  scope.bind(albumShelfKey, albumShelfSource(store, albums, albumList, trackActions));
  const playlistRows = scope.add(
    playlistRowsKey,
    startPlaylistRows(store, { stamp: () => ratings.stamp(), refetch: ratingsRefetchAtom }),
  );
  scope.add(
    playlistPageKey,
    startPlaylistPageServices(store, {
      configWriter,
      rows: playlistRows,
      places: playlistPlaces,
      stamp: () => ratings.stamp(),
      playingKey: playingTrackKeyAtom,
      artwork,
    }),
  );
  scope.add(outputDevicesKey, startOutputDevices(store));
  scope.add(audioSettingsKey, startAudioSettings(store));
  scope.add(signalReadingsKey, startSignalReadings(store));
  const infoCenter = scope.add(
    infoCenterKey,
    startInfoCenter(
      store,
      {
        playbackFollowsCursor: playbackFollowsCursorAtom,
        playcountMissing: playcountMissingAtom,
        atmosComponentMissing: atmosComponentMissingAtom,
        libraryNotConfigured: libraryNotConfiguredAtom,
        listenHistoryUnsaved: listenHistory.unsaved,
        notices: sourcedNotices({
          plugin: pluginUpdater,
          mode: updater.mode,
          apple: appleMusic,
          downloads,
          modules: musicModules,
        }),
      },
      fb,
      configWriter,
      prefs,
      {
        failed: atom((get) => get(loaderConfirmationAtom) === 'failed'),
        retry: startup.confirm,
        shown: startupOverlay.hidden(),
      },
      {
        notice: updateNotice(updater),
        failure: updateFailure(updater),
        restart: updater.restart,
        check: updater.check,
        install: updater.install,
        reset: updater.reset,
        showChangelog: changelog.show,
        showModules: () => settingsNav.open('music', 'online.components'),
        backend: {
          failed: atom((get) => get(backend.status).phase === 'failed'),
          retry: backend.retry,
        },
      },
      { notice: backdropNoticeAtom, diagnostics: backdropDiagnosticsAtom },
    ),
  );
  scope.own(startFollowCursorNotice(store, infoCenter.ready));
  scope.add(
    onboardingKey,
    startOnboarding(store, {
      writer: configWriter,
      checked: infoCenter.ready,
      blocking: hasBlockingAtom,
      shown: startupOverlay.hidden(),
    }),
  );
  scope.add(nowPlayingMenuKey, startNowPlayingMenu(store, { pathOf: trackPathOf }));
  const genreValues = scope.add(genreValuesKey, startGenreValues(store, albumList.tracks));
  const songs = scope.add(
    songsKey,
    startSongs(store, { history, record: (source) => playbackSource.record(source), mirror }),
  );
  scope.add(autoplaylistPreviewKey, startAutoplaylistPreview(store, fb));
  scope.add(autoplaylistEditKey, startAutoplaylistEdit(store, fb));
  scope.add(
    genresKey,
    startGenres(store, {
      history,
      genreValues,
      configWriter,
      record: (keys, name) =>
        playbackSource.record({ kind: 'genre', subject: genresSubject(keys), name }),
      openSongs: (keys, fill) => {
        const query = fill?.query ?? genresQuery(keys);
        if (!keys.includes(EMPTY_GENRE) && query === genresQuery(keys)) {
          songs.openWithGenres(keys);
          return;
        }
        if (query === null) return;
        history.navigate({ id: 'songs' });
        songs.filter.clear();
        songs.filter.setQuery({ mode: 'advanced', text: '', advancedText: query });
        songs.rows.flush();
      },
    }),
  );
  const folders = scope.add(
    foldersKey,
    startFolders(store, {
      history,
      libraryRoots,
      openPlaylist: (subject) => playlistPlaces.open(subject),
      stamp: () => ratings.stamp(),
      record: (subject, name) => playbackSource.record({ kind: 'folder', subject, name }),
    }),
  );
  scope.add(
    searchKey,
    startSearchServices(store, {
      catalog: albums.browse,
      actions: trackActions,
      configWriter,
      music,
      sources: onlineSources,
      port: connection.port,
      findAlbum: (track) => albumDetail.findAlbum(track),
      stamp: () => ratings.stamp(),
    }),
  );
  const rightCard = startQueueAndCard(store, scope, {
    artwork,
    history,
    objects,
    resume,
    playlists,
    listens: {
      port: connection.port,
      recent: () => readRecentListens(connection, { limit: LISTEN_RECENT_LIMIT }),
      path: (ref) => onlinePlay.path({ ref }),
    },
  });
  scope.bind(
    themeLinksKey,
    startThemeLinks(store, { history, settingsNav, card: rightCard.card, mini }),
  );
  return {
    store,
    startup,
    resume,
    configWriter,
    history,
    commands,
    playback,
    trackActions,
    albums,
    playlistPlaces,
    ratings,
    trackFields,
    drops,
    albumList,
    playbackSource,
    albumDetail,
    songs,
    rightCard,
    artwork,
    appleMusic,
    musicbrainz,
    backend: connection,
    bindings: scope.bindings,
    dispose: () => scope.dispose(),
  };
}
