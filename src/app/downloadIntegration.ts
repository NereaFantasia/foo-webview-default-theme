// 下载的装配：缺省下载位置取自媒体库根，取文件、封面与剩余空间在这里注入；关掉下载时离开下载页

import { fb } from 'foo-webview-sdk/bridge';
import { atom } from 'jotai/vanilla';
import type { Store } from '../kit/store.ts';
import { libraryRootsAtom } from '../library/albums/libraryRoots.ts';
import type { MusicClient } from '../playback/musicClient.ts';
import { mainHistoryAtom, type StackHistoryService } from '../nav/navHistory.ts';
import { ONLINE_QUALITY } from '../playback/onlineQuality.ts';
import type { BackendConnection } from '../server/backendConnection.ts';
import type { DownloadDetailsClient } from '../server/downloadDetails.ts';
import { DISK_SPACE_PATH, readDiskSpace } from '../server/diskSpace.ts';
import type { SettingsNavService } from '../settings/settingsNav.ts';
import { playingOnlineKeyAtom } from '../playback/playback.ts';
import { startLocalPlayback } from '../track/download/localPlayback.ts';
import { downloadEnabledAtom } from '../track/download/prefs.ts';
import { startDownloadService } from '../track/download/service.ts';
import {
  createAbout,
  createAlbum,
  createFacts,
  createSaveDetails,
  createStage,
  fetchCover,
} from '../track/download/stage.ts';

/** 缺省下载位置在媒体库根下的子文件夹名 */
const FOLDER = '下载';

/** 曲目最多的那个媒体库根下的子文件夹 */
const defaultRoot = atom((get) => {
  const [largest] = [...get(libraryRootsAtom).roots].sort((a, b) => b.trackCount - a.trackCount);
  return largest ? `${largest.absolutePath.replace(/[\\/]+$/, '')}\\${FOLDER}` : null;
});

const libraryRoots = atom((get) => get(libraryRootsAtom).roots.map((root) => root.absolutePath));

export function startDownloadIntegration(
  store: Store,
  librariesRead: Promise<unknown>,
  settings: Pick<SettingsNavService, 'open'>,
  music: MusicClient,
  connection: Pick<BackendConnection, 'port' | 'health' | 'request'>,
  main: Pick<StackHistoryService, 'replace'>,
  details: Pick<DownloadDetailsClient, 'put'>,
) {
  const service = startDownloadService(store, {
    openSettings: () => settings.open('music', 'download.title'),
    defaultRoot,
    libraryRoots,
    ready: librariesRead,
    quality: ONLINE_QUALITY.atom,
    stage: createStage(store, { client: music, port: connection.port }),
    album: createAlbum(store, { client: music, port: connection.port }),
    about: createAbout(store, { client: music, port: connection.port }),
    facts: createFacts(store, { client: music, port: connection.port }),
    saveDetails: createSaveDetails(store, { details, port: connection.port }),
    cover: fetchCover,
    space: async (path) =>
      readDiskSpace(await connection.request(DISK_SPACE_PATH, { path }).catch(() => null)),
    online: () => navigator.onLine,
    host: fb,
    events: fb,
    dialog: fb.dialog,
    library: fb.library,
  });
  const local = startLocalPlayback(store, {
    files: service.files,
    items: atom((get) => get(service.state).items),
    backend: atom((get) => get(connection.health)?.launchId ?? null),
    playing: playingOnlineKeyAtom,
    send: music.localFiles,
  });
  // 关着时经后退、前进或启动恢复到了下载页，也改去首页
  const leave = () => {
    if (!store.get(downloadEnabledAtom) && store.get(mainHistoryAtom).place.id === 'downloads')
      main.replace({ id: 'home' });
  };
  const offs = [store.sub(downloadEnabledAtom, leave), store.sub(mainHistoryAtom, leave)];
  leave();
  return {
    ...service,
    dispose() {
      for (const off of offs) off();
      local.dispose();
      service.dispose();
    },
  };
}
