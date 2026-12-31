import type { MusicAccountLocale, MusicAccountProfile } from './musicAccount.ts';
import type { MusicArtistAlbumsRequest } from './musicArtistAlbums.ts';
import type { MusicCategory, MusicCategoryPage } from './musicCategory.ts';
import type {
  AccountFavoriteKeys,
  AccountFavoriteList,
  AccountFavoriteListRequest,
  AccountFavoriteWrite,
  AccountPlaylistWrite,
  AccountPlaylistWritten,
  FavoriteKind,
} from './musicFavorites.ts';
import type {
  MusicDiscoverArea,
  MusicDiscoverKind,
  MusicDiscoverRequest,
  MusicDiscoverResults,
} from './musicDiscover.ts';
import type { MusicAbout, MusicFacts } from './musicFacts.ts';
import type { AudioMix, SpatialMix } from './musicMix.ts';
import type { MusicPlatform, MusicQuality, MusicRef, MusicTrack } from './musicObjects.ts';
import type {
  MusicPersonalKind,
  MusicPersonalRequest,
  MusicPersonalResults,
} from './musicPersonal.ts';
import type { MusicPlayReport } from './musicPlayReport.ts';
import type {
  MusicFailureCode,
  MusicListKind,
  MusicListRequest,
  MusicListResult,
  MusicLoginCode,
  MusicLoginState,
  MusicResource,
  MusicSearchKind,
  MusicSearchRequest,
  MusicSearchResult,
  MusicStatus,
  MusicTracksRequest,
} from './musicProtocol.ts';
import type {
  MusicVideoDetails,
  MusicVideoFormat,
  MusicVideoInfo,
  MusicVideoKeyframes,
  MusicVideoShots,
  MusicVideoTier,
} from './musicVideo.ts';

// 来源包与主题后端之间的接口。包的入口是一个 CommonJS 模块，具名导出
// `start(context: MusicSourceContext): Promise<MusicSource>`。后端启动时就调用 `start`，所以它只做准备：
// 子进程与上游库等到第一次请求时再拉起

/** 包描述里的协议版本与它不同时，后端不加载这个包 */
export const MUSIC_SOURCE_PROTOCOL = 1;

export interface MusicSourceContext {
  /** 后端能传递歌曲的混音选择并查询实际版本；旧版没有此项 */
  readonly audioMix?: true;
  /** 包自己的状态目录，已经建好：登录信息、设备标识与缓存都放这里，卸载时整个删除 */
  readonly stateDirectory: string;
  /** 主题运行时的 Node 可执行文件，包拉起子进程时用 */
  readonly node: string;
  /** 写进后端的运行日志；不能含 Cookie、令牌等凭据 */
  readonly log: (message: string) => void;
  /** 登录或平台设置变了时调用：后端作废已取的音频地址，并把曲目缓存标为到期 */
  readonly invalidate: () => void;
  /**
   * 按音频路由的地址限制取 `url` 的头两个字节，答 HTTP 状态码。
   * 超时时抛出 `code` 为 `timeout` 的错误，连不上时抛出带 Node 网络错误码的错误
   */
  readonly probe: (url: string, signal: AbortSignal) => Promise<number>;
}

/** 一个平台能做的操作；后端只调用声明过的，页面只显示声明过的入口 */
export interface MusicSourceCapabilities {
  readonly search: readonly MusicSearchKind[];
  /** 能按 ID 向上游重取曲目。收藏按 ID 重建曲目，所以只有这样的平台能收藏；后端只缓存这样的平台的曲目 */
  readonly tracks: boolean;
  /** 能取曲目的列表种类 */
  readonly lists: readonly MusicListKind[];
  readonly artistAlbums: boolean;
  /** 能取的公共推荐 */
  readonly discover: readonly MusicDiscoverKind[];
  /** 新歌与新碟能按哪些地区取 */
  readonly discoverAreas: readonly MusicDiscoverArea[];
  /** 平台的搜索页按类别列内容，包要实现 `categories` 与 `category` */
  readonly categories?: true;
  /** 登录后能取的个人推荐，包要实现 `personal`；省略时这个平台没有个人推荐 */
  readonly personal?: readonly MusicPersonalKind[];
  /** 能扫码登录 */
  readonly login: boolean;
  /** 曲目能取到的音质档位 */
  readonly qualities: readonly MusicQuality[];
  /** 音频占位地址的扩展名；省略时按档位用 mp3 或 flac */
  readonly audioExtension?: 'm4a';
  /** 歌曲可选的双声道混音，未声明时按原音质播放 */
  readonly mixes?: readonly SpatialMix[];
  /**
   * 曲目都是视频，如 B 站：搜索页把曲目与多 P 视频排成视频卡，分类按视频命名，收藏页按收藏夹排；
   * 包要实现 `openVideo` 与 `videoDetails`。只有部分曲目带 MV 的平台不声明
   */
  readonly videos?: true;
  /** 登录后能读的账号收藏种类，包要实现 `account.favorites`；省略时这个平台没有账号收藏 */
  readonly favorites?: readonly FavoriteKind[];
  /** 登录后能读的云端媒体库种类，也由 `account.favorites` 读。只有收藏与媒体库分开的平台声明，如 Apple Music */
  readonly library?: readonly FavoriteKind[];
  /** 登录后能写回账号的收藏种类，包要实现 `account.favoriteKeys` 与 `account.setFavorite`；省略时不能写回 */
  readonly favoriteWrites?: readonly FavoriteKind[];
  /**
   * 登录后能新建歌单、往自己建的歌单里加歌与移除歌曲，包要实现 `account.writePlaylist`，
   * `account.favoriteKeys` 要给 `editable`。`nameLimit` 是歌单名称的字数上限
   */
  readonly playlists?: { readonly nameLimit: number };
  /** 登录后能把播放计入账号的播放记录，包要实现 `account.reportPlay` */
  readonly playReports?: true;
  /** 支持把曲目保存为本地文件（不含 MV） */
  readonly download?: true;
}

/** 平台账号里页面能看到的部分；凭据只留在包里 */
export interface MusicSourceAccount {
  /** 没有取到昵称时为 null */
  readonly nickname: string | null;
  /** 上游没有报告会员状态时为 null */
  readonly vip: boolean | null;
}

/** 音质徽章的斜条数 */
export const BRAND_STRIPES = 3;

/** 单色的 SVG 图形，画的时候取所在处的文字颜色 */
export interface MusicBrandGlyph {
  readonly viewBox: string;
  readonly path: string;
}

/** 平台的标识，账号卡与音质徽章用 */
export interface MusicSourceBrand {
  /** 强调色，`#rrggbb` */
  readonly color: string;
  /** 平台 LOGO 的 https 地址，方形或可裁成方形 */
  readonly logo: string;
  /** 音质徽章的斜条，从左到右 `BRAND_STRIPES` 道的颜色，`#rrggbb`，越往右越粗，主色放最后；省略时用通用的格式标记 */
  readonly stripes?: readonly string[];
  /** 平台自己的无损与有损标识；省略时只写名称 */
  readonly lossless?: MusicBrandGlyph;
  readonly lossy?: MusicBrandGlyph;
  /** 版本与母带标记的图形，按 `MusicAbout.editions` 里的名称取；没有的写名称 */
  readonly editions?: Readonly<Record<string, MusicBrandGlyph>>;
}

export interface MusicSourcePlatform {
  readonly platform: MusicPlatform;
  readonly capabilities: MusicSourceCapabilities;
  /** 未登录或不能登录时为 null */
  readonly account: MusicSourceAccount | null;
  readonly brand?: MusicSourceBrand;
  /**
   * 包装好了、这个平台此刻却用不了的原因，如音源服务没配置。请求照样转给包，包答这个原因；
   * 页面不用它搜索，队列里它的曲目按这个原因报失败
   */
  readonly unavailable?: MusicFailureCode;
}

/** 包直接交出的文件，后端按范围请求转发 */
export interface MusicSourceBytes {
  /** 整个文件的字节数 */
  readonly size: number;
  /** 读 [start, end] 这一段，两端都含。断线续传与地址过期后重取由包处理，续不上时抛 `MusicError` */
  read(start: number, end: number, signal: AbortSignal): AsyncIterable<Uint8Array>;
}

/** 预览只用已打开或正在打开的文件，不另开一份；其余读取不给用途 */
export type MusicVideoPurpose = 'preview';

/** 只在预览时取索引，可能要等上游。缺少索引时进度条仍可显示时间 */
export interface MusicSourceVideo extends MusicSourceBytes {
  readonly keyframes?: () => Promise<MusicVideoKeyframes | null>;
}

/** 包直接交出的音频文件 */
export interface MusicSourceFile extends MusicSourceBytes {
  readonly requestedQuality: MusicQuality;
  /** 上游报告的音质；未知时为 null */
  readonly actualQuality: MusicQuality | null;
  /** 实际选到的版本，未能确认时省略 */
  readonly actualMix?: AudioMix;
  /** 打开这首歌时已确认的空间混音，空数组表示都没有 */
  readonly availableMixes?: readonly SpatialMix[];
  /**
   * 平台标的整曲响度（LUFS）与真峰值（dBTP），量的是立体声母带；没有标的答 null。
   * 不实现的来源由本机测量
   */
  loudness?(
    signal: AbortSignal,
  ): Promise<{ readonly integrated: number; readonly truePeak: number } | null>;
  /**
   * 下载专用。将独占的临时文件写完并移交至后端指定的同盘路径，避免再复制一份。
   * 按已写完的连续字节数报告进度。成功后由后端管理目标文件，close 只释放包内资源。
   * 失败或取消时仍由包清理原文件。未提供此方法的来源由后端用 read 分块读取
   */
  stageDownload?(
    destination: string,
    signal: AbortSignal,
    progress: (written: number) => void,
  ): Promise<void>;
  /** 释放临时文件与在途请求：无活跃读取时立即释放，有读取进行中时在读取结束后释放；一次性下载结束或中止后调用，播放缓存不调用 */
  close?(): Promise<void> | void;
}

/** 状态顶层里由包提供的字段；没有包提供时取未安装、未配置时的值 */
export type MusicSourceStatus = Partial<
  Pick<MusicStatus, 'ncm' | 'unblock' | 'lx' | 'lxServer' | 'lxHosted'>
>;

/** 平台专有的操作，页面经管理路由 `/music/<名字>` 调用 */
export interface MusicSourceAction {
  /** 请求体的字节上限；省略时与其他管理路由相同 */
  readonly maxBodyBytes?: number;
  /** `body` 是没有校验过的请求体。兑现为 undefined 时后端答当前状态 */
  run(body: unknown, signal: AbortSignal): Promise<unknown>;
}

/**
 * 给推荐答复标上「有一部分没取到」，后端只短存这一份。标记是数组上的属性，旧版后端转给页面时序列化掉，页面照常读
 */
export function markPartial<T extends readonly unknown[]>(items: T): T {
  return Object.assign(items, { partial: true });
}

export const isPartial = (items: unknown): boolean =>
  Array.isArray(items) && Reflect.get(items, 'partial') === true;

/**
 * 包交给后端的来源对象。方法收到的平台都是 `platforms()` 列出过的，除 `tracks` 外，可选方法在能力声明里没有对应项时不会被调用。
 * 失败时抛 `MusicError`，后端把它的 `code` 原样答给页面；其他异常按上游不可用处理。
 * 推荐与搜索的答复由后端缓存，包不另存整份答复；包内只留几种答复共用的中间数据。上游限流由包识别并自己冷却，
 * 冷却期间以 `rate-limited` 失败
 */
export interface MusicSource {
  /** 现在提供的平台；登录与配置变化后会不同，后端每次答复状态时调用 */
  platforms(): readonly MusicSourcePlatform[];
  /** 为真时，别的包提供同一平台则由那个包提供 */
  readonly fallback?: boolean;
  status?(): MusicSourceStatus;
  /** 键是路由名，不能与后端自己的管理路由重名 */
  readonly actions?: Readonly<Record<string, MusicSourceAction>>;
  /** 答一个源：与它同源的音频地址可以是内网地址，用于本机或局域网里的服务；没有时为 null */
  trustedOrigin?(): string | null;
  /** 音频路由打开 `resolve` 交出的地址后，按资源里的 `sourceName` 回报能不能播 */
  played?(platform: MusicPlatform, sourceName: string, playable: boolean): void;
  /** 上游库加载进了后端进程时为真：卸载后要重启后端才能释放内存 */
  resident?(): boolean;
  /** 状态目录里卸载时缺省保留的子路径（导入的音源等），用户勾选删除时才删 */
  readonly retained?: string;
  search<K extends MusicSearchKind>(
    input: MusicSearchRequest & { readonly kind: K },
    signal: AbortSignal,
  ): Promise<MusicSearchResult<K>>;
  /**
   * 答复只含取到的曲目，顺序不限。能力里 `tracks` 为假时也会调用：这时只答自己记下的曲目，
   * 页面用它补全队列里在线曲目的信息。ID 以 `MV_TRACK_PREFIX` 开头的是 MV，答它作为曲目的记录
   */
  tracks?(input: MusicTracksRequest, signal: AbortSignal): Promise<readonly MusicTrack[]>;
  list?(input: MusicListRequest, signal: AbortSignal): Promise<MusicListResult>;
  artistAlbums?(
    input: MusicArtistAlbumsRequest,
    signal: AbortSignal,
  ): Promise<MusicSearchResult<'album'>>;
  /** 有一部分没取到时用 `markPartial` 标上 */
  discover?<K extends MusicDiscoverKind>(
    platform: MusicPlatform,
    input: MusicDiscoverRequest & { readonly kind: K },
    signal: AbortSignal,
  ): Promise<MusicDiscoverResults[K]>;
  /** 平台搜索页列出的类别，按平台的次序 */
  categories?(platform: MusicPlatform, signal: AbortSignal): Promise<readonly MusicCategory[]>;
  /** 一个类别的页面；`ref` 是 `categories` 答过的 */
  category?(ref: MusicRef, signal: AbortSignal): Promise<MusicCategoryPage>;
  /** 只会收到能力里 `personal` 列出的种类；没登录时抛 `authentication` */
  personal?<K extends MusicPersonalKind>(
    platform: MusicPlatform,
    input: MusicPersonalRequest & { readonly kind: K },
    signal: AbortSignal,
  ): Promise<MusicPersonalResults[K]>;
  /**
   * 直接交出音频文件，用于要转封装或补请求头的上游。声明了 `open` 的包，后端取音频时只调用它。
   * 下载只取立体声。所选音频超过模块上限时抛 `audio-too-large`，后端可改用较低音质
   */
  open?(
    ref: MusicRef,
    quality: MusicQuality,
    signal: AbortSignal,
    mix?: SpatialMix,
    purpose?: 'download',
  ): Promise<MusicSourceFile>;
  /**
   * 同轨画面：页面的 `<video>` 能直接放的 MP4，只有画面，与音频同一时间轴。
   * `tier` 是 `videoTiers` 里的档位编号；不给或那一档放不了时，由包按账号能取到的挑一路。
   * `preview` 只读取已打开的同档文件，不能触发打开新文件，失败不应使播放失效
   */
  openVideo?(
    ref: MusicRef,
    signal: AbortSignal,
    tier?: number,
    purpose?: MusicVideoPurpose,
  ): Promise<MusicSourceVideo>;
  /** 同轨画面的分节与字幕 */
  videoDetails?(ref: MusicRef, signal: AbortSignal): Promise<MusicVideoDetails>;
  /** 进度条缩略图；这首没有缩略图时答 null。不实现的平台没有缩略图 */
  videoShots?(ref: MusicRef, signal: AbortSignal): Promise<MusicVideoShots | null>;
  /** `openVideo` 选同一档时交出的那一路画面的参数；取不到时答 null。不实现的平台不报 */
  videoFormat?(ref: MusicRef, signal: AbortSignal, tier?: number): Promise<MusicVideoFormat | null>;
  /** 画质菜单的各档，从高到低；不实现的平台不分档 */
  videoTiers?(ref: MusicRef, signal: AbortSignal): Promise<readonly MusicVideoTier[]>;
  /** 视频页信息区的内容，含 MV；不实现的平台只显示曲目本身的信息 */
  videoInfo?(ref: MusicRef, signal: AbortSignal): Promise<MusicVideoInfo>;
  /** 曲目的热度与制作名单，没取到的项给 null，全都取不到时抛出；不实现的平台没有这些资料 */
  facts?(ref: MusicRef, signal: AbortSignal): Promise<MusicFacts>;
  /** 平台对曲目的介绍、相似歌曲与相关歌单，打开单曲页时才取；不实现的平台没有这些版块 */
  about?(ref: MusicRef, signal: AbortSignal): Promise<MusicAbout>;
  /**
   * `exclude` 是这一轮已经试过、放不了的音源名，只有经音源脚本取地址的包用得上。
   * `official` 为真时只取平台自己给的完整版本，不找第三方补全，取不到时答平台给的原因。
   * ID 以 `MV_TRACK_PREFIX` 开头时答 MV 的地址：音视频同在、`moov` 在前的 MP4，要支持按范围读取
   */
  resolve(
    ref: MusicRef,
    quality: MusicQuality,
    signal: AbortSignal,
    exclude?: readonly string[],
    official?: boolean,
  ): Promise<MusicResource>;
  login?: {
    start(platform: MusicPlatform, signal: AbortSignal): Promise<MusicLoginCode>;
    check(platform: MusicPlatform, key: string, signal: AbortSignal): Promise<MusicLoginState>;
    /** 先请平台注销这次登录，平台那边失败也删掉本机凭据 */
    logout(platform: MusicPlatform, signal: AbortSignal): Promise<void>;
  };
  /** 登录账号的资料与签到。没登录时抛 `authentication` */
  account?: {
    profile(
      platform: MusicPlatform,
      locale: MusicAccountLocale,
      signal: AbortSignal,
    ): Promise<MusicAccountProfile>;
    /** 做资料里 `id` 为 `task` 的那项任务，成功后答新的资料 */
    checkIn(
      platform: MusicPlatform,
      task: string,
      locale: MusicAccountLocale,
      signal: AbortSignal,
    ): Promise<MusicAccountProfile>;
    /** 账号收藏或云端媒体库里一类的一页；只会收到能力里 `favorites` 与 `library` 各自列出的种类 */
    favorites?(
      platform: MusicPlatform,
      input: AccountFavoriteListRequest,
      signal: AbortSignal,
    ): Promise<AccountFavoriteList>;
    /** 账号里各类收藏了的对象 ID；能力里 `favoriteWrites` 没列的种类给空表 */
    favoriteKeys?(platform: MusicPlatform, signal: AbortSignal): Promise<AccountFavoriteKeys>;
    /** 收藏或取消一项；只会收到能力里 `favoriteWrites` 列出的种类 */
    setFavorite?(
      platform: MusicPlatform,
      input: AccountFavoriteWrite,
      signal: AbortSignal,
    ): Promise<void>;
    /** 写账号自己建的歌单；只有能力里声明了 `playlists` 的平台会收到 */
    writePlaylist?(
      platform: MusicPlatform,
      input: AccountPlaylistWrite,
      signal: AbortSignal,
    ): Promise<AccountPlaylistWritten>;
    /** 把一次结束了的播放计入账号的播放记录；只会收到这个包提供的平台的曲目，不含 MV */
    reportPlay?(report: MusicPlayReport, signal: AbortSignal): Promise<void>;
  };
  /** 结束子进程、关闭打开的文件；卸载与后端关闭时调用 */
  dispose(): Promise<void>;
}
