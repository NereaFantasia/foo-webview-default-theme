import { readList } from './musicDiscover.ts';
import {
  isInteger,
  isHttpUrl,
  isRecord,
  isText,
  readMotion,
  readMusicAlbum,
  readMusicPlaylist,
  readMusicRef,
  readMusicTrack,
  type MusicAlbum,
  type MusicMotion,
  type MusicPlaylist,
  type MusicRef,
  type MusicTrack,
} from './musicObjects.ts';

// 登录账号的个人推荐：没登录时包答 `authentication`，内容因账号而异

/**
 * `for-you` 为你推荐的卡，`album-picks` 推荐专辑，`style` 风格推荐，`radar` 雷达歌单，`artist-new` 关注艺人的新发行，
 * `shelves` 平台给这位用户编排的各组推荐，`recent` 云端最近播放，`radio` 私人 FM 一类电台的下一批曲目，`similar` 与一首曲目相似的曲目
 */
export const MUSIC_PERSONAL_KINDS = [
  'for-you',
  'album-picks',
  'style',
  'radar',
  'artist-new',
  'shelves',
  'recent',
  'radio',
  'similar',
] as const;
export type MusicPersonalKind = (typeof MUSIC_PERSONAL_KINDS)[number];

export interface MusicPersonalRequest {
  readonly kind: MusicPersonalKind;
  /** `similar` 是种子曲目在这个平台上的 ID，必给；`radio` 是电台 ID，省略时取平台的私人 FM；其余种类不给 */
  readonly seed?: string;
}

/** 每类一次最多回这么多项；风格推荐是曲目数，`shelves` 是组数 */
export const MUSIC_PERSONAL_LIMITS: Readonly<Record<MusicPersonalKind, number>> = {
  'for-you': 16,
  'album-picks': 20,
  style: 36,
  radar: 12,
  'artist-new': 14,
  shelves: 30,
  recent: 30,
  radio: 20,
  similar: 20,
};

/** 一张卡里最多带这么多首 */
export const MUSIC_CARD_TRACKS = 50;
/** `shelves` 的一组最多这么多项 */
export const MUSIC_SHELF_ITEMS = 20;

/** 为你推荐的一张卡 */
export type MusicForYouCard =
  /** 每日推荐，全部曲目按平台的次序 */
  | { readonly kind: 'daily'; readonly tracks: readonly MusicTrack[] }
  /** 私人 FM 一类一首接一首的电台：这一批曲目 */
  | { readonly kind: 'radio'; readonly tracks: readonly MusicTrack[] }
  /** 账号里收藏的歌曲，平台上是一张歌单 */
  | { readonly kind: 'liked'; readonly playlist: MusicPlaylist }
  /** 平台推荐的歌单；`reason` 是平台给的推荐语，没给时为 null。`artists` 是平台写的主要艺人，一行文字，没给时省略 */
  | {
      readonly kind: 'playlist';
      readonly playlist: MusicPlaylist;
      readonly reason: string | null;
      readonly artists?: string;
    }
  /** 平台推荐的专辑；`poster` 是平台给的 3:4 竖版海报，`posterMotion` 是它的动态图，没给时省略 */
  | {
      readonly kind: 'album';
      readonly album: MusicAlbum;
      readonly reason: string | null;
      readonly poster?: string;
      readonly posterMotion?: MusicMotion;
    }
  | { readonly kind: 'station'; readonly station: MusicStation; readonly reason: string | null };

/** 平台编好的电台：没有可打开的页面，只能播放，曲目用 `radio` 一批批取 */
export interface MusicStation {
  readonly kind: 'station';
  readonly ref: MusicRef;
  readonly title: string;
  readonly artwork: string | null;
  /** 方形动态封面，没给时省略 */
  readonly motion?: MusicMotion;
  /** 3:4 的竖版海报与它的动态图，没给时省略 */
  readonly poster?: string;
  readonly posterMotion?: MusicMotion;
}

export type MusicShelfItem =
  | { readonly kind: 'album'; readonly album: MusicAlbum }
  | { readonly kind: 'playlist'; readonly playlist: MusicPlaylist }
  | { readonly kind: 'station'; readonly station: MusicStation };

/** 平台给这位用户编排的一组推荐，如「某艺人的粉丝喜爱的内容」 */
export interface MusicShelf {
  readonly id: string;
  /** 平台按账号语言给的标题，原样显示 */
  readonly title: string;
  readonly items: readonly MusicShelfItem[];
  /** 按一张专辑推荐时有：那张专辑，与不含专辑名的标题，如「更多相似作品」 */
  readonly about?: { readonly label: string; readonly album: MusicAlbum };
  /** 平台把这一组画成带来由的大卡时有：`items` 里这些项的卡，次序相同 */
  readonly cards?: readonly MusicForYouCard[];
}

export interface MusicStyleTracks {
  /** 平台给的题目，如「猜你喜欢的「日文」好歌」；没给时为 null */
  readonly title: string | null;
  readonly tracks: readonly MusicTrack[];
}

export interface MusicRadar {
  /** `title` 是雷达名，如「私人雷达」 */
  readonly playlist: MusicPlaylist;
  /** 这位用户当天的文案；没有时为 null */
  readonly note: string | null;
}

/** 云端最近播放的一项 */
export type MusicRecentItem = (
  | { readonly kind: 'track'; readonly track: MusicTrack }
  | { readonly kind: 'album'; readonly album: MusicAlbum }
  | { readonly kind: 'playlist'; readonly playlist: MusicPlaylist }
) & {
  /** 最后播放的时刻，Unix 毫秒；平台只给先后次序时为 null */
  readonly playedAt: number | null;
};

export interface MusicPersonalResults {
  readonly 'for-you': readonly MusicForYouCard[];
  /** 平台的次序 */
  readonly 'album-picks': readonly MusicAlbum[];
  readonly style: MusicStyleTracks;
  readonly radar: readonly MusicRadar[];
  /** 发行时间从新到旧 */
  readonly 'artist-new': readonly MusicAlbum[];
  /** 平台的次序 */
  readonly shelves: readonly MusicShelf[];
  /** 最近播放的在前 */
  readonly recent: readonly MusicRecentItem[];
  /** 每次请求都是新的一批 */
  readonly radio: readonly MusicTrack[];
  readonly similar: readonly MusicTrack[];
}

/** 一组里的一项指向的对象 */
/** 一组推荐里的一项是哪张专辑、哪个歌单或哪个电台 */
export const shelfObject = (item: MusicShelfItem) =>
  item.kind === 'album' ? item.album : item.kind === 'playlist' ? item.playlist : item.station;
export const shelfRef = (item: MusicShelfItem): MusicRef => shelfObject(item).ref;

const isNote = (value: unknown): value is string | null => value === null || isText(value, 200);

function readStation(value: unknown): MusicStation | null {
  if (!isRecord(value)) return null;
  const ref = readMusicRef(value.ref);
  const { title, artwork, poster } = value;
  const motion = readMotion(value.motion);
  const posterMotion = readMotion(value.posterMotion);
  if (!ref || !isText(title) || !(artwork === null || isHttpUrl(artwork))) return null;
  return {
    kind: 'station',
    ref,
    title,
    artwork,
    ...(motion ? { motion } : {}),
    ...(isHttpUrl(poster) ? { poster } : {}),
    ...(posterMotion ? { posterMotion } : {}),
  };
}

function readTracks(value: unknown, limit: number): MusicTrack[] | null {
  return readList(value, readMusicTrack, (track) => track.ref, limit);
}

function readCard(value: unknown): MusicForYouCard | null {
  if (!isRecord(value)) return null;
  switch (value.kind) {
    case 'daily':
    case 'radio': {
      const tracks = readTracks(value.tracks, MUSIC_CARD_TRACKS);
      return tracks?.length ? { kind: value.kind, tracks } : null;
    }
    case 'liked': {
      const playlist = readMusicPlaylist(value.playlist);
      return playlist && { kind: 'liked', playlist };
    }
    case 'playlist': {
      const playlist = readMusicPlaylist(value.playlist);
      if (!playlist || !isNote(value.reason)) return null;
      const { artists } = value;
      return {
        kind: 'playlist',
        playlist,
        reason: value.reason,
        ...(isText(artists) ? { artists } : {}),
      };
    }
    case 'station': {
      const station = readStation(value.station);
      return station && isNote(value.reason)
        ? { kind: 'station', station, reason: value.reason }
        : null;
    }
    case 'album': {
      const album = readMusicAlbum(value.album);
      if (!album || !isNote(value.reason)) return null;
      const { poster } = value;
      if (poster !== undefined && !isHttpUrl(poster)) return null;
      const posterMotion = readMotion(value.posterMotion);
      return {
        kind: 'album',
        album,
        reason: value.reason,
        ...(poster ? { poster } : {}),
        ...(poster && posterMotion ? { posterMotion } : {}),
      };
    }
    default:
      return null;
  }
}

function readRecent(value: unknown): MusicRecentItem | null {
  if (!isRecord(value)) return null;
  const { playedAt } = value;
  if (playedAt !== null && !isInteger(playedAt, 1)) return null;
  switch (value.kind) {
    case 'track': {
      const track = readMusicTrack(value.track);
      return track && { kind: 'track', track, playedAt };
    }
    case 'album': {
      const album = readMusicAlbum(value.album);
      return album && { kind: 'album', album, playedAt };
    }
    case 'playlist': {
      const playlist = readMusicPlaylist(value.playlist);
      return playlist && { kind: 'playlist', playlist, playedAt };
    }
    default:
      return null;
  }
}

/** 曲目、专辑与歌单的 ID 各成一套，查重时带上种类 */
function recentKey(item: MusicRecentItem) {
  const { platform, id } =
    item.kind === 'track'
      ? item.track.ref
      : item.kind === 'album'
        ? item.album.ref
        : item.playlist.ref;
  return { platform, id: `${item.kind}:${id}` };
}

function readRadar(value: unknown): MusicRadar | null {
  if (!isRecord(value) || !isNote(value.note)) return null;
  const playlist = readMusicPlaylist(value.playlist);
  return playlist && { playlist, note: value.note };
}

export function readShelfItem(value: unknown): MusicShelfItem | null {
  if (!isRecord(value)) return null;
  const album = value.kind === 'album' ? readMusicAlbum(value.album) : null;
  if (album) return { kind: 'album', album };
  const playlist = value.kind === 'playlist' ? readMusicPlaylist(value.playlist) : null;
  if (playlist) return { kind: 'playlist', playlist };
  const station = value.kind === 'station' ? readStation(value.station) : null;
  return station && { kind: 'station', station };
}

/** 各组不重名；一组里同一对象不出现两次，不同的组可以有同一对象 */
function readShelves(value: unknown): MusicShelf[] | null {
  if (!Array.isArray(value) || value.length > MUSIC_PERSONAL_LIMITS.shelves) return null;
  const shelves: MusicShelf[] = [];
  for (const raw of value) {
    if (!isRecord(raw) || !isText(raw.id, 256) || !isText(raw.title, 200)) return null;
    const { id, title } = raw;
    const items = readList(raw.items, readShelfItem, shelfRef, MUSIC_SHELF_ITEMS);
    if (!items?.length || shelves.some((shelf) => shelf.id === id)) return null;
    const album = isRecord(raw.about) ? readMusicAlbum(raw.about.album) : null;
    const label = isRecord(raw.about) && isText(raw.about.label, 200) ? raw.about.label : null;
    const cards = readCards(raw.cards ?? []);
    if (!cards) return null;
    shelves.push({
      id,
      title,
      items,
      ...(album && label ? { about: { label, album } } : {}),
      ...(cards.length ? { cards } : {}),
    });
  }
  return shelves;
}

function readCards(value: unknown): MusicForYouCard[] | null {
  if (!Array.isArray(value) || value.length > MUSIC_PERSONAL_LIMITS['for-you']) return null;
  const cards: MusicForYouCard[] = [];
  for (const raw of value) {
    const card = readCard(raw);
    if (!card) return null;
    cards.push(card);
  }
  return cards;
}

const READERS: {
  readonly [K in MusicPersonalKind]: (value: unknown) => MusicPersonalResults[K] | null;
} = {
  'for-you': readCards,
  style: (value) => {
    if (!isRecord(value) || !isNote(value.title)) return null;
    const tracks = readTracks(value.tracks, MUSIC_PERSONAL_LIMITS.style);
    return tracks && { title: value.title, tracks };
  },
  radar: (value) =>
    readList(value, readRadar, (radar) => radar.playlist.ref, MUSIC_PERSONAL_LIMITS.radar),
  'album-picks': (value) =>
    readList(value, readMusicAlbum, (album) => album.ref, MUSIC_PERSONAL_LIMITS['album-picks']),
  'artist-new': (value) =>
    readList(value, readMusicAlbum, (album) => album.ref, MUSIC_PERSONAL_LIMITS['artist-new']),
  shelves: readShelves,
  recent: (value) => readList(value, readRecent, recentKey, MUSIC_PERSONAL_LIMITS.recent),
  radio: (value) => readTracks(value, MUSIC_PERSONAL_LIMITS.radio),
  similar: (value) => readTracks(value, MUSIC_PERSONAL_LIMITS.similar),
};

export function readMusicPersonal<K extends MusicPersonalKind>(
  value: unknown,
  kind: K,
): MusicPersonalResults[K] | null {
  return READERS[kind](value);
}
