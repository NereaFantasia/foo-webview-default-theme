import type { MessageKey } from '../i18n/en.ts';
import type { Translate } from '../i18n/translate.ts';
import type { PageTransitionKind } from '../motion/pageTransition.ts';
import { MUSIC_LIST_KINDS, type MusicListKind } from '../server/musicProtocol.ts';
import {
  MUSIC_ALBUM_SUBTYPES,
  MUSIC_PLATFORMS,
  readMusicRef,
  type MusicAlbumSubType,
  type MusicPlatform,
  type MusicRef,
} from '../server/musicObjects.ts';

/**
 * 地点表：中央区域能显示的每一种页面。一级地点从侧边栏进，二级地点从一级地点里的内容进；
 * 带主体的地点用同一种页面放不同的对象（哪位艺术家、哪张专辑、哪张列表），换主体就是换地点
 * 侧边栏的图标态与浮层、搜索下拉、菜单、对话框、页内的形态切换都不是地点，不进历史
 */
export const PLACES = {
  /** 跟着正在播放的画面：侧边栏的「视频」项与播放栏的视频键进同一个地点，从播放栏进的调用方自己指明 `drill` */
  video: { level: 1, subject: false },
  home: { level: 1, subject: false },
  /** 平台的公共推荐；没有在线音乐的来源时不能进 */
  discover: { level: 1, subject: false },
  /** 主体是看哪个来源的哪一类，见 `favoritesSubject`；换来源、换页签都新记一条，后退先回到上一个 */
  favorites: { level: 1, subject: true },
  /** 下载队列与记录；页签是页内状态，不进历史 */
  downloads: { level: 1, subject: false },
  /** 在线专辑、歌单（含榜单）或艺人的热门曲目；主体见 `onlineListSubject` */
  onlineList: { level: 2, subject: true },
  /** 在线艺人专辑页签里的一节（专辑、合集、参与的专辑）铺成的一张墙；主体见 `onlineAlbumsSubject` */
  onlineAlbums: { level: 2, subject: true },
  /** 平台搜索页的一个类别，从搜索下拉的「类别浏览」进；主体见 `categorySubject` */
  category: { level: 2, subject: true },
  channel: { level: 2, subject: true },
  recent: { level: 1, subject: false },
  /** 没有主体是艺人封面墙，有主体是那位艺人的详情页；主体是艺术家名，空串表示未填写 */
  artists: { level: 1, subject: true },
  albums: { level: 1, subject: false },
  /** 主体是专辑键：专辑名 + `\0` + 专辑艺术家（缺则艺术家），与宿主折叠专辑的键同构 */
  album: { level: 2, subject: true },
  /** 批量补全缺信息的专辑，从专辑页进 */
  albumBatch: { level: 2, subject: false },
  songs: { level: 1, subject: false },
  /** 一首曲目；主体见 `songSubject` */
  song: { level: 2, subject: true },
  /** 主体：单个流派是标签原值，`EMPTY_GENRE` 是没有流派的曲目，以它开头的其余主体是多选 */
  genres: { level: 1, subject: true },
  folders: { level: 1, subject: true },
  playlists: { level: 1, subject: false },
  /**
   * 主体是哪张列表。从侧边栏的列表项进是一级，从所有播放列表进是二级：
   * 表里记一级，从所有播放列表进的调用方自己指明 `drill`
   */
  playlist: { level: 1, subject: true },
  /** 主体是查询词，加上分类页签与范围，见 `searchSubject`；换页签新记一条，后退先回到上一个页签 */
  search: { level: 2, subject: true },
  /** 主体是此刻的分区名或子页名；换分区只改写当前这条记录，进子页才新记一条 */
  settings: { level: 1, subject: true },
  /** 从播放栏进，过渡按二级地点的深入 */
  nowPlaying: { level: 2, subject: false },
} as const satisfies Record<string, { level: 1 | 2; subject: boolean }>;

export type PlaceId = keyof typeof PLACES;

/** 历史里的一个地点：哪种页面，加上可选的主体 */
export interface Place {
  readonly id: PlaceId;
  readonly subject?: string;
}

/** 中央区里每种页面收到的参数：当前的地点 */
export interface PageProps {
  readonly place: Place;
}

/** 地点的名字：后退、前进键的悬停提示与占位页用它 */
export const PLACE_LABELS: Readonly<Record<PlaceId, MessageKey>> = {
  video: 'place.video',
  home: 'place.home',
  discover: 'place.discover',
  favorites: 'place.favorites',
  downloads: 'place.downloads',
  onlineList: 'place.onlineList',
  onlineAlbums: 'place.onlineAlbums',
  category: 'place.category',
  channel: 'place.channel',
  recent: 'place.recent',
  artists: 'place.artists',
  albums: 'place.albums',
  album: 'place.album',
  albumBatch: 'albumInfo.title',
  songs: 'place.songs',
  song: 'place.song',
  genres: 'place.genres',
  folders: 'place.folders',
  playlists: 'place.playlists',
  playlist: 'place.playlist',
  search: 'place.search',
  settings: 'place.settings',
  nowPlaying: 'place.nowPlaying',
};

/**
 * 未设置「启动时打开」时，冷启动落在此地点。没有可后退的记录时也回到此处。刷新时历史按刷新前的样子重建，不经启动落点
 */
export const START_PLACE: Place = { id: 'home' };

/**
 * 地点给人看的名字：后退、前进键的悬停提示与占位页用它。带主体的写主体（专辑写专辑名、列表写列表名、
 * 查询写查询词），其余写地点的名字。列表的主体是 GUID，名字按 `playlistName` 从此刻的清单里查，
 * 查不到（删了、还没读回）写地点名
 */
export function placeName(
  place: Place,
  t: Translate,
  playlistName: (guid: string) => string | undefined = () => undefined,
): string {
  const label = t(PLACE_LABELS[place.id]);
  const subject = place.subject ?? '';
  if (subject === '') return label;
  if (place.id === 'channel' || place.id === 'settings' || place.id === 'favorites') return label;
  if (place.id === 'genres' && !isPlainGenre(subject)) return label;
  if (place.id === 'playlist') return playlistName(subject) || label;
  if (place.id === 'onlineList') return readOnlineListSubject(subject)?.title || label;
  if (place.id === 'category') return readCategorySubject(subject)?.title || label;
  if (place.id === 'search') {
    const { text, category } = readSearchSubject(subject);
    return category === 'all'
      ? text
      : t('common.qualified', { name: text, note: t(SEARCH_CATEGORY_LABELS[category]) });
  }
  if (place.id === 'song') return readSongSubject(subject)?.title || label;
  if (place.id === 'onlineAlbums') {
    const wall = readOnlineAlbumsSubject(subject);
    return wall
      ? t('place.onlineAlbumsName', {
          artist: wall.name,
          section: t(WALL_SECTION_LABELS[wall.section]),
        })
      : label;
  }
  if (place.id === 'folders') {
    try {
      const address: unknown = JSON.parse(subject);
      if (!Array.isArray(address) || address.length !== 2) return label;
      const [root, path]: unknown[] = address;
      if (typeof root !== 'string' || typeof path !== 'string') return label;
      return (
        (path || root)
          .replace(/[/\\]+$/, '')
          .split(/[/\\]/)
          .at(-1) || label
      );
    } catch {
      return label;
    }
  }
  // 宿主规则的专辑键是专辑名 + `\0` + 专辑艺术家，取前半；按归并字符串归并的是 `\0` + 求出的值，取这个值
  if (place.id === 'album') {
    return (subject.startsWith('\0') ? subject.slice(1) : subject.split('\0')[0]) || label;
  }
  return subject;
}

/** 收藏页的分类，按页签的先后。`overview` 是资料库首页，只有收藏与资料库分开的平台才有 */
export const FAVORITE_TABS = ['overview', 'tracks', 'albums', 'artists', 'playlists'] as const;
export type FavoriteTab = (typeof FAVORITE_TABS)[number];

/** 收藏页看的是本地收藏，还是某个平台的账号 */
export type FavoriteSource = 'local' | MusicPlatform;
export const FAVORITE_SOURCES: readonly FavoriteSource[] = ['local', ...MUSIC_PLATFORMS];

/** 收藏页的主体：来源与分类 */
export interface FavoritesSubject {
  readonly source: FavoriteSource;
  readonly tab: FavoriteTab;
}

export const favoritesSubject = ({ source, tab }: FavoritesSubject): string =>
  [source, tab].join('\0');

/** 没有主体、或主体认不出时答 null，由页面取缺省的来源与页签 */
export function readFavoritesSubject(subject: string | undefined): FavoritesSubject | null {
  const [from, name, ...rest] = (subject ?? '').split('\0');
  const source = FAVORITE_SOURCES.find((item) => item === from);
  const tab = FAVORITE_TABS.find((item) => item === name);
  return source && tab && rest.length === 0 ? { source, tab } : null;
}

/** 搜索结果页的分类页签，按页签的先后 */
export const SEARCH_CATEGORIES = [
  'all',
  'artists',
  'albums',
  'tracks',
  'playlists',
  'mvs',
] as const;
export type SearchPageCategory = (typeof SEARCH_CATEGORIES)[number];

export const SEARCH_CATEGORY_LABELS = {
  all: 'search.all',
  artists: 'search.artists',
  albums: 'search.albums',
  tracks: 'search.tracks',
  playlists: 'online.playlists',
  mvs: 'online.mvs',
} as const satisfies Record<SearchPageCategory, MessageKey>;

/** 搜索结果页看哪里的结果：媒体库与当前在线平台都看，还是只看其中一边 */
export const SEARCH_RANGES = ['all', 'library', 'online'] as const;
export type SearchRange = (typeof SEARCH_RANGES)[number];

/** 搜索结果页的主体：查询词、分类页签与来源范围 */
export interface SearchSubject {
  readonly text: string;
  readonly category: SearchPageCategory;
  readonly scope: SearchRange;
}

/** 分类与范围都是「全部」时只写查询词，其余用 `\0` 隔开，依次是查询词、分类与范围 */
export function searchSubject({ text, category, scope }: SearchSubject): string {
  return category === 'all' && scope === 'all' ? text : [text, category, scope].join('\0');
}

export function readSearchSubject(subject: string): SearchSubject {
  const [text = '', category, scope] = subject.split('\0');
  return {
    text,
    category: SEARCH_CATEGORIES.find((item) => item === category) ?? 'all',
    scope: SEARCH_RANGES.find((item) => item === scope) ?? 'all',
  };
}

export interface LocalSongSubject {
  /** 曲目身份，分轨自带 `|subsong:N` */
  readonly handle: string;
  /** 读到标签之前与后退、前进的提示里写它 */
  readonly title: string;
}

export interface OnlineSongSubject {
  readonly ref: MusicRef;
  readonly title: string;
}

/** 单曲地点的主体：哪一首，加上进来时的曲名 */
export type SongSubject = LocalSongSubject | OnlineSongSubject;

export function songSubject(song: SongSubject): string {
  return JSON.stringify(
    'ref' in song ? [song.ref.platform, song.ref.id, song.title] : [song.handle, song.title],
  );
}

export function readSongSubject(subject: string): SongSubject | null {
  try {
    const value: unknown = JSON.parse(subject);
    if (!Array.isArray(value)) return null;
    if (value.length === 3) {
      const [platform, id, name]: unknown[] = value;
      const ref = readMusicRef({ platform, id });
      return ref && typeof name === 'string' ? { ref, title: name } : null;
    }
    if (value.length !== 2) return null;
    const [handle, title]: unknown[] = value;
    return typeof handle === 'string' && handle !== '' && typeof title === 'string'
      ? { handle, title }
      : null;
  } catch {
    return null;
  }
}

/** 在线列表地点的主体：哪个平台的哪张列表，加上进来时的名字 */
export interface OnlineListSubject {
  readonly kind: MusicListKind;
  readonly ref: MusicRef;
  /** 只给后退、前进的提示与占位用；换了名字算另一条历史，不影响取哪张列表 */
  readonly title: string;
  /** 第一次进来时要定位的曲目 ID，如视频所在合集里正在放的这一集；后退、前进回来时按离开时的位置 */
  readonly focus?: string;
  /** 从 Apple 账号的资料库打开的专辑：页面标出收了哪几首 */
  readonly library?: true;
}

export function onlineListSubject(list: OnlineListSubject): string {
  const base = [list.ref.platform, list.kind, list.ref.id, list.title];
  if (list.library) return JSON.stringify([...base, list.focus ?? null, true]);
  return JSON.stringify(list.focus ? [...base, list.focus] : base);
}

/** 主体来自历史与存下的播放来源，形状不对时答 null */
export function readOnlineListSubject(subject: string): OnlineListSubject | null {
  try {
    const value: unknown = JSON.parse(subject);
    if (!Array.isArray(value) || value.length < 4 || value.length > 6) return null;
    const [platform, kind, id, title, focus, library]: unknown[] = value;
    const ref = readMusicRef({ platform, id });
    const known = MUSIC_LIST_KINDS.find((item) => item === kind);
    if (!ref || !known || typeof title !== 'string') return null;
    if (value.length === 6 && library !== true) return null;
    const list = { kind: known, ref, title, ...(library ? { library: true as const } : {}) };
    if (focus === undefined || (library && focus === null)) return list;
    return typeof focus === 'string' && focus !== '' ? { ...list, focus } : null;
  } catch {
    return null;
  }
}

/** 类别地点的主体：平台的哪个类别，加上进来时的名字 */
export interface CategorySubject {
  readonly ref: MusicRef;
  readonly title: string;
}

export function categorySubject({ ref, title }: CategorySubject): string {
  return JSON.stringify([ref.platform, ref.id, title]);
}

/** 主体来自历史与存下的播放来源，形状不对时答 null */
export function readCategorySubject(subject: string): CategorySubject | null {
  try {
    const value: unknown = JSON.parse(subject);
    if (!Array.isArray(value) || value.length !== 3) return null;
    const [platform, id, title]: unknown[] = value;
    const ref = readMusicRef({ platform, id });
    return ref && typeof title === 'string' ? { ref, title } : null;
  } catch {
    return null;
  }
}

/** 艺人专辑墙能铺开的节：专辑、单曲与 EP、合集、参与的专辑，每节一个专用页 */
export const ALBUM_WALL_SECTIONS = ['albums', 'singles', 'compilations', 'featured'] as const;
export type AlbumWallSection = (typeof ALBUM_WALL_SECTIONS)[number];

const WALL_SECTION_LABELS = {
  albums: 'artistAlbums.tab.albums',
  singles: 'artistAlbums.tab.singles',
  compilations: 'artistAlbums.compilations',
  featured: 'artistAlbums.featured',
} as const satisfies Record<AlbumWallSection, MessageKey>;

/** 艺人专辑墙地点的主体：哪位艺人的哪一节，加上从概览带进来的查找词、排序与版本筛选 */
export interface OnlineAlbumsSubject {
  readonly ref: MusicRef;
  readonly section: AlbumWallSection;
  /** 艺人名：页头写它，联网搜专辑时拼进搜索词；换了名字算另一条历史，不影响取哪位艺人 */
  readonly name: string;
  readonly query: string;
  /** 排序字段的名字由专辑页签认，这里只存 */
  readonly sort: { readonly field: string; readonly descending: boolean };
  readonly versions: readonly MusicAlbumSubType[];
}

export function onlineAlbumsSubject(wall: OnlineAlbumsSubject): string {
  return JSON.stringify([
    wall.ref.platform,
    wall.ref.id,
    wall.section,
    wall.name,
    wall.query,
    wall.sort.field,
    wall.sort.descending,
    wall.versions,
  ]);
}

/** 主体来自历史，形状不对时答 null */
export function readOnlineAlbumsSubject(subject: string): OnlineAlbumsSubject | null {
  try {
    const value: unknown = JSON.parse(subject);
    if (!Array.isArray(value) || value.length !== 8) return null;
    const [platform, id, section, name, query, field, descending, versions]: unknown[] = value;
    const ref = readMusicRef({ platform, id });
    const known = ALBUM_WALL_SECTIONS.find((item) => item === section);
    if (
      !ref ||
      !known ||
      typeof name !== 'string' ||
      typeof query !== 'string' ||
      typeof field !== 'string' ||
      typeof descending !== 'boolean' ||
      !Array.isArray(versions)
    )
      return null;
    const kinds = MUSIC_ALBUM_SUBTYPES.filter((kind) => versions.includes(kind));
    if (kinds.length !== versions.length) return null;
    return { ref, section: known, name, query, sort: { field, descending }, versions: kinds };
  } catch {
    return null;
  }
}

/** 标签不能包含 NUL，保留此主体表示没有流派的曲目；以它开头的主体都是保留的（`\0[` 起头的是多选） */
export const EMPTY_GENRE = '\0';

/** 单个流派的页面主体就是标签原值；空串与保留前缀开头的不是单个流派 */
export function isPlainGenre(value: string): boolean {
  return value !== '' && !value.startsWith(EMPTY_GENRE);
}

export function samePlace(a: Place, b: Place): boolean {
  return a.id === b.id && (a.subject ?? null) === (b.subject ?? null);
}

/** 去一个地点时缺省的过渡：去一级地点是页面刷新，去二级地点是深入 */
export function defaultTransition(id: PlaceId): PageTransitionKind {
  return PLACES[id].level === 2 ? 'drill' : 'refresh';
}
