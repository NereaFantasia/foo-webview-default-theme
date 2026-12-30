import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { defineConfigPref, startConfigPrefs, type ConfigPrefFace } from '../host/configPref.ts';
import type { ConfigWriter } from '../host/configWrite.ts';
import { serviceKey } from '../kit/serviceKey.ts';
import { isNightlyVersion } from '../kit/nightlyVersion.ts';
import type { Store } from '../kit/store.ts';
import { CHANGELOG_IMAGE_LIMIT, type LogPicture } from './changelogBlocks.ts';
import { compareVersions, isStableVersion } from './contract.ts';
import { confirmedStartupAtom } from './loaderConfirmation.ts';
import { fetchVerified, type ReleaseHttp } from './releaseFetch.ts';
import type { UpdaterService } from './updater.ts';

const SEEN = defineConfigPref<string | null>('defaultTheme.changelog.seen', null, (value) =>
  isStableVersion(value) ? value : undefined,
);

export interface ChangelogView {
  readonly opened: Atom<boolean>;
  readonly selected: Atom<string | null>;
  show(): void;
  close(): void;
  select(version: string): void;
  /** 取回更新内容里的一张图，答可以直接显示的地址，关窗后作废；取不到时为 null，再次调用会重取 */
  picture(file: LogPicture): Promise<string | null>;
  dispose(): void;
}

export function startChangelogView(
  store: Store,
  updater: Pick<UpdaterService, 'changelog' | 'catalog' | 'check'>,
  writer: Pick<ConfigWriter, 'set'>,
  host: ConfigPrefFace = fb,
  http: ReleaseHttp = fb.http,
): ChangelogView {
  const prefs = startConfigPrefs(store, [SEEN], host, writer);
  const opened = atom(false);
  const selected = atom<string | null>(null);
  let disposed = false;
  let ready = false;
  let initialized = false;
  let picked = false;
  let manual = false;
  const pictures = new Map<string, Promise<string | null>>();

  function dropPictures(): void {
    for (const loading of pictures.values())
      void loading.then((url) => {
        if (url) URL.revokeObjectURL(url);
      });
    pictures.clear();
  }

  function choose(): void {
    if (!store.get(opened)) return;
    const entries = store.get(updater.changelog)?.entries ?? [];
    const selectedVersion = entries.find((entry) => entry.version === store.get(selected))?.version;
    if (picked && selectedVersion) return;
    picked = false;
    const target = manual ? store.get(updater.catalog)?.target : null;
    const current = store.get(confirmedStartupAtom)?.session.version.v;
    store.set(
      selected,
      entries.find((entry) => entry.version === target)?.version ??
        selectedVersion ??
        entries.find((entry) => entry.version === current)?.version ??
        entries[0]?.version ??
        null,
    );
  }

  function sync(): void {
    if (disposed) return;
    const current = store.get(confirmedStartupAtom)?.session.version.v;
    // 每日构建不弹出也不记已读：记下它，换回正式版后更低的版本号就不再弹出
    if (ready && current && !initialized && !isNightlyVersion(current)) {
      const seen = store.get(SEEN.atom);
      const upgraded = seen !== null && (compareVersions(current, seen) ?? 0) > 0;
      const entry = store.get(updater.changelog)?.entries.find((item) => item.version === current);
      // 升级时等本版日志可读后再记已读；首次安装只建立基线，回退不降低已读版本。
      if (!upgraded || entry) {
        initialized = true;
        if (upgraded) {
          manual = false;
          picked = false;
          store.set(selected, current);
          store.set(opened, true);
        }
        if (seen === null || upgraded) void prefs.set(SEEN, current);
      }
    }
    choose();
  }

  const offs = [
    store.sub(confirmedStartupAtom, sync),
    store.sub(updater.changelog, sync),
    store.sub(updater.catalog, sync),
  ];
  void prefs.ready.then(() => {
    ready = true;
    sync();
  });
  return {
    opened: atom((get) => get(opened)),
    selected: atom((get) => get(selected)),
    show() {
      if (disposed) return;
      manual = true;
      picked = false;
      store.set(selected, null);
      store.set(opened, true);
      choose();
      void updater.check();
    },
    close() {
      if (disposed) return;
      store.set(opened, false);
      dropPictures();
    },
    picture({ url, sha256, size }) {
      const known = pictures.get(sha256);
      if (known) return known;
      const loading = fetchVerified(http, url, { sha256, size, limit: CHANGELOG_IMAGE_LIMIT }).then(
        (answer) =>
          answer.ok ? URL.createObjectURL(new Blob([answer.value], { type: 'image/webp' })) : null,
        () => null,
      );
      pictures.set(sha256, loading);
      void loading.then((made) => {
        if (made === null && pictures.get(sha256) === loading) pictures.delete(sha256);
      });
      return loading;
    },
    select(version) {
      if (
        disposed ||
        !store.get(updater.changelog)?.entries.some((entry) => entry.version === version)
      )
        return;
      picked = true;
      store.set(selected, version);
    },
    dispose() {
      disposed = true;
      dropPictures();
      for (const off of offs) off();
      prefs.dispose();
    },
  };
}

export const changelogViewKey = serviceKey<ChangelogView>('changelogView');
