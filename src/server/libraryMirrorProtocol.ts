/** 媒体库镜像的请求动作，页面与后端共用。请求路径为 `/library/<动作>` */
export const LIBRARY_MIRROR_ACTIONS = [
  'status',
  'apply',
  'rebuild-begin',
  'rebuild-put',
  'rebuild-commit',
  'page',
  'order',
  'rows',
  'albums',
  'artists',
  'clear',
  'stats-status',
  'stats-page',
  'stats-begin',
  'stats-put',
  'stats-commit',
  'stats-apply',
] as const;
export type LibraryMirrorAction = (typeof LIBRARY_MIRROR_ACTIONS)[number];

/** 镜像文件的结构版本。字段变化时加一并更换文件名，旧文件不迁移 */
export const LIBRARY_MIRROR_SCHEMA = 1;
/** 后端读取单个镜像请求体的上限（字节）。每批行约 1 MiB */
export const LIBRARY_MIRROR_BODY_LIMIT = 8 * 1024 * 1024;
/** 单次请求最多携带的行数与句柄数 */
export const MIRROR_ITEMS_PER_REQUEST = 5000;
/** 单次 `page` 最多读取的行数 */
export const MIRROR_PAGE_LIMIT = 5000;
/** 单次 `order` 最多读取的条数。结果只含句柄（及路径），每页远小于整行 */
export const MIRROR_ORDER_LIMIT = 20000;

/** 镜像支持的排序列，与 `TRACK_SORT` 的列同名。`added`、`playCount`、`lastPlayed` 依赖播放统计，不在镜像中 */
export const MIRROR_SORT_COLUMNS = [
  'number',
  'title',
  'artist',
  'album',
  'albumArtist',
  'year',
  'genre',
  'rating',
  'duration',
  'codec',
  'bitrate',
  'sampleRate',
  'channels',
  'fileSize',
  'path',
] as const;
export type MirrorSortColumn = (typeof MIRROR_SORT_COLUMNS)[number];

export function isMirrorSortColumn(value: unknown): value is MirrorSortColumn {
  return MIRROR_SORT_COLUMNS.some((column) => column === value);
}

/** 镜像保存的宿主曲目行字段，含义见 SDK 的 `Track`。只有专辑名或艺人名不是合法 UTF-8 时才有 `albumId` */
export interface MirrorTrack {
  readonly handle: string;
  readonly path: string;
  readonly absolutePath: string;
  readonly subsong: number;
  readonly title: string;
  readonly artist: string;
  readonly artists: readonly string[];
  readonly album: string;
  readonly albumId?: string;
  readonly albumArtist: string;
  readonly albumArtists: readonly string[];
  readonly genre: string;
  readonly date: string;
  readonly trackNumber: number;
  readonly discNumber: number;
  readonly duration: number;
  readonly fileSize: number;
  readonly bitrate: number;
  readonly sampleRate: number;
  readonly channels: number;
  readonly codec: string;
  readonly rating: number;
  /**
   * 归并字符串对这一首求出的值，只在写入时由页面给出。给出时按它归并专辑，空串表示不属于任何专辑；
   * 未给出时按专辑名与首个专辑艺人归并
   */
  readonly group?: string;
}

/** 从镜像读出的行。`index` 是库序，与宿主 `search` 的 ALL 查询中的行号含义相同 */
export interface MirrorRow extends MirrorTrack {
  readonly index: number;
}

export interface MirrorStatus {
  readonly schema: number;
  readonly epoch: string;
  readonly revision: number;
  readonly count: number;
  /** 尚无完整镜像（从未建立或重建未收尾）时为假，此时不可读取 */
  readonly ready: boolean;
  /** 镜像文件（含预写日志）占用的磁盘字节数。内存库为 0，旧版后端不报告时读作 0 */
  readonly bytes: number;
  /** 最近一次整库重建收尾时使用的归并字符串，空串是内置规则。旧版后端不报告时读作空串 */
  readonly grouping: string;
}

export interface MirrorApplyRequest {
  readonly epoch: string;
  readonly since: number;
  readonly revision: number;
  readonly upsert: readonly MirrorTrack[];
  readonly remove: readonly string[];
}

/** `stale` 为真表示镜像未就绪，或纪元、修订号与请求不符，没有写入，页面须重新对账 */
export type MirrorApplyReply =
  | { readonly stale: true }
  | {
      readonly stale: false;
      readonly count: number;
      /** 行的内容有没有变；只推进了修订号时为假，应答中没有这一项时按变了算 */
      readonly changed: boolean;
    };

export interface MirrorPageRequest {
  readonly sort: MirrorSortColumn;
  readonly descending: boolean;
  /** 上一页应答中的 `next`，读取第一页时为 null */
  readonly after: string | null;
  readonly limit: number;
}

export interface MirrorPage {
  readonly rows: readonly MirrorRow[];
  /** 还有后续时为读取下一页的游标，已到末尾时为 null */
  readonly next: string | null;
  readonly total: number;
}

/** 只读取次序的翻页：结果不含整行，只有句柄。`paths` 为真时另带每首的路径与 subsong，供开始播放与发送使用 */
export interface MirrorOrderRequest extends MirrorPageRequest {
  readonly paths: boolean;
}

/** 三个数组按下标对应。请求的 `paths` 为假时，`paths` 与 `subsongs` 为空数组 */
export interface MirrorOrder {
  readonly handles: readonly string[];
  readonly paths: readonly string[];
  readonly subsongs: readonly number[];
  readonly next: string | null;
  readonly total: number;
}

export interface MirrorAlbum {
  /** 按归并字符串归并的专辑是 `\0` 加求出的值，其余与页面 `albumKeyOf` 从行字段算出的相同 */
  readonly key: string;
  readonly albumId?: string;
  readonly name: string;
  readonly artist: string;
  readonly albumArtist: string;
  readonly trackCount: number;
  readonly discCount: number;
  readonly duration: number;
  readonly year: string;
  readonly genre: string;
  readonly firstTrackPath: string;
  readonly firstTrackAbsolutePath: string;
  /** 成员曲目的句柄，按库序。只在镜像按归并字符串建成时给出 */
  readonly handles?: readonly string[];
  /** 成员曲目在宿主归并规则下的专辑键，按库序去重。只在镜像按归并字符串建成时给出 */
  readonly builtins?: readonly string[];
}

/** 艺人参与的一张专辑：键与专辑清单相同，名称与专辑艺人取专辑首曲的 */
export interface MirrorArtistAlbum {
  readonly key: string;
  readonly albumId?: string;
  readonly name: string;
  readonly artist: string;
}

export interface MirrorArtist {
  readonly name: string;
  readonly albumCount: number;
  readonly trackCount: number;
  readonly totalDuration: number;
  readonly albums: readonly MirrorArtistAlbum[];
}

const INVALID = new Error('镜像数据无效');

function field(raw: unknown, key: string): unknown {
  return typeof raw === 'object' && raw !== null ? Reflect.get(raw, key) : undefined;
}

function need<T>(value: T | null): T {
  if (value === null) throw INVALID;
  return value;
}

const str = (raw: unknown, key: string): string | null => {
  const value = field(raw, key);
  return typeof value === 'string' ? value : null;
};

const num = (raw: unknown, key: string): number | null => {
  const value = field(raw, key);
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
};

const int = (raw: unknown, key: string): number | null => {
  const value = num(raw, key);
  return value !== null && Number.isSafeInteger(value) && value >= 0 ? value : null;
};

const strings = (raw: unknown, key: string): string[] | null => {
  const value = field(raw, key);
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
    ? value.map(String)
    : null;
};

function parse<T>(read: () => T): T | null {
  try {
    return read();
  } catch (error) {
    if (error === INVALID) return null;
    throw error;
  }
}

/** 校验宿主的曲目行。缺少键、类型不符或 `handle` 为空时返回 null，多余的键丢弃 */
export function readMirrorTrack(raw: unknown): MirrorTrack | null {
  return parse(() => {
    const albumId = field(raw, 'albumId');
    if (albumId !== undefined && typeof albumId !== 'string') return null;
    const group = field(raw, 'group');
    if (group !== undefined && typeof group !== 'string') return null;
    const track: MirrorTrack = {
      handle: need(str(raw, 'handle')),
      path: need(str(raw, 'path')),
      absolutePath: need(str(raw, 'absolutePath')),
      subsong: need(int(raw, 'subsong')),
      title: need(str(raw, 'title')),
      artist: need(str(raw, 'artist')),
      artists: need(strings(raw, 'artists')),
      album: need(str(raw, 'album')),
      albumArtist: need(str(raw, 'albumArtist')),
      albumArtists: need(strings(raw, 'albumArtists')),
      genre: need(str(raw, 'genre')),
      date: need(str(raw, 'date')),
      trackNumber: need(num(raw, 'trackNumber')),
      discNumber: need(num(raw, 'discNumber')),
      duration: need(num(raw, 'duration')),
      fileSize: need(num(raw, 'fileSize')),
      bitrate: need(num(raw, 'bitrate')),
      sampleRate: need(num(raw, 'sampleRate')),
      channels: need(num(raw, 'channels')),
      codec: need(str(raw, 'codec')),
      rating: need(num(raw, 'rating')),
    };
    if (track.handle === '') return null;
    return {
      ...track,
      ...(albumId === undefined ? {} : { albumId }),
      ...(group === undefined ? {} : { group }),
    };
  });
}

export function readMirrorRow(raw: unknown): MirrorRow | null {
  const track = readMirrorTrack(raw);
  const index = int(raw, 'index');
  return track && index !== null ? { ...track, index } : null;
}

export function readMirrorStatus(raw: unknown): MirrorStatus | null {
  return parse(() => {
    const ready = field(raw, 'ready');
    if (typeof ready !== 'boolean') return null;
    return {
      schema: need(int(raw, 'schema')),
      epoch: need(str(raw, 'epoch')),
      revision: need(int(raw, 'revision')),
      count: need(int(raw, 'count')),
      ready,
      bytes: int(raw, 'bytes') ?? 0,
      grouping: str(raw, 'grouping') ?? '',
    };
  });
}

export function readMirrorApply(raw: unknown): MirrorApplyReply | null {
  const stale = field(raw, 'stale');
  if (stale === true) return { stale: true };
  const count = int(raw, 'count');
  return stale === false && count !== null
    ? { stale: false, count, changed: field(raw, 'changed') !== false }
    : null;
}

export function readMirrorPage(raw: unknown): MirrorPage | null {
  return parse(() => {
    const rows = field(raw, 'rows');
    const next = field(raw, 'next');
    if (!Array.isArray(rows) || (next !== null && typeof next !== 'string')) return null;
    return {
      rows: rows.map((row) => need(readMirrorRow(row))),
      next,
      total: need(int(raw, 'total')),
    };
  });
}

export function readMirrorOrder(raw: unknown, paths: boolean): MirrorOrder | null {
  const handles = strings(raw, 'handles');
  const next = field(raw, 'next');
  const total = int(raw, 'total');
  if (!handles || total === null || (next !== null && typeof next !== 'string')) return null;
  if (!paths) return { handles, paths: [], subsongs: [], next, total };
  const texts = strings(raw, 'paths');
  const subsongs = field(raw, 'subsongs');
  if (
    !texts ||
    !Array.isArray(subsongs) ||
    texts.length !== handles.length ||
    subsongs.length !== handles.length ||
    !subsongs.every((value) => typeof value === 'number' && Number.isSafeInteger(value))
  )
    return null;
  return { handles, paths: texts, subsongs: subsongs.map(Number), next, total };
}

function readAlbumId(raw: unknown): { albumId?: string } | null {
  const albumId = field(raw, 'albumId');
  if (albumId === undefined) return {};
  return typeof albumId === 'string' ? { albumId } : null;
}

export function readMirrorAlbums(raw: unknown): MirrorAlbum[] | null {
  const albums = field(raw, 'albums');
  if (!Array.isArray(albums)) return null;
  return parse(() =>
    albums.map((item): MirrorAlbum => {
      return {
        ...(field(item, 'handles') === undefined
          ? {}
          : { handles: need(strings(item, 'handles')) }),
        ...(field(item, 'builtins') === undefined
          ? {}
          : { builtins: need(strings(item, 'builtins')) }),
        key: need(str(item, 'key')),
        ...need(readAlbumId(item)),
        name: need(str(item, 'name')),
        artist: need(str(item, 'artist')),
        albumArtist: need(str(item, 'albumArtist')),
        trackCount: need(int(item, 'trackCount')),
        discCount: need(int(item, 'discCount')),
        duration: need(num(item, 'duration')),
        year: need(str(item, 'year')),
        genre: need(str(item, 'genre')),
        firstTrackPath: need(str(item, 'firstTrackPath')),
        firstTrackAbsolutePath: need(str(item, 'firstTrackAbsolutePath')),
      };
    }),
  );
}

export function readMirrorArtists(raw: unknown): MirrorArtist[] | null {
  const artists = field(raw, 'artists');
  if (!Array.isArray(artists)) return null;
  return parse(() =>
    artists.map((item): MirrorArtist => {
      const albums = field(item, 'albums');
      if (!Array.isArray(albums)) throw INVALID;
      return {
        name: need(str(item, 'name')),
        albumCount: need(int(item, 'albumCount')),
        trackCount: need(int(item, 'trackCount')),
        totalDuration: need(num(item, 'totalDuration')),
        albums: albums.map((album) => ({
          key: need(str(album, 'key')),
          ...need(readAlbumId(album)),
          name: need(str(album, 'name')),
          artist: need(str(album, 'artist')),
        })),
      };
    }),
  );
}

/** 读取 `rebuildBegin` 返回的代次，之后的 `rebuildPut` 与 `rebuildCommit` 须带上它 */
export function readMirrorGeneration(raw: unknown): number | null {
  return int(raw, 'generation');
}
