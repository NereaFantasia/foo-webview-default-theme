import { mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { MusicError } from '../../src/server/musicError.ts';
import type { SpatialMix } from '../../src/server/musicMix.ts';
import {
  readMusicAccountProfile,
  type MusicAccountLocale,
  type MusicAccountProfile,
} from '../../src/server/musicAccount.ts';
import type { MusicArtistAlbumsRequest } from '../../src/server/musicArtistAlbums.ts';
import type { MusicDiscoverRequest } from '../../src/server/musicDiscover.ts';
import type { MusicPersonalRequest } from '../../src/server/musicPersonal.ts';
import {
  readAccountFavoriteKeys,
  readAccountFavoriteList,
  readAccountPlaylistWritten,
  type AccountFavoriteWrite,
  type AccountPlaylistWrite,
  type AccountFavoriteListRequest,
} from '../../src/server/musicFavorites.ts';
import type { MusicPlayReport } from '../../src/server/musicPlayReport.ts';
import {
  isRecord,
  type MusicPlatform,
  type MusicQuality,
  type MusicRef,
} from '../../src/server/musicObjects.ts';
import {
  MUSIC_FAILURE_CODES,
  type MusicListRequest,
  type MusicStatusSource,
  type MusicSearchKind,
  type MusicSearchRequest,
  type MusicTracksRequest,
} from '../../src/server/musicProtocol.ts';
import {
  MUSIC_SOURCE_PROTOCOL,
  type MusicSource,
  type MusicSourceAction,
  type MusicSourceCapabilities,
  type MusicSourceContext,
  type MusicSourceStatus,
  type MusicVideoPurpose,
} from '../../src/server/musicSource.ts';

/** 包目录里的说明（名字、版本、协议版本）与入口，由构建写出 */
export const SOURCE_MANIFEST = 'source.json';
export const SOURCE_ENTRY = 'index.cjs';
/** 等一个包的 `start` 完成的上限，毫秒。后端等各包启动完才开始监听，页面拉起后端后最多等 15 秒 */
const START_LIMIT_MS = 5000;

export interface LoadedSource {
  readonly name: string;
  readonly source: MusicSource;
}

/** 后端交给每个包的回调 */
export interface SourceHooks {
  /** `name` 是调用 `invalidate` 的包 */
  readonly invalidate: (name: string) => void;
  /** `trusted` 是这个包信任的源 */
  readonly probe: (url: string, signal: AbortSignal, trusted: string | null) => Promise<number>;
}

function isSource(value: unknown): value is MusicSource {
  return (
    isRecord(value) &&
    ['platforms', 'search', 'resolve', 'dispose'].every((key) => typeof value[key] === 'function')
  );
}

/** 超过 `START_LIMIT_MS` 时抛错，之后才交出的来源对象随即释放 */
async function startWithin(starting: Promise<unknown>, name: string): Promise<unknown> {
  let expired = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      expired = true;
      reject(new Error(`来源包 ${name} 启动超时`));
    }, START_LIMIT_MS);
  });
  starting
    .then((source) => (expired && isSource(source) ? source.dispose() : undefined))
    .catch(() => {});
  try {
    return await Promise.race([starting, limit]);
  } finally {
    clearTimeout(timer);
  }
}

/** 协议版本不符、入口缺失、`start` 失败或超时的时候抛错，这个包不加载 */
export async function loadSourcePackage(
  directory: string,
  states: string,
  hooks: SourceHooks,
): Promise<LoadedSource> {
  const manifest: unknown = JSON.parse(await readFile(join(directory, SOURCE_MANIFEST), 'utf8'));
  if (
    !isRecord(manifest) ||
    typeof manifest.name !== 'string' ||
    !/^[a-z]{2,16}$/.test(manifest.name)
  )
    throw new Error('来源包说明无效');
  const name = manifest.name;
  if (manifest.protocol !== MUSIC_SOURCE_PROTOCOL) throw new Error(`来源包 ${name} 的协议版本不符`);
  const entry = join(directory, SOURCE_ENTRY);
  const module: unknown = createRequire(entry)(entry);
  if (!isRecord(module) || typeof module.start !== 'function')
    throw new Error(`来源包 ${name} 没有导出 start`);
  const stateDirectory = join(states, name);
  await mkdir(stateDirectory, { recursive: true });
  let started: MusicSource | null = null;
  const context: MusicSourceContext = {
    stateDirectory,
    audioMix: true,
    node: process.execPath,
    log: (message) => console.log(`[${name}] ${message}`),
    invalidate: () => hooks.invalidate(name),
    probe: (url, signal) => hooks.probe(url, signal, started?.trustedOrigin?.() ?? null),
  };
  const source = await startWithin(Promise.resolve(module.start(context)), name);
  if (!isSource(source)) throw new Error(`来源包 ${name} 交出的来源对象无效`);
  started = source;
  return { name, source };
}

/** 逐个加载后按 `ordered` 排序；加载不了的包记一条日志后跳过，不影响其他来源 */
export async function loadSourcePackages(
  directories: readonly string[],
  states: string,
  hooks: SourceHooks,
): Promise<LoadedSource[]> {
  const loaded: LoadedSource[] = [];
  for (const directory of directories) {
    try {
      loaded.push(await loadSourcePackage(directory, states, hooks));
    } catch (error) {
      console.error(
        `来源包 ${directory} 没有加载：${error instanceof Error ? error.message : error}`,
      );
    }
  }
  return ordered(loaded);
}

/** 就地排序：声明 `fallback` 的排到最后，其余保持加载的先后 */
export function ordered(loaded: LoadedSource[]): LoadedSource[] {
  return loaded.sort(
    (a, b) => Number(a.source.fallback ?? false) - Number(b.source.fallback ?? false),
  );
}

/**
 * 包各自打包，抛出的 `MusicError` 是另一份类的实例，所以按 `code` 换成本进程的；
 * 认不出的异常按上游不可用处理
 */
/** 包交出的资料不合协议时按上游数据无法识别处理，页面不必收一份读不出的答复 */
function checkedProfile(value: unknown): MusicAccountProfile {
  const profile = readMusicAccountProfile(value);
  if (!profile) throw new MusicError('invalid-upstream');
  return profile;
}

function rethrowMusicError(error: unknown): never {
  if (error instanceof MusicError) throw error;
  const code = isRecord(error)
    ? MUSIC_FAILURE_CODES.find((item) => item === error.code)
    : undefined;
  throw new MusicError(code ?? 'upstream-unavailable');
}

export async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    rethrowMusicError(error);
  }
}

/**
 * 提供这个平台的包，请求按它的能力声明转交，声明里没有的答不支持；没有包提供时为 null，由调用方走内置来源。
 * 几个包声明同一平台时取先加载的；`platforms()` 出错的包当作这一刻不提供任何平台
 */
export function sourceFor(loaded: readonly LoadedSource[], platform: MusicPlatform) {
  let found: { source: MusicSource; capabilities: MusicSourceCapabilities } | null = null;
  for (const { source } of loaded) {
    try {
      const entry = source.platforms().find((item) => item.platform === platform);
      if (entry) found = { source, capabilities: entry.capabilities };
    } catch {
      continue;
    }
    if (found) break;
  }
  if (!found) return null;
  const { source, capabilities } = found;
  const unsupported = () => new MusicError('unsupported');
  return {
    capabilities,
    /** 没有别的包提供这个平台时才轮到的包，如音源脚本 */
    fallback: source.fallback === true,
    search<K extends MusicSearchKind>(
      input: MusicSearchRequest & { readonly kind: K },
      signal: AbortSignal,
    ) {
      return guarded(async () => {
        if (!capabilities.search.includes(input.kind)) throw unsupported();
        return source.search(input, signal);
      });
    },
    tracks(input: MusicTracksRequest, signal: AbortSignal) {
      return guarded(async () => {
        if (!source.tracks) throw unsupported();
        return [...(await source.tracks(input, signal))];
      });
    },
    list(input: MusicListRequest, signal: AbortSignal) {
      return guarded(async () => {
        if (!capabilities.lists.includes(input.kind) || !source.list) throw unsupported();
        return source.list(input, signal);
      });
    },
    artistAlbums(input: MusicArtistAlbumsRequest, signal: AbortSignal) {
      return guarded(async () => {
        if (!capabilities.artistAlbums || !source.artistAlbums) throw unsupported();
        return source.artistAlbums(input, signal);
      });
    },
    discover(input: MusicDiscoverRequest, signal: AbortSignal) {
      return guarded(async () => {
        const area = 'area' in input ? input.area : null;
        if (
          !capabilities.discover.includes(input.kind) ||
          (area && !capabilities.discoverAreas.includes(area)) ||
          !source.discover
        )
          throw unsupported();
        return source.discover(platform, input, signal);
      });
    },
    categories(signal: AbortSignal) {
      return guarded(async () => {
        if (!capabilities.categories || !source.categories) throw unsupported();
        return source.categories(platform, signal);
      });
    },
    category(ref: MusicRef, signal: AbortSignal) {
      return guarded(async () => {
        if (!capabilities.categories || !source.category) throw unsupported();
        return source.category(ref, signal);
      });
    },
    personal(input: MusicPersonalRequest, signal: AbortSignal) {
      return guarded(async () => {
        if (!capabilities.personal?.includes(input.kind) || !source.personal) throw unsupported();
        return source.personal(platform, input, signal);
      });
    },
    resolve(
      ref: MusicRef,
      quality: MusicQuality,
      signal: AbortSignal,
      exclude?: readonly string[],
      official?: boolean,
    ) {
      return guarded(() => source.resolve(ref, quality, signal, exclude, official));
    },
    /** 包直接交出音频文件：音频路由不取地址，改调 `open` */
    opens: typeof source.open === 'function',
    open(
      ref: MusicRef,
      quality: MusicQuality,
      signal: AbortSignal,
      mode?: SpatialMix | 'download',
    ) {
      return guarded(async () => {
        if (!source.open) throw unsupported();
        // 旧地址可能在来源包回退到旧版本后再次打开，仍允许按原音质播放
        const file =
          mode === 'download'
            ? await source.open(ref, quality, signal, undefined, mode)
            : mode && capabilities.mixes?.includes(mode)
              ? await source.open(ref, quality, signal, mode)
              : await source.open(ref, quality, signal);
        return {
          ...file,
          async *read(start: number, end: number, readSignal: AbortSignal) {
            try {
              yield* file.read(start, end, readSignal);
            } catch (error) {
              rethrowMusicError(error);
            }
          },
        };
      });
    },
    /** 包能交出画面，不论曲目本身是视频还是只有 MV */
    opensVideo: typeof source.openVideo === 'function',
    openVideo(ref: MusicRef, signal: AbortSignal, tier?: number, purpose?: MusicVideoPurpose) {
      return guarded(async () => {
        if (!source.openVideo) throw unsupported();
        return source.openVideo(ref, signal, tier, purpose);
      });
    },
    videoDetails(ref: MusicRef, signal: AbortSignal) {
      return guarded(async () => {
        if (!source.videoDetails) throw unsupported();
        return source.videoDetails(ref, signal);
      });
    },
    videoShots(ref: MusicRef, signal: AbortSignal) {
      return guarded(async () => {
        if (!source.videoShots) throw unsupported();
        return source.videoShots(ref, signal);
      });
    },
    videoFormat(ref: MusicRef, signal: AbortSignal, tier?: number) {
      return guarded(async () => {
        if (!source.videoFormat) throw unsupported();
        return source.videoFormat(ref, signal, tier);
      });
    },
    videoTiers(ref: MusicRef, signal: AbortSignal) {
      return guarded(async () => (source.videoTiers ? source.videoTiers(ref, signal) : []));
    },
    videoInfo(ref: MusicRef, signal: AbortSignal) {
      return guarded(async () => {
        if (!source.videoInfo) throw unsupported();
        return source.videoInfo(ref, signal);
      });
    },
    facts(ref: MusicRef, signal: AbortSignal) {
      return guarded(async () => {
        if (!source.facts) throw unsupported();
        return source.facts(ref, signal);
      });
    },
    about(ref: MusicRef, signal: AbortSignal) {
      return guarded(async () => {
        if (!source.about) throw unsupported();
        return source.about(ref, signal);
      });
    },
    trustedOrigin(): string | null {
      try {
        return source.trustedOrigin?.() ?? null;
      } catch {
        return null;
      }
    },
    played(sourceName: string, playable: boolean): void {
      try {
        source.played?.(platform, sourceName, playable);
      } catch {
        // 回报只影响包自己挑音源的次序
      }
    },
    loginStart(signal: AbortSignal) {
      return guarded(async () => {
        if (!capabilities.login || !source.login) throw unsupported();
        return source.login.start(platform, signal);
      });
    },
    loginCheck(key: string, signal: AbortSignal) {
      return guarded(async () => {
        if (!capabilities.login || !source.login) throw unsupported();
        return source.login.check(platform, key, signal);
      });
    },
    logout(signal: AbortSignal) {
      return guarded(async () => {
        if (!capabilities.login || !source.login) throw unsupported();
        return source.login.logout(platform, signal);
      });
    },
    accountProfile(locale: MusicAccountLocale, signal: AbortSignal) {
      return guarded(async () => {
        if (!source.account) throw unsupported();
        return checkedProfile(await source.account.profile(platform, locale, signal));
      });
    },
    checkIn(task: string, locale: MusicAccountLocale, signal: AbortSignal) {
      return guarded(async () => {
        if (!source.account) throw unsupported();
        return checkedProfile(await source.account.checkIn(platform, task, locale, signal));
      });
    },
    accountFavorites(input: AccountFavoriteListRequest, signal: AbortSignal) {
      return guarded(async () => {
        const kinds = input.library ? capabilities.library : capabilities.favorites;
        if (!kinds?.includes(input.kind) || !source.account?.favorites) throw unsupported();
        const list = readAccountFavoriteList(
          await source.account.favorites(platform, input, signal),
          input.kind,
        );
        if (!list) throw new MusicError('invalid-upstream');
        return list;
      });
    },
    accountFavoriteKeys(signal: AbortSignal) {
      return guarded(async () => {
        if (!capabilities.favoriteWrites?.length || !source.account?.favoriteKeys)
          throw unsupported();
        const keys = readAccountFavoriteKeys(await source.account.favoriteKeys(platform, signal));
        if (!keys) throw new MusicError('invalid-upstream');
        return keys;
      });
    },
    setAccountFavorite(input: AccountFavoriteWrite, signal: AbortSignal) {
      return guarded(async () => {
        if (!capabilities.favoriteWrites?.includes(input.kind) || !source.account?.setFavorite)
          throw unsupported();
        await source.account.setFavorite(platform, input, signal);
      });
    },
    writePlaylist(input: AccountPlaylistWrite, signal: AbortSignal) {
      return guarded(async () => {
        const limit = capabilities.playlists?.nameLimit;
        if (limit === undefined || !source.account?.writePlaylist) throw unsupported();
        if (input.op === 'create' && [...input.name].length > limit)
          throw new MusicError('invalid-request');
        const written = readAccountPlaylistWritten(
          await source.account.writePlaylist(platform, input, signal),
        );
        if (!written || (input.op === 'create') !== (written.created !== undefined))
          throw new MusicError('invalid-upstream');
        return written;
      });
    },
    reportPlay(report: MusicPlayReport, signal: AbortSignal) {
      return guarded(async () => {
        if (!capabilities.playReports || !source.account?.reportPlay) throw unsupported();
        await source.account.reportPlay(report, signal);
      });
    },
  };
}

/** 包现在提供的平台，标上包名；同一平台只记先加载的包 */
export function packageSources(loaded: readonly LoadedSource[]): MusicStatusSource[] {
  const sources: MusicStatusSource[] = [];
  for (const { name, source } of loaded) {
    try {
      for (const item of source.platforms())
        if (!sources.some((known) => known.platform === item.platform))
          sources.push({ ...item, module: name });
    } catch {
      // 同 sourceFor：这一刻不提供任何平台
    }
  }
  return sources;
}

/** 合进状态顶层的字段；几个包给出同一字段时取先加载的 */
export function packageStatus(loaded: readonly LoadedSource[]): MusicSourceStatus {
  const merged: MusicSourceStatus = {};
  for (const { source } of [...loaded].reverse()) {
    try {
      Object.assign(merged, source.status?.());
    } catch {
      // 同 sourceFor：这一刻不提供
    }
  }
  return merged;
}

/** 找出声明了这条管理路由的操作；没有包声明时为 null */
export function sourceAction(
  loaded: readonly LoadedSource[],
  name: string,
): MusicSourceAction | null {
  for (const { source } of loaded)
    if (source.actions && Object.hasOwn(source.actions, name)) return source.actions[name] ?? null;
  return null;
}
