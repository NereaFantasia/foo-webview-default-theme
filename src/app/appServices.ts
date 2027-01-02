import { startServices, type AppServices } from './services.ts';
import { startColorIntegration } from './colorIntegration.ts';
import { startBaseAccent } from '../theme/baseAccent.ts';
import { loadPlayButtonStyle } from '../theme/playButtonStyle.ts';
import {
  loadWindowBackground,
  migrateWindowBackground,
} from '../theme/background/windowBackground.ts';
import { loadMainFrame } from '../theme/mainFrame.ts';
import { startWindowCorners } from '../host/windowCorners.ts';
import { fontChoiceAtom, loadFontChoice } from '../theme/fontChoice.ts';
import { loadSurfaceTint } from '../theme/surfaceTint.ts';
import { startBackgroundImage } from '../theme/background/backgroundImage.ts';
import { startBrowserDataWriter } from '../kit/browserDataStorage.ts';
import { installPrefStorage } from '../kit/localPref.ts';
import { openBrowserPrefStorage } from '../kit/prefStorage.ts';
import { bindService } from '../kit/serviceKey.ts';
import { lyricsArchiveKey } from '../lyrics/lyricsArchive.ts';
import { lyricsIntegrationKey, startLyricsIntegration } from './lyricsIntegration.ts';
import { startFlowingBackground } from './flowingBackground.ts';
import { flowingFieldKey } from '../theme/background/flowingField.ts';
import { atom } from 'jotai/vanilla';
import { windowShellAtom } from '../host/windowShell.ts';
import { translateAtom } from '../i18n/locale.ts';
import { desktopLyricsKey, startDesktopLyrics } from '../lyrics/desktop/desktopLyrics.ts';
import { menuIconOf } from '../shell/trayIcons.ts';
import { currentTrackAtom, playbackAtom } from '../playback/playback.ts';
import { audioStreamsKey, startAudioStreams } from '../playback/audioStreams.ts';
import { accentRampAtom } from '../theme/accentState.ts';
import { migrateColumnPreferences } from '../table/columns/columnMigration.ts';
import { migratePlaylistGroupsPrefs } from '../playlist/groups/playlistGroupsPrefs.ts';
import { fb } from 'foo-webview-sdk/bridge';
import { migrateLyricsViewPreferences } from '../lyrics/lyricsViewMigration.ts';

/**
 * 先完成偏好迁移，读完浏览器偏好的可信副本并装上页面的偏好存储，再创建服务，各服务同步读到的即是可信值。
 * 颜色存档在渲染前同步恢复，播放订阅随应用服务一起释放
 */
export async function startAppServices(): Promise<AppServices> {
  const dataWriter = startBrowserDataWriter();
  if (fb.isAvailable()) {
    const lyricsMigration = await migrateLyricsViewPreferences(dataWriter, fb);
    // 写锁或存储不可用时任何偏好都写不进去，跳过迁移，下次启动再迁；
    // 其他失败时迁移可能只完成一部分，继续启动会覆盖未迁移的存档，因此停止启动
    if (!lyricsMigration.success && lyricsMigration.reason !== 'unavailable') {
      throw new Error('歌词设置迁移失败');
    }
  }
  const columns = await migrateColumnPreferences(dataWriter);
  const background = columns.success ? await migrateWindowBackground(dataWriter) : columns;
  const migration = background.success ? await migratePlaylistGroupsPrefs(dataWriter) : background;
  const prefs = await openBrowserPrefStorage(
    migration.success
      ? dataWriter
      : {
          run: dataWriter.run,
          readAll: async () => migration,
        },
  );
  installPrefStorage(prefs);
  const services = startServices(dataWriter, prefs);
  loadPlayButtonStyle(services.store);
  loadWindowBackground(services.store);
  loadMainFrame(services.store);
  const windowCorners = startWindowCorners(services.store, fb);
  loadSurfaceTint(services.store);
  loadFontChoice(services.store);
  const backgroundImage = startBackgroundImage(services.store);
  const baseAccent = startBaseAccent(services.store);
  const colors = startColorIntegration(services.store, { artwork: services.artwork });
  const flowing = startFlowingBackground(services.store);
  const audioStreams = startAudioStreams(services.store, fb, {
    state: playbackAtom,
    holdPosition: (position) => services.playback.holdPosition(position),
  });
  const lyrics = startLyricsIntegration(services);
  const desktopLyrics = startDesktopLyrics(services.store, {
    lyrics: { ...lyrics.service, seek: lyrics.seek },
    track: currentTrackAtom,
    ramp: accentRampAtom,
    shown: atom((get) => get(windowShellAtom).active && get(lyrics.shown)),
    process: atom((get) => {
      const { optimize, maskMode, maskChar, overscan } = get(lyrics.display.display);
      return { optimize, maskMode, maskChar, overscan };
    }),
    font: fontChoiceAtom,
    translate: translateAtom,
    writer: services.configWriter,
    menuIcon: menuIconOf,
  });
  return {
    ...services,
    bindings: [
      ...services.bindings,
      bindService(lyricsIntegrationKey, lyrics),
      bindService(lyricsArchiveKey, lyrics.archive),
      bindService(desktopLyricsKey, desktopLyrics),
      bindService(flowingFieldKey, flowing),
      bindService(audioStreamsKey, audioStreams),
    ],
    dispose() {
      windowCorners.dispose();
      audioStreams.dispose();
      flowing.dispose();
      desktopLyrics.dispose();
      lyrics.dispose();
      backgroundImage.dispose();
      colors.dispose();
      baseAccent.dispose();
      services.dispose();
      installPrefStorage(null);
    },
  };
}
