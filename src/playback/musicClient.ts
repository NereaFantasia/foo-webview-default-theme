import { countMusicFailure } from '../diagnostics/musicStats.ts';
import { serviceKey } from '../kit/serviceKey.ts';
import type { LocalMusicFile } from '../server/localFiles.ts';
import { readAudioMixReport, type AudioMixReport } from '../server/musicMix.ts';
import { readStoreUsage, type StoreUsage } from '../server/storeUsage.ts';
import {
  type NOT_BETTER,
  readMusicDownload,
  readMusicDownloadProgress,
  type MusicDownload,
  type MusicDownloadProgress,
} from '../server/musicDownload.ts';
import {
  BackendRequestError,
  type BackendConnection,
  type BackendRequestOptions,
} from '../server/backendConnection.ts';
import {
  readMusicCategories,
  readMusicCategoryPage,
  type MusicCategory,
  type MusicCategoryPage,
} from '../server/musicCategory.ts';
import {
  readMusicAccountProfile,
  type MusicAccountLocale,
  type MusicAccountProfile,
} from '../server/musicAccount.ts';
import {
  readAccountFavoriteKeys,
  readAccountFavoriteList,
  readAccountFavoriteSnapshot,
  readFavoriteKeys,
  readFavoriteList,
  readFavoriteRemoved,
  readFavoriteStamps,
  type AccountFavoriteKeys,
  type AccountFavoriteList,
  type AccountFavoriteSnapshot,
  type AccountFavoriteWrite,
  type FavoriteKeys,
  type FavoriteKind,
  type FavoriteList,
  type AccountFavoriteListRequest,
  type FavoriteListRequest,
  type FavoriteRemoveRequest,
  type FavoriteStamp,
  type FavoriteWriteRequest,
} from '../server/musicFavorites.ts';
import {
  readMusicArtistAlbums,
  type MusicArtistAlbumsRequest,
} from '../server/musicArtistAlbums.ts';
import {
  readMusicDiscover,
  type MusicDiscoverRequest,
  type MusicDiscoverResults,
} from '../server/musicDiscover.ts';
import {
  readMusicPersonal,
  type MusicPersonalKind,
  type MusicPersonalRequest,
  type MusicPersonalResults,
} from '../server/musicPersonal.ts';
import type { MusicPlayReport } from '../server/musicPlayReport.ts';
import {
  readMusicLxHealth,
  readMusicLxSources,
  type MusicLxHealth,
  type MusicLxSource,
} from '../server/musicLxSources.ts';
import {
  readMusicListResult,
  readMusicLoginCode,
  readMusicLxAuth,
  readMusicLoginState,
  readMusicReply,
  readMusicResource,
  readMusicSearchResult,
  readMusicStatus,
  statusSource,
  readMusicStreamFailures,
  readMusicTracks,
  type MusicDownloadRequest,
  type MusicFailureCode,
  type MusicListKind,
  type MusicListRequest,
  type MusicListResult,
  type MusicLoginCode,
  type MusicLoginState,
  type MusicLxAuth,
  type MusicLxConfigRequest,
  type MusicResolveRequest,
  type MusicResource,
  type MusicSearchKind,
  type MusicSearchRequest,
  type MusicSearchResult,
  type MusicStatus,
  type MusicStreamFailures,
  type MusicTracksRequest,
} from '../server/musicProtocol.ts';
import {
  readMusicAbout,
  readMusicFacts,
  type MusicAbout,
  type MusicFacts,
} from '../server/musicFacts.ts';
import {
  isRecord,
  type MusicPlatform,
  type MusicTrack,
  type MusicRef,
} from '../server/musicObjects.ts';
import {
  readMusicVideo,
  readMusicVideoStream,
  readVideoFormatReply,
  readVideoInfoReply,
  readVideoShotsReply,
  type MusicVideo,
  type MusicVideoFormat,
  type MusicVideoInfo,
  type MusicVideoShots,
} from '../server/musicVideo.ts';
import {
  readMusicComponents,
  readNcmComponentState,
  type ModuleRoots,
  type MusicComponentEntry,
  type NcmComponentState,
} from '../server/ncmComponent.ts';
import {
  readMusicUninstallResult,
  type MusicUninstallRequest,
  type MusicUninstallResult,
} from '../server/musicUninstall.ts';

export type MusicClientFailureCode = MusicFailureCode | 'backend-unavailable' | 'invalid-response';

/** 封装客户端错误码供界面呈现友好提示，避免直接暴露网络异常与服务端原始报错 */
export class MusicClientError extends Error {
  constructor(readonly code: MusicClientFailureCode) {
    super('音乐请求失败');
  }
}

export interface MusicClient {
  status(options?: BackendRequestOptions): Promise<MusicStatus>;
  /** 各来源包的安装状态 */
  components(options?: BackendRequestOptions): Promise<MusicComponentEntry[]>;
  /** 在线音乐缓存的占用：曲目缓存加账号收藏的存档，条数只算曲目 */
  cacheUsage(options?: BackendRequestOptions): Promise<StoreUsage>;
  /** 清空曲目缓存与账号收藏的存档 */
  clearCache(options?: BackendRequestOptions): Promise<void>;
  /** 在后台开始安装这个包并答它此刻的状态；之后的进度经 `components` 查询 */
  install(name: string, options?: BackendRequestOptions): Promise<NcmComponentState>;
  /** 交出验过签的根清单原文，后端改用其中的模块目录；后端自己再验一次签 */
  /** 把更新器取到的清单交给后端，更新可以下载的模块 */
  moduleCatalog(roots: ModuleRoots, options?: BackendRequestOptions): Promise<void>;
  search<K extends MusicSearchKind>(
    input: MusicSearchRequest & { readonly kind: K },
    options?: BackendRequestOptions,
  ): Promise<MusicSearchResult<K>>;
  resolve(input: MusicResolveRequest, options?: BackendRequestOptions): Promise<MusicResource>;
  /**
   * 把一首下载成临时文件，只取平台自己给的完整版本；本机写不进临时目录时答 null，
   * 音质不高于 `above` 时答 `NOT_BETTER`
   */
  download(
    input: MusicDownloadRequest,
    options?: BackendRequestOptions,
  ): Promise<MusicDownload | typeof NOT_BETTER | null>;
  /** 正在进行的 `download` 已收到的字节数；没有在下载这一首时答 null */
  downloadProgress(
    ref: MusicRef,
    options?: BackendRequestOptions,
  ): Promise<MusicDownloadProgress | null>;
  /** 登记已下载到本地的文件，替换上一份清单；在线播放同一首时后端据此改读文件 */
  localFiles(files: readonly LocalMusicFile[], options?: BackendRequestOptions): Promise<void>;
  tracks(input: MusicTracksRequest, options?: BackendRequestOptions): Promise<MusicTrack[]>;
  /** 同轨画面：视频路由、分节、字幕与画质的各档；平台没声明曲目是视频时报不支持。`tier` 是选的档 */
  video(
    ref: MusicRef,
    options?: BackendRequestOptions & { readonly tier?: number },
  ): Promise<MusicVideo>;
  /** 只要 `video` 里的视频路由，不等分节、字幕与画面参数；不支持时与 `video` 一样报错 */
  videoStream(
    ref: MusicRef,
    options?: BackendRequestOptions & { readonly tier?: number },
  ): Promise<string>;
  /**
   * 进度条缩略图；这首没有缩略图或平台不支持时答 null。按曲目留最近 `SHOTS_KEPT` 首，
   * 同时要同一首的共用一次请求；不支持也留下，别的失败不留，下次重新要
   */
  videoShots(ref: MusicRef): Promise<MusicVideoShots | null>;
  /**
   * 视频路由交出的那一路画面的参数；平台不报时答 null。挑哪一路随账号变，不在页面留，
   * 后端的来源包留一阵
   */
  videoFormat(ref: MusicRef, options?: BackendRequestOptions): Promise<MusicVideoFormat | null>;
  /** 视频页信息区的内容；平台不支持时答 null */
  videoInfo(ref: MusicRef, options?: BackendRequestOptions): Promise<MusicVideoInfo | null>;
  /** 曲目的热度与制作名单；平台不支持时答 null */
  facts(ref: MusicRef, options?: BackendRequestOptions): Promise<MusicFacts | null>;
  /** 平台对曲目的介绍、相似歌曲与相关歌单；平台不支持时答 null */
  about(ref: MusicRef, options?: BackendRequestOptions): Promise<MusicAbout | null>;
  /** 获取指定集合（专辑/歌单完整曲目或艺人热门曲目）及列表元数据 */
  list<K extends MusicListKind>(
    input: MusicListRequest & { readonly kind: K },
    options?: BackendRequestOptions,
  ): Promise<MusicListResult<K>>;
  /** 本地服务存着的这张列表的各页，从第一页起；没有存档时答 null */
  savedList<K extends MusicListKind>(
    input: Omit<MusicListRequest, 'cursor'> & { readonly kind: K },
    options?: BackendRequestOptions,
  ): Promise<readonly MusicListResult<K>[] | null>;
  /** 艺人的专辑，新到旧，一页最多 `MUSIC_ARTIST_ALBUMS_LIMIT` 张 */
  artistAlbums(
    input: MusicArtistAlbumsRequest,
    options?: BackendRequestOptions,
  ): Promise<MusicSearchResult<'album'>>;
  /** 一个平台的公共推荐：横幅、榜单、推荐歌单、按地区的新歌与新碟；不给平台时取网易云，后端按类缓存 */
  discover<K extends MusicDiscoverRequest['kind']>(
    input: MusicDiscoverRequest & { readonly kind: K; readonly platform?: MusicPlatform },
    options?: BackendRequestOptions,
  ): Promise<MusicDiscoverResults[K]>;
  /** 平台搜索页列出的类别 */
  categories(platform: MusicPlatform, options?: BackendRequestOptions): Promise<MusicCategory[]>;
  category(ref: MusicRef, options?: BackendRequestOptions): Promise<MusicCategoryPage>;
  /** 登录账号的个人推荐；没登录时以 `authentication` 失败，后端不缓存，包自己决定缓存多久 */
  personal<K extends MusicPersonalKind>(
    input: MusicPersonalRequest & { readonly platform: MusicPlatform; readonly kind: K },
    options?: BackendRequestOptions,
  ): Promise<MusicPersonalResults[K]>;
  /** 本地收藏各类的身份与收藏时间（不带快照）；页面启动时读一次，心形的状态靠它 */
  favoriteKeys(options?: BackendRequestOptions): Promise<FavoriteKeys>;
  /** 一类收藏的一页条目，收藏时间新到旧 */
  favoriteList<K extends FavoriteKind>(
    input: FavoriteListRequest & { readonly kind: K },
    options?: BackendRequestOptions,
  ): Promise<FavoriteList<K>>;
  /** 平台账号里一类收藏的一页；带 `library` 时是云端媒体库的一页 */
  accountFavorites<K extends FavoriteKind>(
    input: AccountFavoriteListRequest & { readonly platform: MusicPlatform; readonly kind: K },
    options?: BackendRequestOptions,
  ): Promise<AccountFavoriteList<K>>;
  /** 后端存下的这一类账号收藏，`library` 为真时是云端媒体库；没有存档、存档属于别的账号或没登录时为 null */
  savedAccountFavorites<K extends FavoriteKind>(
    platform: MusicPlatform,
    kind: K,
    library: boolean,
    options?: BackendRequestOptions,
  ): Promise<AccountFavoriteSnapshot<K> | null>;
  /** 平台账号里各类收藏了的对象 ID */
  accountFavoriteKeys(
    platform: MusicPlatform,
    options?: BackendRequestOptions,
  ): Promise<AccountFavoriteKeys>;
  /** 在平台账号里收藏或取消一项 */
  setAccountFavorite(
    platform: MusicPlatform,
    input: AccountFavoriteWrite,
    options?: BackendRequestOptions,
  ): Promise<void>;
  /** 把一次结束了的播放计入曲目所属平台的账号 */
  reportPlay(report: MusicPlayReport, options?: BackendRequestOptions): Promise<void>;
  /** 加入收藏：已有的只换快照、不动收藏时间。答复按请求里的顺序给各项的收藏时间 */
  addFavorites<K extends FavoriteKind>(
    input: FavoriteWriteRequest<K>,
    options?: BackendRequestOptions,
  ): Promise<readonly FavoriteStamp[]>;
  /** 刷新收藏的快照：只换库里本来就有的，答复只列这些 */
  refreshFavorites<K extends FavoriteKind>(
    input: FavoriteWriteRequest<K>,
    options?: BackendRequestOptions,
  ): Promise<readonly FavoriteStamp[]>;
  /** 取消收藏，答复是实际取消了几项 */
  removeFavorites(input: FavoriteRemoveRequest, options?: BackendRequestOptions): Promise<number>;
  /** 查询序号大于 `after` 的音频流路由失败记录；`after` 传入上一轮响应中的 `latest` 标识 */
  failures(after: number, options?: BackendRequestOptions): Promise<MusicStreamFailures>;
  /** 查询该地址已打开的音轨，不触发媒体请求 */
  audioMix(path: string, options?: BackendRequestOptions): Promise<AudioMixReport>;
  /** 扫码登录：取这个平台的登录二维码，随后按 `key` 轮询扫码状态，直到登录成功或二维码过期 */
  loginStart(platform: MusicPlatform, options?: BackendRequestOptions): Promise<MusicLoginCode>;
  loginCheck(
    platform: MusicPlatform,
    key: string,
    options?: BackendRequestOptions,
  ): Promise<MusicLoginState>;
  logout(platform: MusicPlatform, options?: BackendRequestOptions): Promise<MusicStatus>;
  /** 登录账号的资料，文字按 `locale` 写 */
  accountProfile(
    platform: MusicPlatform,
    locale: MusicAccountLocale,
    options?: BackendRequestOptions,
  ): Promise<MusicAccountProfile>;
  /** 做一项签到类任务，答新的资料 */
  checkIn(
    platform: MusicPlatform,
    task: string,
    locale: MusicAccountLocale,
    options?: BackendRequestOptions,
  ): Promise<MusicAccountProfile>;
  setUnblock(enabled: boolean, options?: BackendRequestOptions): Promise<MusicStatus>;
  /** Apple Music 模块的操作，经 `appleMusic.ts` 使用。没有装模块时失败 */
  apple<T>(
    operation: string,
    input: object,
    read: (data: unknown) => T | null,
    options?: BackendRequestOptions,
  ): Promise<T>;
  configureLx(input: MusicLxConfigRequest, options?: BackendRequestOptions): Promise<MusicStatus>;
  /** 校验并测试已保存的 lxserver 远端连接 */
  testLx(options?: BackendRequestOptions): Promise<MusicLxAuth>;
  /** 卸载一个来源包；前端要先清掉队列里它所提供平台的曲目，见 `playback/musicUninstall.ts` */
  uninstall(
    input: MusicUninstallRequest,
    options?: BackendRequestOptions,
  ): Promise<MusicUninstallResult>;
  /** 获取托管 lxserver 当前配置的音源列表；增删改序后均返回更新后的完整列表 */
  lxSources(options?: BackendRequestOptions): Promise<MusicLxSource[]>;
  /** 添加 lxserver 音源脚本：支持本地传入文件名与脚本内容，或传入远端 URL 由后端获取 */
  addLxSource(
    input: { readonly name: string; readonly script: string } | { readonly url: string },
    options?: BackendRequestOptions,
  ): Promise<MusicLxSource[]>;
  toggleLxSource(
    id: string,
    enabled: boolean,
    options?: BackendRequestOptions,
  ): Promise<MusicLxSource[]>;
  removeLxSource(id: string, options?: BackendRequestOptions): Promise<MusicLxSource[]>;
  orderLxSources(ids: readonly string[], options?: BackendRequestOptions): Promise<MusicLxSource[]>;
  /**
   * 检测一个音源在一个平台上能不能用，要真去取地址并打开，一次可能要十几秒；
   * 只答这一项的结果，列表里的 `health` 在下次读列表时带上
   */
  checkLxSource(
    id: string,
    platform: MusicPlatform,
    options?: BackendRequestOptions,
  ): Promise<MusicLxHealth>;
  dispose(): void;
}

function sameRef(left: MusicRef, right: MusicRef): boolean {
  return left.platform === right.platform && left.id === right.id;
}

/**
 * 客户端请求彼此独立；输入变更时由调用方主动中断先前请求信号，客户端在结果返回前再次核验取消态
 * 释放时仅终止在途音乐请求，后端长连接生命周期仍由创建方统一托管
 */
/** 记住的缩略图曲目数 */
const SHOTS_KEPT = 100;

/** 缩略图动作的答复：`shots` 为 null 是这首没有缩略图 */
/** 一页列表，列表本身与各曲目都要属于 `ref` 那张 */
function readListPage<K extends MusicListKind>(
  data: unknown,
  kind: K,
  ref: MusicRef,
): MusicListResult<K> | null {
  const result = readMusicListResult(data, kind);
  return result &&
    sameRef(result.owner.ref, ref) &&
    result.items.every((track) => track.ref.platform === ref.platform)
    ? result
    : null;
}

/** 请求针对的平台：参数里的 `platform`，或曲目引用 `ref` 里的；不针对平台时为 null */
function platformOf(input: unknown): string | null {
  if (!isRecord(input)) return null;
  if (typeof input.platform === 'string') return input.platform;
  return isRecord(input.ref) && typeof input.ref.platform === 'string' ? input.ref.platform : null;
}

/** 下载一首的时限，毫秒。后端 15 秒收不到数据就会失败，这里只防止一直占着 */
const DOWNLOAD_TIMEOUT_MS = 2 * 60 * 60_000;

/** 只针对一首曲目的请求体；`ref` 可能是带着别的字段的对象，只取身份 */
const only = (ref: MusicRef) => ({ ref: { platform: ref.platform, id: ref.id } });

/** 平台不支持这项操作时答 null，别的失败照旧抛出 */
const orNull = <T>(reply: Promise<T>): Promise<T | null> =>
  reply.catch((error: unknown) => {
    if (error instanceof MusicClientError && error.code === 'unsupported') return null;
    throw error;
  });

/** 只表示成功的答复：空对象 */
const readEmpty = (data: unknown) =>
  isRecord(data) && Object.keys(data).length === 0 ? data : null;

export function startMusicClient(connection: Pick<BackendConnection, 'request'>): MusicClient {
  const lifetime = new AbortController();
  const shots = new Map<string, Promise<MusicVideoShots | null>>();
  async function attempt<T>(
    path: string,
    input: unknown,
    read: (data: unknown) => T | null,
    options: BackendRequestOptions = {},
  ): Promise<T> {
    const timeoutMs = options.timeoutMs ?? 35000;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 0 || timeoutMs > 2147483647)
      throw new MusicClientError('invalid-request');
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = AbortSignal.any([
      lifetime.signal,
      timeout,
      ...(options.signal ? [options.signal] : []),
    ]);
    try {
      signal.throwIfAborted();
      let value: unknown;
      try {
        value = await connection.request(path, input, { signal, timeoutMs });
      } catch (error) {
        if (!(error instanceof BackendRequestError)) throw error;
        signal.throwIfAborted();
        if (error.body === null || error.status === 403)
          throw new MusicClientError('backend-unavailable');
        const failure = readMusicReply(error.body, read);
        if (!failure || failure.success) throw new MusicClientError('invalid-response');
        throw new MusicClientError(failure.error.code);
      }
      signal.throwIfAborted();
      const reply = readMusicReply(value, read);
      if (!reply) throw new MusicClientError('invalid-response');
      if (!reply.success) throw new MusicClientError(reply.error.code);
      return reply.data;
    } catch (error) {
      if (lifetime.signal.aborted || options.signal?.aborted)
        throw new MusicClientError('cancelled');
      if (timeout.aborted || (error instanceof Error && error.name === 'TimeoutError'))
        throw new MusicClientError('timeout');
      if (error instanceof MusicClientError) throw error;
      throw new MusicClientError(
        error instanceof SyntaxError ? 'invalid-response' : 'backend-unavailable',
      );
    }
  }

  /** 失败的请求按路由、平台与错误码计数，供问题报告；页面自己撤销的不计 */
  async function request<T>(
    path: string,
    input: unknown,
    read: (data: unknown) => T | null,
    options: BackendRequestOptions = {},
  ): Promise<T> {
    try {
      return await attempt(path, input, read, options);
    } catch (error) {
      if (error instanceof MusicClientError && error.code !== 'cancelled')
        countMusicFailure(path.replace(/^\/music\//, ''), platformOf(input), error.code);
      throw error;
    }
  }
  return {
    status: (options) => request('/music/status', {}, readMusicStatus, options),
    apple: (operation, input, read, options) =>
      request(`/music/apple-${operation}`, input, read, options),
    components: (options) => request('/music/components', {}, readMusicComponents, options),
    cacheUsage: (options) => request('/music/cache-stats', {}, readStoreUsage, options),
    async clearCache(options) {
      await request('/music/cache-clear', {}, readEmpty, options);
    },
    install: (name, options) => request('/music/install', { name }, readNcmComponentState, options),
    async moduleCatalog(roots, options) {
      await request('/music/module-catalog', { ...roots }, readEmpty, options);
    },
    search(input, options) {
      const expected = {
        platform: input.platform,
        kind: input.kind,
        query: input.query,
        cursor: input.cursor,
      };
      return request(
        '/music/search',
        expected,
        (data) => {
          const result = readMusicSearchResult(data, input.kind);
          return !result || result.items.some((item) => item.ref.platform !== expected.platform)
            ? null
            : result;
        },
        options,
      );
    },
    resolve(input, options) {
      const expected = { ref: { ...input.ref }, quality: input.quality };
      return request(
        '/music/resolve',
        expected,
        (data) => {
          const resource = readMusicResource(data);
          return resource &&
            sameRef(resource.ref, expected.ref) &&
            resource.requestedQuality === expected.quality
            ? resource
            : null;
        },
        options,
      );
    },
    async download({ ref, ...rest }, options) {
      const input = { ...only(ref), ...rest };
      const limit = { timeoutMs: DOWNLOAD_TIMEOUT_MS, ...options };
      return (await request('/music/download', input, readMusicDownload, limit)).file;
    },
    async downloadProgress(ref, options) {
      const path = '/music/download-progress';
      return (await request(path, only(ref), readMusicDownloadProgress, options)).progress;
    },
    async localFiles(files, options) {
      await request('/music/local-files', { files }, readEmpty, options);
    },
    tracks(input, options) {
      const expected = { platform: input.platform, ids: [...input.ids] };
      return request(
        '/music/tracks',
        expected,
        (data) => {
          const items = readMusicTracks(data);
          // 每条都要是请求过的 ID，且只出现一次
          const pending = new Set(expected.ids);
          return items?.every(
            (track) => track.ref.platform === expected.platform && pending.delete(track.ref.id),
          )
            ? items
            : null;
        },
        options,
      );
    },
    list(input, options) {
      const expected = { kind: input.kind, ref: { ...input.ref }, cursor: input.cursor };
      return request(
        '/music/list',
        expected,
        (data) => readListPage(data, input.kind, expected.ref),
        options,
      );
    },
    async savedList(input, options) {
      const expected = { kind: input.kind, ref: { ...input.ref } };
      const { saved } = await request(
        '/music/list-saved',
        expected,
        (data) => {
          if (data === null) return { saved: null };
          if (!Array.isArray(data) || data.length === 0) return null;
          const pages = data.map((page) => readListPage(page, input.kind, expected.ref));
          return pages.every((page) => page !== null) ? { saved: pages } : null;
        },
        options,
      );
      return saved;
    },
    artistAlbums(input, options) {
      const expected = { ref: { ...input.ref }, cursor: input.cursor };
      return request(
        '/music/artist-albums',
        expected,
        (data) => {
          const result = readMusicArtistAlbums(data);
          return result?.items.every((album) => album.ref.platform === expected.ref.platform)
            ? result
            : null;
        },
        options,
      );
    },
    discover(input, options) {
      const expected = {
        ...(input.platform ? { platform: input.platform } : {}),
        kind: input.kind,
        ...('area' in input ? { area: input.area } : {}),
      };
      return request(
        '/music/discover',
        expected,
        (data) => readMusicDiscover(data, input.kind),
        options,
      );
    },
    categories: (platform, options) =>
      request('/music/categories', { platform }, readMusicCategories, options),
    category: (ref, options) =>
      request('/music/category', only(ref), readMusicCategoryPage, options),
    personal(input, options) {
      return request(
        '/music/personal',
        {
          platform: input.platform,
          kind: input.kind,
          ...(input.seed === undefined ? {} : { seed: input.seed }),
        },
        (data) => readMusicPersonal(data, input.kind),
        options,
      );
    },
    video: (ref, options) =>
      request(
        '/music/video',
        { ...only(ref), ...(options?.tier === undefined ? {} : { tier: options.tier }) },
        readMusicVideo,
        options,
      ),
    videoStream: (ref, options) =>
      request(
        '/music/video-stream',
        { ...only(ref), ...(options?.tier === undefined ? {} : { tier: options.tier }) },
        readMusicVideoStream,
        options,
      ),
    videoFormat: (ref, options) =>
      orNull(request('/music/video-format', only(ref), readVideoFormatReply, options)).then(
        (reply) => reply?.format ?? null,
      ),
    videoInfo: (ref, options) =>
      orNull(request('/music/video-info', only(ref), readVideoInfoReply, options)),
    facts: (ref, options) => orNull(request('/music/facts', only(ref), readMusicFacts, options)),
    about: (ref, options) => orNull(request('/music/about', only(ref), readMusicAbout, options)),
    videoShots(ref) {
      const key = `${ref.platform}:${ref.id}`;
      const found =
        shots.get(key) ??
        request('/music/video-shots', only(ref), readVideoShotsReply).then(
          (reply) => reply.shots,
          (error: unknown) => {
            if (error instanceof MusicClientError && error.code === 'unsupported') return null;
            if (shots.get(key) === found) shots.delete(key);
            throw error;
          },
        );
      shots.delete(key);
      shots.set(key, found);
      for (const old of shots.keys()) if (shots.size > SHOTS_KEPT) shots.delete(old);
      return found;
    },
    favoriteKeys: (options) => request('/music/favorites-keys', {}, readFavoriteKeys, options),
    favoriteList(input, options) {
      const expected = { kind: input.kind, cursor: input.cursor };
      return request(
        '/music/favorites-list',
        expected,
        (data) => readFavoriteList(data, input.kind),
        options,
      );
    },
    accountFavorites(input, options) {
      const expected = {
        platform: input.platform,
        kind: input.kind,
        cursor: input.cursor,
        ...(input.library ? { library: true } : {}),
      };
      return request(
        '/music/account-favorites',
        expected,
        (data) => readAccountFavoriteList(data, input.kind),
        options,
      );
    },
    async savedAccountFavorites(platform, kind, library, options) {
      const { saved } = await request(
        '/music/account-favorites-saved',
        { platform, kind, ...(library ? { library } : {}) },
        (data) => {
          if (data === null) return { saved: null };
          const snapshot = readAccountFavoriteSnapshot(data, kind);
          return snapshot && { saved: snapshot };
        },
        options,
      );
      return saved;
    },
    accountFavoriteKeys: (platform, options) =>
      request('/music/account-favorite-keys', { platform }, readAccountFavoriteKeys, options),
    async setAccountFavorite(platform, input, options) {
      await request('/music/account-favorite-set', { platform, ...input }, readEmpty, options);
    },
    async reportPlay(report, options) {
      await request('/music/report-play', report, readEmpty, options);
    },
    addFavorites(input, options) {
      const expected = { kind: input.kind, items: [...input.items] };
      return request(
        '/music/favorites-add',
        expected,
        (data) => {
          const stamps = readFavoriteStamps(data);
          // 逐项对得上请求里的引用，顺序也一样
          return stamps?.length === expected.items.length &&
            stamps.every((stamp, index) => {
              const item = expected.items[index];
              return item !== undefined && sameRef(stamp.ref, item.ref);
            })
            ? stamps
            : null;
        },
        options,
      );
    },
    refreshFavorites(input, options) {
      const expected = { kind: input.kind, items: [...input.items] };
      return request(
        '/music/favorites-refresh',
        expected,
        (data) => {
          const stamps = readFavoriteStamps(data);
          const asked = new Set(expected.items.map((item) => item.ref.id));
          return stamps?.every((stamp) => asked.delete(stamp.ref.id)) ? stamps : null;
        },
        options,
      );
    },
    removeFavorites(input, options) {
      const expected = { kind: input.kind, refs: input.refs.map((ref) => ({ ...ref })) };
      return request(
        '/music/favorites-remove',
        expected,
        (data) => {
          const removed = readFavoriteRemoved(data);
          return removed !== null && removed <= expected.refs.length ? removed : null;
        },
        options,
      );
    },
    audioMix: (path, options) => request('/music/audio-mix', { path }, readAudioMixReport, options),
    failures(after, options) {
      return request(
        '/music/failures',
        { after },
        (data) => {
          const result = readMusicStreamFailures(data);
          return result && [...result.items, ...result.sources].every((item) => item.seq > after)
            ? result
            : null;
        },
        options,
      );
    },
    loginStart: (platform, options) =>
      request('/music/login-start', { platform }, readMusicLoginCode, options),
    loginCheck: (platform, key, options) =>
      request('/music/login-check', { platform, key }, readMusicLoginState, options),
    logout: (platform, options) =>
      request(
        '/music/logout',
        { platform },
        (data) => {
          const status = readMusicStatus(data);
          return status && !statusSource(status, platform)?.account ? status : null;
        },
        options,
      ),
    accountProfile: (platform, locale, options) =>
      request('/music/account', { platform, locale }, readMusicAccountProfile, options),
    checkIn: (platform, task, locale, options) =>
      request('/music/check-in', { platform, task, locale }, readMusicAccountProfile, options),
    setUnblock: (enabled, options) =>
      request(
        '/music/unblock',
        { enabled },
        (data) => {
          const status = readMusicStatus(data);
          return status?.unblock === enabled ? status : null;
        },
        options,
      ),
    configureLx(input, options) {
      const removing = input.url === null;
      return request(
        '/music/lx',
        input.url === null
          ? { url: null }
          : {
              url: input.url,
              username: input.username,
              ...(input.userToken === undefined ? {} : { userToken: input.userToken }),
            },
        (data) => {
          const status = readMusicStatus(data);
          // 地址会被补上结尾的斜杠，只核对删除后确实没有配置
          return status && (!removing || status.lxServer === null) ? status : null;
        },
        options,
      );
    },
    testLx: (options) => request('/music/lx-test', {}, readMusicLxAuth, options),
    uninstall: (input, options) =>
      request('/music/uninstall', input, readMusicUninstallResult, options),
    lxSources: (options) => request('/music/lx-sources', {}, readMusicLxSources, options),
    addLxSource: (input, options) =>
      request('/music/lx-source-add', input, readMusicLxSources, options),
    toggleLxSource: (id, enabled, options) =>
      request('/music/lx-source-toggle', { id, enabled }, readMusicLxSources, options),
    removeLxSource: (id, options) =>
      request('/music/lx-source-delete', { id }, readMusicLxSources, options),
    orderLxSources: (ids, options) =>
      request('/music/lx-source-order', { ids }, readMusicLxSources, options),
    checkLxSource: (id, platform, options) =>
      request('/music/lx-source-check', { id, platform }, readMusicLxHealth, options),
    dispose() {
      lifetime.abort();
    },
  };
}

export const musicClientKey = serviceKey<MusicClient>('musicClient');
