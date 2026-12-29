// 下载队列：一次下一首，记录跨重启保留。把一首取到临时文件由调用方注入

import type { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { settle } from '../../host/hostCall.ts';
import type { PrefStorage } from '../../kit/localPref.ts';
import type { Store } from '../../kit/store.ts';
import type { DiskSpace } from '../../server/diskSpace.ts';
import { MusicError } from '../../server/musicError.ts';
import {
  slimSavedTrackDetails,
  type MusicAbout,
  type MusicFacts,
  type SavedTrackDetails,
} from '../../server/musicFacts.ts';
import {
  type MusicPlatform,
  type MusicQuality,
  type MusicTrack,
} from '../../server/musicObjects.ts';
import type { MusicFailureCode } from '../../server/musicProtocol.ts';
import { NOT_BETTER } from '../../server/musicDownload.ts';
import { finishDownload, type FinishHost, type FinishInput } from './finishDownload.ts';
import { patternSegments } from './naming.ts';
import {
  capped,
  STORED,
  type DownloadItem,
  type DownloadReason,
  type HeldFile,
} from './records.ts';
import { canDownload, downloadTags, sourceMark, type DownloadAlbum } from './tags.ts';
import { speedMeter } from './transfer.ts';

/** 两首之间隔开，免得平台当成批量抓取 */
const GAP_MS = 1500;
/** Apple Music 曲目之间留更长间隔，降低触发频控的概率 */
const AM_GAP_MS = 4000;
const ATTEMPTS = 3;
/** 第 n 次重试前等 n 个这么久 */
const RETRY_MS = 1000;
/** 不知道文件大小时，按一首无损估计要用的空间 */
const TRACK_BYTES = 50 * 1024 * 1024;

/** 这些原因让这个平台的曲目都下不了 */
const PLATFORM_STOPS = new Set<MusicFailureCode>([
  'authentication',
  'rate-limited',
  'verification-required',
  'not-installed',
  'license-refused',
  'settings-unavailable',
]);
const RETRIED = new Set<MusicFailureCode>(['timeout', 'upstream-unavailable', 'cancelled']);

/** 无免费曲目的平台缺少会员时暂停整个平台，避免整批连续失败 */
const stopsPlatform = (platform: MusicPlatform, code: MusicFailureCode) =>
  PLATFORM_STOPS.has(code) || (platform === 'am' && code === 'membership-required');

/**
 * 让整个队列停下的原因：写不进下载位置、下载位置或临时文件所在的磁盘空间不足、命名或字段的写法有误、
 * 没有网络
 */
export type DownloadHalt = 'write' | 'full' | 'tempFull' | 'pattern' | 'offline';

export interface DownloadState {
  readonly items: readonly DownloadItem[];
  /** 用户按了「全部暂停」，跨重启保留 */
  readonly paused: boolean;
  readonly halted: DownloadHalt | null;
  /** 停下的平台与原因 */
  readonly stopped: Readonly<Partial<Record<MusicPlatform, MusicFailureCode>>>;
  /** 正在下的一首；`size` 是总字节数，上游没报时为 null */
  readonly active: {
    readonly id: string;
    readonly phase: 'loading' | 'tagging';
    readonly received: number;
    readonly size: number | null;
    /** 下载速率，字节每秒；刚开始下和写标签时为 null */
    readonly speed: number | null;
  } | null;
}

export interface DownloadSettings {
  /** 缺这一档时由取文件的一方降一档 */
  readonly quality: MusicQuality;
  /** 下载位置；还没选时为 null */
  readonly root: string | null;
  /** `FOLDER_PATTERNS` 的写法 */
  readonly folder: string;
  readonly file: string;
  readonly customFields: FinishInput['customFields'];
}

export interface StagedDownload {
  readonly path: string;
  readonly extension: string;
  readonly bytes: number;
  readonly quality: MusicQuality | null;
}

export interface DownloadDeps {
  /**
   * 把一首取到临时文件。平台与网络的问题抛 `MusicError`；抛别的错误视为本机写不进，整个队列停下。
   * 给了 `above`、平台的音质又不高于它时答 `NOT_BETTER`
   */
  stage(
    track: MusicTrack,
    quality: MusicQuality,
    signal: AbortSignal,
    progress: (received: number, size: number | null) => void,
    above?: MusicQuality,
  ): Promise<StagedDownload | typeof NOT_BETTER>;
  /** 要升级音质的原文件现在是哪一档；认不出时为 null，这一首不升级 */
  heldQuality?(platform: MusicPlatform, file: HeldFile): MusicQuality | null;
  /** 升级音质的一首恢复成了原来的文件；`kept` 为真时是平台没有更高的音质，为假时是用户取消 */
  onRestored?(id: string, kept: boolean): void;
  /** 曲目所在的专辑；不属于专辑时为 null。平台与网络的问题抛 `MusicError` */
  album(track: MusicTrack, signal: AbortSignal): Promise<DownloadAlbum | null>;
  /** 曲目的进阶发行、流派与音频分析信息；不提供或取不到时为 null */
  about?(track: MusicTrack, signal: AbortSignal): Promise<MusicAbout | null>;
  /** 曲目的制作名单；不提供或取不到时为 null */
  facts?(track: MusicTrack, signal: AbortSignal): Promise<MusicFacts | null>;
  /** 下载完成后持久保存单曲附带资料（声学分析、节拍与制作名单） */
  saveDetails?(track: MusicTrack, details: SavedTrackDetails, signal: AbortSignal): Promise<void>;
  /** 封面的原始字节；取不到时为 null */
  cover(track: MusicTrack, signal: AbortSignal): Promise<Uint8Array | null>;
  settings(): DownloadSettings;
  /** 总开关。关着时不下载，排队的留着 */
  readonly enabled: Atom<boolean>;
  /** 当前允许下载的平台集合 */
  readonly platforms: Atom<ReadonlySet<MusicPlatform>>;
  /** 下载位置与临时文件所在磁盘的剩余空间；读不出时各项为 null，不抛错 */
  space(): Promise<DiskSpace>;
  /** 系统是否连着网络 */
  online(): boolean;
  /** `settings` 读得出缺省下载位置之后兑现；之前不开始下载 */
  ready?: Promise<unknown>;
  host: Omit<FinishHost, 'file'> & {
    readonly file: Pick<typeof fb.file, 'exists' | 'moveAsync' | 'delete' | 'deleteAsync'>;
  };
  /** 缺省是页面的偏好存储 */
  storage?: PrefStorage | null;
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', done);
      resolve();
    }, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}

export function startDownloads(store: Store, deps: DownloadDeps) {
  const state = atom<DownloadState>({
    ...STORED.read(deps.storage),
    halted: null,
    stopped: {},
    active: null,
  });
  let running = false;
  let current: AbortController | null = null;
  let gap: AbortController | null = null;
  const lastEnd = new Map<MusicPlatform, number>();
  let disposed = false;

  function update(change: Partial<DownloadState>) {
    if (disposed) return;
    const next = { ...store.get(state), ...change };
    store.set(state, next);
    if (change.items || change.paused !== undefined)
      STORED.write({ items: next.items, paused: next.paused }, deps.storage);
  }

  const patch = (id: string, change: Partial<DownloadItem>) =>
    update({
      items: store.get(state).items.map((item) => (item.id === id ? { ...item, ...change } : item)),
    });

  const next = () => {
    const { items, paused, halted, stopped } = store.get(state);
    if (disposed || paused || halted || !store.get(deps.enabled)) return undefined;
    return items.find((item) => item.status === 'waiting' && !stopped[item.track.ref.platform]);
  };

  /** 已取消或移除的不改 */
  const fail = (id: string, reason: DownloadReason) => {
    if (store.get(state).items.some((item) => item.id === id && item.status === 'waiting'))
      patch(id, { status: 'failed', reason, at: Date.now() });
  };

  const settleAs = (next: DownloadItem) =>
    update({ items: store.get(state).items.map((item) => (item.id === next.id ? next : item)) });

  /** 平台没有更高的音质：恢复成原来的文件 */
  function keepHeld({ id, track }: DownloadItem, held: HeldFile) {
    deps.onRestored?.(id, true);
    settleAs({ id, track, status: 'done', ...held });
  }

  /** 写不进时停下队列；剩余空间放不下 `bytes` 字节时，原因记成空间不足 */
  async function haltWrite(disk: keyof DiskSpace, bytes: number | null) {
    const volume = (await deps.space())[disk];
    const full = volume !== null && volume.free < (bytes ?? TRACK_BYTES);
    update({ halted: !full ? 'write' : disk === 'temp' ? 'tempFull' : 'full' });
  }

  /**
   * 文件夹与标签要用的专辑。平台给不出这张专辑时为 null；会让平台停下或要重试的失败照常抛出，
   * 不改用曲目自带的信息，否则同一张专辑会分进几个文件夹
   */
  async function albumOf(track: MusicTrack, signal: AbortSignal) {
    try {
      return await deps.album(track, signal);
    } catch (error) {
      signal.throwIfAborted();
      if (
        error instanceof MusicError &&
        (stopsPlatform(track.ref.platform, error.code) || RETRIED.has(error.code))
      )
        throw error;
      return null;
    }
  }

  /** 进阶标签要用的曲目介绍；平台不提供或暂时取不到时为 null，只透传平台级停顿 */
  async function aboutOf(track: MusicTrack, signal: AbortSignal) {
    if (!deps.about) return null;
    try {
      return await deps.about(track, signal);
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof MusicError && stopsPlatform(track.ref.platform, error.code)) throw error;
      return null;
    }
  }

  /** 制作名单只作本地附带留存，失败时静默返回 null，不阻断下载 */
  async function factsOf(track: MusicTrack, signal: AbortSignal) {
    if (!deps.facts) return null;
    try {
      return await deps.facts(track, signal);
    } catch {
      return null;
    }
  }

  /** 取一次并放进下载位置；队列级与单首的结果在这里记下，上游的问题抛给调用方 */
  async function attempt(item: DownloadItem, signal: AbortSignal) {
    const settings = deps.settings();
    if (!settings.root) return update({ halted: 'write' });
    update({ active: { id: item.id, phase: 'loading', received: 0, size: null, speed: null } });
    const { previous } = item;
    const found = previous && (await settle(() => deps.host.file.exists(previous.path)));
    // 原来的文件已不在时照常下载
    const held = found?.success && !found.exists ? undefined : previous;
    const above = held && (deps.heldQuality?.(item.track.ref.platform, held) ?? null);
    if (held && !above) return keepHeld(item, held);
    signal.throwIfAborted();
    const album = await albumOf(item.track, signal);
    const about = await aboutOf(item.track, signal);
    const tags = downloadTags(item.track, album, about);
    if (!tags) return fail(item.id, 'invalid-request');
    const meter = speedMeter();
    const staged = await deps.stage(
      item.track,
      settings.quality,
      signal,
      (received, size) => {
        if (signal.aborted) return;
        const speed = meter(received);
        update({ active: { id: item.id, phase: 'loading', received, size, speed } });
      },
      above ?? undefined,
    );
    if (staged === NOT_BETTER) {
      signal.throwIfAborted();
      if (held) keepHeld(item, held);
      return;
    }
    let saved = false;
    try {
      signal.throwIfAborted();
      const { bytes } = staged;
      update({
        active: { id: item.id, phase: 'tagging', received: bytes, size: bytes, speed: null },
      });
      const cover = await deps.cover(item.track, signal);
      signal.throwIfAborted();
      const result = await finishDownload(deps.host, {
        staged: staged.path,
        extension: staged.extension,
        tags,
        customFields: settings.customFields,
        cover,
        durationMs: item.track.durationMs,
        root: settings.root,
        segments: patternSegments(settings.folder, settings.file),
        replaces: held?.path,
      });
      saved = result.outcome === 'saved';
      if (result.outcome === 'saved' || result.outcome === 'duplicate') {
        if (deps.saveDetails) {
          const facts = await factsOf(item.track, signal);
          const slim = slimSavedTrackDetails({ about, facts });
          if (slim && !signal.aborted)
            await deps.saveDetails(item.track, slim, signal).catch(() => {});
        }
        settleAs({
          id: item.id,
          track: item.track,
          status: 'done',
          path: result.path,
          // 同一首已存在时保留原来的文件，本次取到的音质与大小不属于它
          ...(saved ? { bytes: staged.bytes } : {}),
          ...(saved && staged.quality ? { quality: staged.quality } : {}),
          ...(about?.editions?.includes('Apple Digital Master') ? { adm: true } : {}),
          at: Date.now(),
        });
      } else if (result.outcome === 'move-failed') await haltWrite('target', staged.bytes);
      else if (result.outcome === 'pattern-failed') update({ halted: 'pattern' });
      else fail(item.id, result.outcome);
    } finally {
      if (!saved) await settle(() => deps.host.file.delete(staged.path, { moveToTrash: false }));
    }
  }

  async function download(item: DownloadItem) {
    const controller = new AbortController();
    current = controller;
    const { signal } = controller;
    try {
      for (let tries = 1; ; tries += 1) {
        try {
          return await attempt(item, signal);
        } catch (error) {
          if (signal.aborted) return;
          if (!(error instanceof MusicError))
            return await haltWrite('temp', store.get(state).active?.size ?? null);
          const { code } = error;
          if (stopsPlatform(item.track.ref.platform, code))
            return update({
              stopped: { ...store.get(state).stopped, [item.track.ref.platform]: code },
            });
          if (!RETRIED.has(code)) return fail(item.id, code);
          if (!deps.online()) return update({ halted: 'offline' });
          if (tries >= ATTEMPTS) return fail(item.id, code);
          await delay(RETRY_MS * tries, signal);
          if (signal.aborted) return;
        }
      }
    } finally {
      current = null;
      update({ active: null });
    }
  }

  async function pump() {
    if (running) return;
    running = true;
    try {
      await deps.ready;
      for (let item = next(); item; item = next()) {
        await download(item);
        lastEnd.set(item.track.ref.platform, Date.now());
        const upcoming = next();
        if (upcoming) {
          const platform = upcoming.track.ref.platform;
          const required = platform === 'am' ? AM_GAP_MS : GAP_MS;
          const elapsed = Date.now() - (lastEnd.get(platform) ?? -Infinity);
          const sleeper = new AbortController();
          gap = sleeper;
          await delay(Math.max(GAP_MS, required - elapsed), sleeper.signal);
          if (gap === sleeper) gap = null;
        }
      }
    } finally {
      running = false;
    }
  }

  /** 中止正在下的这一首与曲间等待 */
  const interrupt = () => {
    current?.abort();
    gap?.abort();
  };

  const offEnabled = store.sub(deps.enabled, () => {
    if (store.get(deps.enabled)) void pump();
    else interrupt();
  });
  void pump();

  return {
    state: atom((get) => get(state)) as Atom<DownloadState>,

    /** 排到队尾；还在队列里的跳过，下完与失败过的重新排。返回加入的首数 */
    add(tracks: readonly MusicTrack[]): number {
      const { items } = store.get(state);
      const platforms = store.get(deps.platforms);
      const known = new Set(items.filter((i) => i.status === 'waiting').map((i) => i.id));
      const added = new Map<string, DownloadItem>();
      for (const track of tracks) {
        const id = sourceMark(track.ref);
        if (known.has(id) || !canDownload(track.ref, platforms)) continue;
        const previous = items.find((item) => item.id === id)?.previous;
        added.set(id, {
          id,
          track,
          status: 'waiting',
          at: Date.now(),
          ...(previous ? { previous } : {}),
        });
      }
      update({
        items: capped([...items.filter((item) => !added.has(item.id)), ...added.values()]),
      });
      void pump();
      return added.size;
    },

    /** 取消下载或移除记录；已下的文件留着。取消升级音质的恢复成原来的文件 */
    remove(ids: readonly string[]) {
      const { items, active } = store.get(state);
      const dropped = new Set(ids);
      if (active && dropped.has(active.id)) current?.abort();
      const left: DownloadItem[] = [];
      for (const item of items) {
        if (!dropped.has(item.id)) left.push(item);
        else if (item.previous) {
          deps.onRestored?.(item.id, false);
          left.push({ id: item.id, track: item.track, status: 'done', ...item.previous });
        }
      }
      update({ items: left });
    },

    /** 失败的重试，找不到文件的重新下载 */
    retry(ids: readonly string[]) {
      const again = new Set(ids);
      update({
        items: store.get(state).items.map(({ id, track, previous, ...rest }) => ({
          id,
          track,
          ...(again.has(id) ? { status: 'waiting' as const, at: Date.now() } : rest),
          ...(previous ? { previous } : {}),
        })),
      });
      void pump();
    },

    /** 已完成的重新取一次，平台有更高的音质时换掉原来的文件 */
    upgrade(ids: readonly string[]) {
      const wanted = new Set(ids);
      update({
        items: store.get(state).items.map((item) => {
          const { id, track, status, path, ...rest } = item;
          return wanted.has(id) && status === 'done' && path
            ? { id, track, status: 'waiting', at: Date.now(), previous: { path, ...rest } }
            : item;
        }),
      });
      void pump();
    },

    /** 更新已移动的文件的路径；键是记录的 `id` */
    relocate(paths: ReadonlyMap<string, string>) {
      update({
        items: store.get(state).items.map((item) => {
          const path = paths.get(item.id);
          return path && item.status === 'done' ? { ...item, path } : item;
        }),
      });
    },

    /** 移除全部已完成的记录；文件留着 */
    clearDone() {
      update({ items: store.get(state).items.filter((item) => item.status !== 'done') });
    },

    pause() {
      update({ paused: true });
      interrupt();
    },

    /** 继续全部，包括停下的队列与平台 */
    resume() {
      update({ paused: false, halted: null, stopped: {} });
      void pump();
    },

    /**
     * 从排队中的一首继续：解除全部暂停、队列与它所在平台的停下，把它排到下一个下
     * 别的平台仍停着，正在下的那首不打断
     */
    resumeFrom(id: string) {
      const { items, active, stopped } = store.get(state);
      const item = items.find((entry) => entry.id === id && entry.status === 'waiting');
      if (!item) return;
      const rest = items.filter((entry) => entry !== item);
      const first = rest.findIndex(
        (entry) => entry.status === 'waiting' && entry.id !== active?.id,
      );
      const at = first < 0 ? rest.length : first;
      const others = { ...stopped };
      delete others[item.track.ref.platform];
      update({
        items: [...rest.slice(0, at), item, ...rest.slice(at)],
        paused: false,
        halted: null,
        stopped: others,
      });
      void pump();
    },

    resumePlatform(platform: MusicPlatform) {
      const stopped = { ...store.get(state).stopped };
      delete stopped[platform];
      update({ stopped });
      void pump();
    },

    dispose() {
      offEnabled();
      current?.abort();
      gap?.abort();
      disposed = true;
    },
  };
}
