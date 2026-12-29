import type { AlbumInfo, Track } from 'foo-webview-sdk';
import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import type { Store } from '../kit/store.ts';
import { hostCommand } from './hostCall.ts';
import { trackAbilities } from './trackOrigin.ts';

/**
 * 专辑数据实体，对应 SDK `library.getAlbums` 返回的单个专辑记录。媒体库镜像按归并字符串建成时，行另带：
 * - `key`：专辑键，无法从其余字段算出
 * - `handles`：成员曲目的句柄，按库序
 */
export type Album = AlbumInfo & {
  readonly key?: string;
  readonly handles?: readonly string[];
};

/**
 * 专辑唯一身份标识键（品牌类型，避免与 TrackKey 混用）
 * 依次取行里的 `key`、宿主生成的 `albumId`，都没有时以 `专辑名\0专辑艺术家` 拼接复合键（与宿主折叠算法保持同构）
 */
export type AlbumKey = string & { readonly __brand: 'AlbumKey' };

/**
 * 获取用于展示与排序的专辑艺术家名称
 * 优先取宿主折叠生成的 `albumArtist`；若为空则安全回退至第一首曲目的 `artist` 标签值
 */
export function albumArtistOf(album: Pick<Album, 'albumArtist' | 'artist'>): string {
  return album.albumArtist || album.artist;
}

/** 曲目自己的艺人署名；没写，或与专辑艺人相同时答空串 */
export function trackCreditOf(
  track: Pick<Track, 'artist'>,
  album: Pick<Album, 'albumArtist' | 'artist'>,
): string {
  const artist = track.artist.trim();
  return artist === albumArtistOf(album) ? '' : artist;
}

export function albumKeyOf(
  album: Pick<Album, 'name' | 'albumArtist' | 'albumId' | 'key'>,
): AlbumKey {
  return album.key === undefined ? builtinAlbumKeyOf(album) : (album.key as AlbumKey);
}

/**
 * 专辑首曲在宿主归并规则下的专辑键，不看行里的 `key`。写进存档的专辑键用它：归并字符串改变后仍能对应，
 * 读回时经 `resolveAlbumKey` 换成当前的键
 */
export function builtinAlbumKeyOf(
  album: Pick<Album, 'name' | 'albumArtist' | 'albumId'>,
): AlbumKey {
  const key = album.albumId ?? `${album.name}\0${album.albumArtist}`;
  return key as AlbumKey;
}

/**
 * 按归并字符串归并时，曲目与专辑键的对应，取自同一份专辑清单。按宿主规则归并时没有这张表（null）
 */
export interface AlbumGroups {
  /** 句柄 → 所在专辑的键 */
  readonly byTrack: ReadonlyMap<string, AlbumKey>;
  /** 宿主归并规则下的专辑键 → 含有这类曲目的第一张专辑的键 */
  readonly byBuiltin: ReadonlyMap<string, AlbumKey>;
  /** 专辑的键 → 它的曲目在宿主归并规则下的专辑键，按库序去重 */
  readonly builtinsByAlbum: ReadonlyMap<AlbumKey, readonly AlbumKey[]>;
}

const groupsAtom = atom<AlbumGroups | null>(null);

/** 专辑清单当前的分组表。专辑清单服务每次读回清单时更新 */
export const albumGroupsAtom: Atom<AlbumGroups | null> = atom((get) => get(groupsAtom));

export function publishAlbumGroups(store: Store, groups: AlbumGroups | null): void {
  if (store.get(groupsAtom) !== groups) store.set(groupsAtom, groups);
}

/**
 * 把宿主归并规则下的键换成当前专辑清单的键，没有对应时原样返回。存档、链接里的旧键经它打开专辑页。
 * 一张按宿主规则归并的专辑被归并字符串拆成几张时，换成含它曲目的第一张
 */
export function resolveAlbumKey(key: AlbumKey, groups: AlbumGroups | null): AlbumKey {
  return groups?.byBuiltin.get(key) ?? key;
}

/**
 * 一张专辑的曲目在宿主归并规则下的专辑键。宿主按这种键答的数据（如艺人参与的专辑）经它与当前清单对应；
 * 按宿主规则归并时就是这张专辑自己的键
 */
export function builtinKeysOf(key: AlbumKey, groups: AlbumGroups | null): readonly AlbumKey[] {
  return groups?.builtinsByAlbum.get(key) ?? [key];
}

/**
 * 曲目所在专辑的键，与当前专辑清单一致：分组表里有这一首就用表里的，否则按宿主规则算后经 `resolveAlbumKey` 换算。
 * 只需要宿主规则键的地方（如封面共享）用 `trackAlbumKeyOf`
 */
export function groupedAlbumKeyOf(
  track: TrackAlbumFields,
  groups: AlbumGroups | null,
): AlbumKey | null {
  const listed = track.handle === undefined ? undefined : groups?.byTrack.get(track.handle);
  if (listed !== undefined) return listed;
  const key = trackAlbumKeyOf(track);
  return key === null ? null : resolveAlbumKey(key, groups);
}

/** 生成专辑键所需的最小曲目元数据字段集合 */
export interface TrackAlbumFields {
  /** 按归并字符串归并时据它在分组表里查专辑 */
  readonly handle?: string;
  /** 曲目文件路径；若为不进本地媒体库的来源（如在线曲目）则不归属任何本地专辑 */
  readonly path?: string;
  readonly album?: string;
  readonly albumId?: string;
  readonly albumArtists?: readonly string[];
  readonly artists?: readonly string[];
}

/**
 * 提取曲目所属专辑的主艺术家标签：优先取首个 album artist，缺失时回退取首个 artist，均缺失返回空串
 */
export function trackAlbumArtistOf(track: TrackAlbumFields): string {
  return track.albumArtists?.[0] ?? track.artists?.[0] ?? '';
}

/**
 * 曲目在宿主归并规则下的专辑键
 * 若缺少专辑名或属于虚拟在线曲目（避免与同名本地专辑混淆），则安全返回 null
 */
export function trackAlbumKeyOf(track: TrackAlbumFields): AlbumKey | null {
  if (!track.album) return null;
  if (track.path !== undefined && !trackAbilities(track.path).libraryActions) return null;
  return builtinAlbumKeyOf({
    name: track.album,
    albumArtist: trackAlbumArtistOf(track),
    albumId: track.albumId,
  });
}

/** 年份：`year` 是首个 date 标签的原文（`2019`、`2019-05-01`），只取开头四位数字；没有就是空串 */
export function albumYearOf(album: Pick<Album, 'year'>): string {
  return /^\s*(\d{4})/.exec(album.year)?.[1] ?? '';
}

/**
 * 交给宿主的曲目路径：`path` 加 `|subsong:N`（N 为 0 时不加），`library.addToPlaylist` 与
 * `menu.getContextMenu` 的 handles 都认这种写法。`path` 本身不带后缀
 */
export function trackPathOf(track: Pick<Track, 'path' | 'subsong'>): string {
  return track.subsong > 0 ? `${track.path}|subsong:${track.subsong}` : track.path;
}

/**
 * 媒体库的四个变更信号。载荷带 `handles`（变化曲目的 handle，一次变化超上限时为空而
 * `truncated` 为真）；`itemsModified` 另有 `fromHook`：文件没变、foo_playcount 之类的组件
 * 请 fb2k 刷新它提供的字段时为真，此时路径、标签与专辑归组都没变，页面显示里只有播放统计
 * 可能出新值，其余内容照旧
 */
export const LIBRARY_EVENTS = [
  'library:itemsAdded',
  'library:itemsRemoved',
  'library:itemsModified',
  'library:initialized',
] as const;
export type LibraryEvent = (typeof LIBRARY_EVENTS)[number];

/** 四个库事件里会被读取的载荷字段；旧宿主不发这些键，读作假值或空，行为与不发时一致 */
export interface LibraryEventPayload {
  readonly handles?: readonly string[] | undefined;
  readonly truncated?: boolean | undefined;
  readonly fromHook?: boolean | undefined;
}

/** 库变更连发时的合并窗口，毫秒。库扫描期间事件一串一串地来，每次重拉都是一遍全库扫描 */
export const LIBRARY_COALESCE_MS = 1000;

/** 听库变更要的宿主接口：只订这四个事件 */
export interface LibraryEventsFace {
  on(event: LibraryEvent, handler: (payload: LibraryEventPayload) => void): () => void;
}

/**
 * 四个事件都订上，返回一次全摘掉的函数。`itemsModified` 的 hook 刷新（`fromHook`）不报给
 * handler：标签与归组都没变，整份重拉没有必要；会变的播放统计由 `onLibraryStatsRefresh`
 * 单独订
 */
export function onLibraryChanged(host: LibraryEventsFace, handler: () => void): () => void {
  const offs = LIBRARY_EVENTS.map((event) =>
    host.on(event, (payload) => {
      if (event === 'library:itemsModified' && payload?.fromHook === true) return;
      handler();
    }),
  );
  return () => {
    for (const off of offs) off();
  };
}

/**
 * 只订 `itemsModified` 的 hook 刷新，把载荷交给 handler：`handles` 是变化的曲目，`truncated`
 * 为真时它是空的，要按整份重取对待
 */
export function onLibraryStatsRefresh(
  host: LibraryEventsFace,
  handler: (payload: LibraryEventPayload) => void,
): () => void {
  return host.on('library:itemsModified', (payload) => {
    if (payload?.fromHook === true) handler(payload);
  });
}

export interface LibraryPreferencesFace {
  config: Pick<typeof fb.config, 'showLibraryPreferences'>;
}

/**
 * 打开 foobar2000 首选项里的媒体库一页。主题不能自己添加媒体库文件夹，只能把用户带到这里
 * 宿主照做了为真；失败信封、框架级错误与没连上宿主都为假，怎么提示归调用方
 */
export function openLibraryPreferences(host: LibraryPreferencesFace = fb): Promise<boolean> {
  return hostCommand(() => host.config.showLibraryPreferences());
}
