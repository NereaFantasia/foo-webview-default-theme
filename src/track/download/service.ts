// 下载服务：队列之上加设置、下载位置、超量确认与完成通知

import type { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { settle } from '../../host/hostCall.ts';
import type { LibraryEventsFace } from '../../host/libraryContract.ts';
import { briefNoticeAtom } from '../../kit/briefNotice.ts';
import { serviceKey } from '../../kit/serviceKey.ts';
import type { Store } from '../../kit/store.ts';
import { downloadablePlatformsAtom } from '../../playback/musicStatus.ts';
import { UNKNOWN_SPACE, type DiskSpace } from '../../server/diskSpace.ts';
import {
  MUSIC_QUALITIES,
  type MusicPlatform,
  type MusicQuality,
  type MusicTrack,
} from '../../server/musicObjects.ts';
import {
  comparableTier,
  fileKey,
  startDownloadedFiles,
  type DownloadedFiles,
  type DownloadedFilesHost,
} from './downloadedFiles.ts';
import { startDownloads, type DownloadDeps } from './downloads.ts';
import { trashFile } from './finishDownload.ts';
import { DOWNLOAD_PREFS, downloadEnabledAtom, type DownloadPrefs } from './prefs.ts';
import type { DownloadItem, HeldFile } from './records.ts';
import { canDownload, sourceMark } from './tags.ts';
import { readUsage, type DownloadUsage } from './usage.ts';

/** 一次加入超过这么多首时先确认 */
const CONFIRM_OVER = 50;
/** 从媒体库读来源标记时最多取多少个 */
const MARKS_LIMIT = 1_000_000;

export interface DownloadServiceDeps extends Omit<
  DownloadDeps,
  'settings' | 'enabled' | 'platforms' | 'space'
> {
  readonly host: DownloadDeps['host'] &
    Pick<DownloadedFilesHost, 'titleformat'> & {
      readonly shell: Pick<typeof fb.shell, 'showInExplorer'>;
    };
  /** `root` 与临时文件所在磁盘的容量与剩余空间；读不出时各项为 null，不抛错 */
  space(root: string): Promise<DiskSpace>;
  /** 没有手选时的下载位置；没有媒体库时为 null */
  readonly defaultRoot: Atom<string | null>;
  /** 默认音质，下载音质选「同默认音质」时用它 */
  readonly quality: Atom<MusicQuality>;
  /** 媒体库的变更事件：下完的文件要等宿主收进媒体库 */
  readonly events: LibraryEventsFace;
  readonly dialog: Pick<typeof fb.dialog, 'openFolder'>;
  readonly library: Pick<typeof fb.library, 'getFieldValues' | 'search' | 'getStats'>;
  /** 媒体库各文件夹的路径 */
  readonly libraryRoots: Atom<readonly string[]>;
  /** 打开设置页并落到下载那张卡 */
  openSettings(): void;
}

/** 等用户确认的一批 */
export interface DownloadRequest {
  readonly tracks: readonly MusicTrack[];
  /** 这次请求里已下载或已在队列里的首数 */
  readonly skipped: number;
}

/** 队列下完一轮的结果，或要下载的曲目都不必再下 */
export type DownloadNotice =
  | {
      readonly kind: 'ended';
      readonly done: number;
      readonly failed: number;
      /** 要升级音质、平台却没有更高的，保留了原来的文件 */
      readonly kept: number;
      /** 这一轮只有一首且失败时给出 */
      readonly single: DownloadItem | null;
    }
  | { readonly kind: 'held'; readonly count: number };

export type UpgradeState = 'available' | 'reached';

const rank = (quality: MusicQuality) => MUSIC_QUALITIES.indexOf(quality);

/** 文件的实际档位，媒体库里读不出时用记录里的，换算成能与平台比较的一档 */
function qualityOf(files: DownloadedFiles | null, platform: MusicPlatform, held: HeldFile) {
  const quality = files?.get(fileKey(held.path))?.quality ?? held.quality;
  return quality ? comparableTier(platform, quality) : null;
}

export type DownloadService = ReturnType<typeof startDownloadService>;

export const downloadsKey = serviceKey<DownloadService>('downloads');

const SAVED = atom<Atom<ReadonlyMap<string, string>> | null>(null);
const NONE: ReadonlyMap<string, string> = new Map();

/** 已下载的曲目，键是 `sourceMark`，值是文件路径；找不到文件的不在内，下载总开关关着时为空 */
export const downloadedPathsAtom: Atom<ReadonlyMap<string, string>> = atom((get) => {
  const saved = get(SAVED);
  return saved && get(downloadEnabledAtom) ? get(saved) : NONE;
});

export function startDownloadService(store: Store, deps: DownloadServiceDeps) {
  DOWNLOAD_PREFS.load(store, deps.storage);
  const root = atom((get) => get(DOWNLOAD_PREFS.atom).root ?? get(deps.defaultRoot));
  const space = async () => {
    const at = store.get(root);
    return at ? deps.space(at) : UNKNOWN_SPACE;
  };
  /** 这一轮排过队的曲目，与其中保留了原来文件的首数 */
  const round = new Set<string>();
  let kept = 0;
  const { add: push, ...queue } = startDownloads(store, {
    ...deps,
    enabled: downloadEnabledAtom,
    platforms: downloadablePlatformsAtom,
    space,
    settings: () => {
      const { quality, folder, file, customFields } = store.get(DOWNLOAD_PREFS.atom);
      return {
        quality: quality ?? store.get(deps.quality),
        root: store.get(root),
        folder,
        file,
        customFields,
      };
    },
    heldQuality: (platform, held) => qualityOf(store.get(library.files), platform, held),
    onRestored: (id, unchanged) => {
      round.delete(id);
      if (unchanged) kept += 1;
    },
  });
  const request = atom<DownloadRequest | null>(null);
  const notice = atom<DownloadNotice | null>(null);
  const usage = atom<DownloadUsage | null>(null);
  // 下载途中队列状态随进度频繁更新，记录的引用不变；单独取出，依赖它的各项不重算
  const items = atom((get) => get(queue.state).items);
  const library = startDownloadedFiles(
    store,
    { library: deps.library, titleformat: deps.host.titleformat, events: deps.events },
    atom((get) => get(downloadEnabledAtom) || get(items).some(({ status }) => status === 'done')),
    deps.ready,
  );
  /** 上次核对时找不到文件的记录，值是当时的 `at`；重新下载后 `at` 改变，这一项随之失效 */
  const absent = atom<ReadonlyMap<string, number>>(new Map());
  /** 最近一次核对的编号，之前发出的答回时作废 */
  let checks = 0;
  /** 要求过逐个核对，还没有完成 */
  let unchecked = false;
  /** 已完成但找不到文件的记录的 `id` */
  const missing = atom((get): ReadonlySet<string> => {
    const gone = get(absent);
    return new Set(
      get(items)
        .filter(({ id, status, at }) => status === 'done' && gone.get(id) === at)
        .map(({ id }) => id),
    );
  });
  store.set(
    SAVED,
    atom((get) => {
      const saved = new Map<string, string>();
      for (const { ref, track } of get(library.files)?.values() ?? [])
        if (ref) saved.set(sourceMark(ref), track.absolutePath);
      const gone = get(missing);
      for (const { id, status, path, previous } of get(items)) {
        const kept = status === 'done' ? path : previous?.path;
        if (gone.has(id)) saved.delete(id);
        else if (kept && !saved.has(id)) saved.set(id, kept);
      }
      return saved;
    }),
  );

  const offState = store.sub(queue.state, () => {
    const { items, active } = store.get(queue.state);
    const waiting = items.filter((item) => item.status === 'waiting');
    for (const item of waiting) round.add(item.id);
    if (waiting.length || active || !(round.size || kept)) return;
    const ended = items.filter((item) => round.has(item.id));
    const same = kept;
    round.clear();
    kept = 0;
    if (!ended.length && !same) return;
    const failures = ended.filter((item) => item.status === 'failed');
    store.set(notice, {
      kind: 'ended',
      done: ended.length - failures.length,
      failed: failures.length,
      kept: same,
      single: ended.length === 1 && !same ? (failures[0] ?? null) : null,
    });
  });

  function setPrefs(change: Partial<DownloadPrefs>) {
    DOWNLOAD_PREFS.set(store, { ...store.get(DOWNLOAD_PREFS.atom), ...change }, deps.storage);
  }

  /** 打开选文件夹的对话框；选了答 true */
  async function chooseRoot(): Promise<boolean> {
    const current = store.get(root);
    const answer = await settle(() =>
      deps.dialog.openFolder(current ? { defaultPath: current } : {}),
    );
    if (answer?.success !== true || answer.canceled) return false;
    setPrefs({ root: answer.folderPath });
    return true;
  }

  /** `wanted` 里已在排队或已下载的：媒体库里有同一来源标记的文件，或下载记录里的文件还在 */
  async function heldMarks(wanted: ReadonlySet<string>): Promise<ReadonlySet<string>> {
    const held = new Set<string>();
    const answer = await settle(() => deps.library.getFieldValues('ONLINE_SOURCE', MARKS_LIMIT));
    if (answer?.success) for (const { name } of answer.values) held.add(name);
    const known = store.get(queue.state).items.filter(({ id }) => wanted.has(id) && !held.has(id));
    await Promise.all(
      known.map(async ({ id, status, path }) => {
        if (status === 'waiting') held.add(id);
        if (status !== 'done' || !path) return;
        const found = await settle(() => deps.host.file.exists(path));
        // 查不到时当作还在，不重复下载
        if (!found?.success || found.exists) held.add(id);
      }),
    );
    return held;
  }

  /**
   * 核对已完成的记录对应的文件是否存在，答媒体库里的文件与媒体库外文件还在的记录；被后来的核对取代时答 null。
   * 媒体库里有的文件缺省以媒体库为准，`every` 为真时也逐个核对：文件已删除，媒体库的条目可能还没更新
   */
  async function verify(every = false) {
    if (every) unchecked = true;
    const full = unchecked;
    const mine = (checks += 1);
    await deps.ready;
    await library.ready();
    const files: DownloadedFiles = store.get(library.files) ?? new Map();
    const marks = new Map(
      [...files.values()].flatMap(({ ref, track }) =>
        ref ? [[sourceMark(ref), track.absolutePath] as const] : [],
      ),
    );
    const before = store.get(absent);
    const gone = new Map<string, number>();
    const moved = new Map<string, string>();
    const outside: DownloadItem[] = [];
    await Promise.all(
      store.get(items).map(async (item) => {
        const { id, status, path, at } = item;
        if (status !== 'done' || !path) return;
        const listed = files.has(fileKey(path));
        if (listed && !full && before.get(id) !== at) return;
        const found = await settle(() => deps.host.file.exists(path));
        // 查不到时当作还在
        if (!found?.success || found.exists) {
          if (!listed) outside.push(item);
          return;
        }
        const other = marks.get(id);
        if (other && fileKey(other) !== fileKey(path)) moved.set(id, other);
        else gone.set(id, at);
      }),
    );
    if (mine !== checks) return null;
    if (full) unchecked = false;
    store.set(absent, gone);
    if (moved.size) queue.relocate(moved);
    return { files, outside, mine };
  }

  // 媒体库去掉了一个文件时，它可能已被删除；记录随之核对，不等打开下载页
  const offFiles = store.sub(library.files, () => void verify());

  /** 核对文件，再重读磁盘占用；没有下载位置时不读占用。`every` 同 `verify` */
  async function refresh(every = false) {
    const found = await verify(every);
    const at = store.get(root);
    if (!found || !at) return;
    const { files, outside, mine } = found;
    const [taken, { target }] = await Promise.all([
      readUsage({ library: deps.library }, at, store.get(deps.libraryRoots), files, outside),
      space(),
    ]);
    if (mine === checks) store.set(usage, { ...taken, volume: target });
  }

  /** 加入队列。没有下载位置时先让用户选，取消就不加 */
  async function enqueue(tracks: readonly MusicTrack[]) {
    if (!tracks.length) return;
    await deps.ready;
    if (store.get(root) === null && !(await chooseRoot())) return;
    push(tracks);
  }

  return {
    ...queue,
    /** 还没下完的首数，含失败的 */
    remaining: atom((get) => get(items).filter((item) => item.status !== 'done').length),
    /** 媒体库里下载来的文件；还没读过时为 null */
    files: library.files,
    missing,
    /**
     * 一首已完成的曲目能不能升级音质：`available` 能；`reached` 已达到设置的下载音质；
     * null 是没有可升级的，包括找不到文件、认不出音质、平台没有更高的一档或现在不能下载
     */
    upgradeState: atom((get) => {
      const files = get(library.files);
      const gone = get(absent);
      const setting = get(DOWNLOAD_PREFS.atom).quality ?? get(deps.quality);
      const platforms = get(downloadablePlatformsAtom);
      return ({ id, track, status, path, ...file }: DownloadItem): UpgradeState | null => {
        if (status !== 'done' || !path || gone.get(id) === file.at) return null;
        if (!canDownload(track.ref, platforms)) return null;
        const now = qualityOf(files, track.ref.platform, { path, ...file });
        // 曲目没标有哪几档时不拦，下载前由平台给的音质决定
        const best = track.qualities.length ? Math.max(...track.qualities.map(rank)) : Infinity;
        if (!now || best <= rank(now)) return null;
        return rank(setting) > rank(now) ? 'available' : 'reached';
      };
    }),
    root: root as Atom<string | null>,
    request: atom((get) => get(request)) as Atom<DownloadRequest | null>,
    notice: atom((get) => get(notice)) as Atom<DownloadNotice | null>,
    /** 下载位置所在磁盘的占用；没读过时为 null */
    usage: atom((get) => get(usage)) as Atom<DownloadUsage | null>,
    setPrefs,
    chooseRoot,
    openSettings: deps.openSettings,

    /**
     * 菜单的「下载」：不必再下的跳过，全都不必再下时只出通知。超过 `CONFIRM_OVER` 首时只记下请求，
     * 确认后才加入
     */
    async download(tracks: readonly MusicTrack[]) {
      const platforms = store.get(downloadablePlatformsAtom);
      const wanted = tracks.filter((track) => canDownload(track.ref, platforms));
      const held = await heldMarks(new Set(wanted.map((track) => sourceMark(track.ref))));
      const fresh = wanted.filter((track) => !held.has(sourceMark(track.ref)));
      if (!fresh.length) {
        if (wanted.length) store.set(notice, { kind: 'held', count: wanted.length });
        return;
      }
      if (fresh.length <= CONFIRM_OVER) return enqueue(fresh);
      store.set(request, { tracks: fresh, skipped: wanted.length - fresh.length });
    },

    refresh,

    /** 把已完成记录的文件移进回收站，移走的连记录一起去掉；有移不走的出通知 */
    async trash(ids: readonly string[]) {
      const wanted = new Set(ids);
      const gone: string[] = [];
      let failed = false;
      // 一次移一个：某个文件被占用或路径被拒时，其余的照常移
      for (const { id, status, path } of store.get(items)) {
        if (!wanted.has(id) || status !== 'done' || !path) continue;
        let moved = await trashFile(deps.host, path);
        if (!moved) {
          // 等结果超时时，文件可能已经移走
          const found = await settle(() => deps.host.file.exists(path));
          moved = found?.success === true && !found.exists;
        }
        if (moved) gone.push(id);
        else failed = true;
      }
      queue.remove(gone);
      if (failed) store.set(briefNoticeAtom, { text: 'download.trashFailed' });
    },

    /** 在资源管理器里选中已下载的文件；文件已经不在时出通知并重新核对 */
    async reveal(path: string) {
      const found = await settle(() => deps.host.file.exists(path));
      if (!found?.success || found.exists) {
        await settle(() => deps.host.shell.showInExplorer(path));
        return;
      }
      store.set(briefNoticeAtom, { text: 'download.missingFile' });
      await verify(true);
    },

    async confirm() {
      const asked = store.get(request);
      store.set(request, null);
      if (asked) await enqueue(asked.tracks);
    },

    cancel: () => store.set(request, null),
    dismissNotice: () => store.set(notice, null),

    dispose() {
      checks += 1;
      store.set(SAVED, null);
      offState();
      offFiles();
      library.dispose();
      queue.dispose();
    },
  };
}
