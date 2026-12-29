import { atom } from 'jotai/vanilla';
import type { Store } from '../../src/kit/store.ts';
import { startMusicStatus } from '../../src/playback/musicStatus.ts';
import type { MusicTrack } from '../../src/server/musicObjects.ts';
import { DOWNLOAD_PREFS_STORAGE_KEY } from '../../src/track/download/prefs.ts';
import { DOWNLOADS_STORAGE_KEY } from '../../src/track/download/records.ts';
import { startDownloadService } from '../../src/track/download/service.ts';
import { sourceMark } from '../../src/track/download/tags.ts';
import { installDownloadHost } from './downloadHost.ts';
import { musicStatusSources } from './music.ts';

/** 真的下载服务，网易云可下载，记录里只有 `track` 一首，已下载到 `path` */
export function startSavedDownloads(store: Store, track: MusicTrack, path: string) {
  const { host } = installDownloadHost({ taken: { [path]: sourceMark(track.ref) } });
  host.answer('shell.showInExplorer', { success: true });
  const items = [{ track, status: 'done', path, at: 1 }];
  const kept = new Map([
    [DOWNLOAD_PREFS_STORAGE_KEY, JSON.stringify({ enabled: true })],
    [DOWNLOADS_STORAGE_KEY, JSON.stringify({ items, paused: true })],
  ]);
  const storage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
  const status = startMusicStatus(
    store,
    { status: () => new Promise(() => {}) },
    null,
    async () => {},
    storage,
  );
  status.apply({
    platforms: ['wy'],
    sources: musicStatusSources(['wy']),
    ncm: 'loaded',
    lx: 'unconfigured',
    lxServer: null,
    lxHosted: false,
    unblock: false,
  });
  const service = startDownloadService(store, {
    stage: () => new Promise(() => {}),
    album: async () => null,
    cover: async () => null,
    space: async () => ({ target: null, temp: null }),
    online: () => true,
    host: host.fb,
    storage,
    ready: Promise.resolve(),
    defaultRoot: atom<string | null>('E:\\Music\\下载'),
    quality: atom('flac' as const),
    dialog: host.fb.dialog,
    library: host.fb.library,
    libraryRoots: atom<readonly string[]>([]),
    events: host.fb,
    openSettings: () => {},
  });
  return {
    host,
    service,
    dispose() {
      service.dispose();
      status.dispose();
    },
  };
}
