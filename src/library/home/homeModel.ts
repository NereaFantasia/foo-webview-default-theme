import type { LibraryTrack } from 'foo-webview-sdk';
import {
  albumKeyOf,
  groupedAlbumKeyOf,
  trackAlbumArtistOf,
  type Album,
  type AlbumGroups,
  type AlbumKey,
} from '../../host/libraryContract.ts';

export type HomeGemMode = 'forgotten' | 'unplayed';
/** 一首的播放统计；时间按 foo_playcount 的写法，没有时为空串或缺省 */
export interface HomeStatsRow {
  readonly added?: string;
  readonly lastPlayed?: string;
  readonly firstPlayed?: string;
  readonly playCount?: number;
  readonly rating?: number;
}

export interface HomeTrack {
  readonly track: LibraryTrack;
  /** 最近一次播放的时间，Unix 毫秒 */
  readonly playedAt: number;
}

export interface HomeRecentAlbum {
  readonly album: Album;
  /** 专辑里最近一次播放的时间，Unix 毫秒 */
  readonly playedAt: number;
}

/** 按累计播放次数排的一张榜 */
export interface HomeRank<T> {
  /** 次数最多的 `HOME_RANK_COUNT` 个，从高到低；没播放过的不在其中 */
  readonly top: readonly { readonly item: T; readonly plays: number }[];
  /** 播放过的条目总数 */
  readonly played: number;
}

export interface HomeArtistPlays {
  /** 专辑艺人署名，没有时取艺人 */
  readonly name: string;
  /** 这位艺人名下播放过的专辑数 */
  readonly albums: number;
  /** 其中播放最多的一张，头像取它的封面；专辑清单里没有时为 null */
  readonly cover: Album | null;
}

export interface HomeMostPlayed {
  readonly tracks: HomeRank<LibraryTrack>;
  readonly albums: HomeRank<Album>;
  readonly artists: HomeRank<HomeArtistPlays>;
  /** 全库累计播放次数 */
  readonly plays: number;
}

/** 今日精选从中挑的专辑 */
export interface HomePickPool {
  /** 最常播放的前几位艺人，各自名下除最常播放那张以外的专辑，按播放次数从少到多 */
  readonly artists: readonly (readonly Album[])[];
  /** 最后一次播放早于 26 周前的专辑 */
  readonly stale: readonly Album[];
  /** 读到了统计、一首都没播放过的专辑 */
  readonly unplayed: readonly Album[];
}

/** 往年的今天初听或加入媒体库的一张专辑 */
export interface HomeDayAlbum {
  readonly album: Album;
  readonly kind: 'played' | 'added';
  /** 那一次初听或加入的时刻，Unix 毫秒 */
  readonly at: number;
}

export interface HomeStatistics {
  /** 最近播放的一首 */
  readonly latest: HomeTrack | null;
  readonly recent: readonly HomeRecentAlbum[];
  readonly added: readonly Album[];
  readonly forgotten: readonly HomeTrack[];
  /** 添加后一次都没播放过的曲目数 */
  readonly unplayed: number;
  readonly mostPlayed: HomeMostPlayed;
  /** 最近 12 个自然月每月添加的曲目数，从早到晚，最后一项是本月 */
  readonly addedByMonth: readonly number[];
  /** 最近 30 天添加的曲目数 */
  readonly addedRecently: number;
  readonly pickPool: HomePickPool;
  /** 那年今日：年份近的在前，同一年里初听在前；最多 `HOME_ALBUM_COUNT` 张 */
  readonly onThisDay: readonly HomeDayAlbum[];
}

const EMPTY_RANK = { top: [], played: 0 };
export const EMPTY_HOME_STATISTICS: HomeStatistics = {
  latest: null,
  recent: [],
  added: [],
  forgotten: [],
  unplayed: 0,
  mostPlayed: { tracks: EMPTY_RANK, albums: EMPTY_RANK, artists: EMPTY_RANK, plays: 0 },
  addedByMonth: Array.from({ length: 12 }, () => 0),
  addedRecently: 0,
  pickPool: { artists: [], stale: [], unplayed: [] },
  onThisDay: [],
};
export const HOME_ALBUM_COUNT = 12;
export const HOME_RANK_COUNT = 10;
const MONTH_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
/** 重听遗珠一批的曲目数：三列，每列四行 */
export const HOME_TRACK_COUNT = 12;
const HALF_YEAR_MS = 26 * 7 * 24 * 60 * 60 * 1000;

/** 「YYYY-MM-DD HH:MM:SS」按本地时区换成 Unix 毫秒，没有时刻的取零点；不是这种写法的为 0 */
function timestamp(value: string | undefined): number {
  if (!value) return 0;
  const part = (from: number, to: number) => Number(value.slice(from, to));
  const day = [part(0, 4), part(5, 7) - 1, part(8, 10)] as const;
  const time = new Date(...day, part(11, 13), part(14, 16), part(17, 19)).getTime();
  return time > 0 ? time : 0;
}

/** 一行统计里的各个时刻，Unix 毫秒，没有时为 0 */
interface RowTimes {
  readonly playedAt: number;
  readonly firstPlayedAt: number;
  readonly addedAt: number;
}
const rowTimes = new WeakMap<HomeStatsRow, RowTimes>();

/** 统计刷新只换掉变化的几行，其余各行沿用上次解析的时刻 */
function timesOf(row: HomeStatsRow): RowTimes {
  let times = rowTimes.get(row);
  if (!times) {
    times = {
      playedAt: timestamp(row.lastPlayed),
      firstPlayedAt: timestamp(row.firstPlayed),
      addedAt: timestamp(row.added),
    };
    rowTimes.set(row, times);
  }
  return times;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const isLeapYear = (year: number) => year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);

/** 判断「YYYY-MM-DD …」是不是往年的今天。2 月 29 日的记录在平年的 2 月 28 日算 */
function onThisDayOf(now: number): (value: string | undefined) => boolean {
  const today = new Date(now);
  const year = today.getFullYear();
  const pad = (value: number) => String(value).padStart(2, '0');
  const days = [`${pad(today.getMonth() + 1)}-${pad(today.getDate())}`];
  if (days[0] === '02-28' && !isLeapYear(year)) days.push('02-29');
  return (value) =>
    value !== undefined &&
    days.some((day) => value.startsWith(day, 5)) &&
    Number(value.slice(0, 4)) < year;
}

/**
 * 距今多久的说法，如「昨天」「上周」「去年」：按隔了几个自然日取天、周、月、年里的一档
 * 时刻晚于现在的按今天算
 */
export function homeAgo(at: number, now: number, locale: string): string {
  const midnight = (time: number) => new Date(time).setHours(0, 0, 0, 0);
  const days = Math.max(0, Math.round((midnight(now) - midnight(at)) / DAY_MS));
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  if (days < 7) return format.format(-days, 'day');
  if (days < 30) return format.format(-Math.round(days / 7), 'week');
  if (days < 365) return format.format(-Math.round(days / 30), 'month');
  return format.format(-Math.floor(days / 365), 'year');
}

/** 按 `compare` 的次序取最前的 `count` 个，次序相同的先到的在前。整库条目只取前几名，不必全部排序 */
function firstBy<T>(items: Iterable<T>, compare: (a: T, b: T) => number, count: number): T[] {
  const top: T[] = [];
  for (const item of items) {
    let at = top.length;
    while (at > 0 && compare(item, top[at - 1]) < 0) at -= 1;
    if (at >= count) continue;
    top.splice(at, 0, item);
    if (top.length > count) top.pop();
  }
  return top;
}

export function homeGemQuery(mode: HomeGemMode): string {
  return mode === 'forgotten'
    ? '%rating% GREATER 3 AND %last_played% PRESENT AND NOT %last_played% DURING LAST 26 WEEKS'
    : '%added% PRESENT AND NOT %play_count% GREATER 0 AND NOT %last_played% PRESENT';
}

export function homeStatistics(
  albums: readonly Album[],
  tracks: readonly LibraryTrack[],
  /** 按曲目 handle 存的统计；没有的曲目当作没读到 */
  statistics: ReadonlyMap<string, HomeStatsRow>,
  groups: AlbumGroups | null,
  now = Date.now(),
): HomeStatistics {
  const recent = new Map<string, number>();
  const added = new Map<string, number>();
  const forgotten: HomeTrack[] = [];
  let unplayed = 0;
  const trackPlays: { item: LibraryTrack; plays: number }[] = [];
  const albumPlays = new Map<string, number>();
  const artistPlays = new Map<string, { plays: number; albums: Map<AlbumKey, number> }>();
  /** 读到了统计的专辑，各自的专辑艺人 */
  const albumArtists = new Map<AlbumKey, string>();
  const days = new Map<AlbumKey, Omit<HomeDayAlbum, 'album'>>();
  const isThisDay = onThisDayOf(now);
  const markDay = (key: AlbumKey, kind: HomeDayAlbum['kind'], at: number) => {
    const old = days.get(key);
    // 同时是初听与加入时取初听；同一种有几年时取最近的一年
    if (!old || (old.kind === kind ? at > old.at : kind === 'played')) days.set(key, { kind, at });
  };
  const addedByMonth = Array.from({ length: 12 }, () => 0);
  const today = new Date(now);
  const thisMonth = today.getFullYear() * 12 + today.getMonth();
  let addedRecently = 0;
  let plays = 0;
  let last: HomeTrack | null = null;
  for (const track of tracks) {
    const row = statistics.get(track.handle);
    if (!row) continue;
    const { playedAt, firstPlayedAt, addedAt } = timesOf(row);
    if (playedAt > (last?.playedAt ?? 0)) last = { track, playedAt };
    const key = groupedAlbumKeyOf(track, groups);
    if (key) {
      if (playedAt) recent.set(key, Math.max(recent.get(key) ?? 0, playedAt));
      if (addedAt) added.set(key, Math.max(added.get(key) ?? 0, addedAt));
      if (!albumArtists.has(key)) albumArtists.set(key, trackAlbumArtistOf(track).trim());
      if (firstPlayedAt && isThisDay(row.firstPlayed)) markDay(key, 'played', firstPlayedAt);
      if (addedAt && isThisDay(row.added)) markDay(key, 'added', addedAt);
    }
    if ((row.rating ?? track.rating) >= 4 && playedAt && playedAt < now - HALF_YEAR_MS)
      forgotten.push({ track, playedAt });
    if (addedAt && row.playCount === 0 && !playedAt) unplayed += 1;
    if (addedAt) {
      const month = Number(row.added?.slice(0, 4)) * 12 + Number(row.added?.slice(5, 7)) - 1;
      const monthsAgo = thisMonth - month;
      if (monthsAgo >= 0 && monthsAgo < 12)
        addedByMonth[11 - monthsAgo] = (addedByMonth[11 - monthsAgo] ?? 0) + 1;
      if (addedAt > now - MONTH_DAYS_MS && addedAt <= now) addedRecently += 1;
    }
    const count = row.playCount ?? 0;
    if (count <= 0) continue;
    plays += count;
    trackPlays.push({ item: track, plays: count });
    if (key) albumPlays.set(key, (albumPlays.get(key) ?? 0) + count);
    const artist = trackAlbumArtistOf(track).trim();
    if (!artist) continue;
    const entry = artistPlays.get(artist) ?? { plays: 0, albums: new Map<AlbumKey, number>() };
    entry.plays += count;
    if (key) entry.albums.set(key, (entry.albums.get(key) ?? 0) + count);
    artistPlays.set(artist, entry);
  }
  const latest = (times: ReadonlyMap<string, number>) =>
    firstBy(
      albums.filter((album) => times.has(albumKeyOf(album))),
      (a, b) =>
        (times.get(albumKeyOf(b)) ?? 0) - (times.get(albumKeyOf(a)) ?? 0) ||
        albumKeyOf(a).localeCompare(albumKeyOf(b)),
      HOME_ALBUM_COUNT,
    );
  const catalog = new Map(albums.map((album) => [albumKeyOf(album), album]));
  const favorite = (plays: ReadonlyMap<AlbumKey, number>): Album | null => {
    const [[key] = []] = firstBy(plays, (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]), 1);
    return (key !== undefined && catalog.get(key)) || null;
  };
  const rank = <T>(
    entries: { item: T; plays: number }[],
    tieBreak: (item: T) => string,
  ): HomeRank<T> => ({
    top: firstBy(
      entries,
      (a, b) => b.plays - a.plays || tieBreak(a.item).localeCompare(tieBreak(b.item)),
      HOME_RANK_COUNT,
    ),
    played: entries.length,
  });
  const artists = rank(
    [...artistPlays].map(([name, entry]) => ({
      item: { name, albums: entry.albums.size, cover: favorite(entry.albums) },
      plays: entry.plays,
    })),
    (artist) => artist.name,
  );
  const byArtist = new Map<string, AlbumKey[]>();
  for (const [key, name] of albumArtists) {
    const list = byArtist.get(name);
    if (list) list.push(key);
    else byArtist.set(name, [key]);
  }
  const yearOf = (at: number) => new Date(at).getFullYear();
  forgotten.sort((a, b) => a.playedAt - b.playedAt || a.track.handle.localeCompare(b.track.handle));
  return {
    latest: last,
    recent: latest(recent).map((album) => ({
      album,
      playedAt: recent.get(albumKeyOf(album)) ?? 0,
    })),
    added: latest(added),
    forgotten,
    unplayed,
    mostPlayed: {
      tracks: rank(trackPlays, (track) => track.handle),
      albums: rank(
        albums.flatMap((album) => {
          const count = albumPlays.get(albumKeyOf(album));
          return count ? [{ item: album, plays: count }] : [];
        }),
        albumKeyOf,
      ),
      artists,
      plays,
    },
    addedByMonth,
    addedRecently,
    pickPool: {
      artists: artists.top.map(({ item }) =>
        (byArtist.get(item.name) ?? [])
          .filter((key) => !item.cover || key !== albumKeyOf(item.cover))
          .sort((a, b) => (albumPlays.get(a) ?? 0) - (albumPlays.get(b) ?? 0) || a.localeCompare(b))
          .flatMap((key) => catalog.get(key) ?? []),
      ),
      stale: albums.filter((album) => {
        const at = recent.get(albumKeyOf(album));
        return at !== undefined && at < now - HALF_YEAR_MS;
      }),
      unplayed: albums.filter((album) => {
        const key = albumKeyOf(album);
        return albumArtists.has(key) && !recent.has(key) && !albumPlays.has(key);
      }),
    },
    onThisDay: [...days]
      .flatMap(([key, day]) => {
        const album = catalog.get(key);
        return album ? [{ album, ...day }] : [];
      })
      .sort(
        (a, b) =>
          yearOf(b.at) - yearOf(a.at) ||
          (a.kind === b.kind ? 0 : a.kind === 'played' ? -1 : 1) ||
          albumKeyOf(a.album).localeCompare(albumKeyOf(b.album)),
      )
      .slice(0, HOME_ALBUM_COUNT),
  };
}
