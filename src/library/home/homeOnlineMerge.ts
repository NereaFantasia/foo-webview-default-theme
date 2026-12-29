import type { MusicChart } from '../../server/musicDiscover.ts';
import {
  playsDirectly,
  type MusicAlbum,
  type MusicPlatform,
  type MusicTrack,
} from '../../server/musicObjects.ts';
import {
  MUSIC_PERSONAL_LIMITS,
  type MusicRecentItem,
  type MusicStyleTracks,
} from '../../server/musicPersonal.ts';
import { sameAlbum, sameTrack } from '../../track/sameRecording.ts';
import { orderRecent } from './homeListened.ts';

// 全部平台时首页把各家的推荐合成一行。各参数里首选平台在最前，其余按平台的固定次序，一项是一家的结果。
// 同一首歌或同一张专辑优先留首选平台 `preferred` 的那份，它的曲目账号放不了时除外

/** 各家每次取一项轮流排：第一家第一项、第二家第一项……一家排完就跳过它 */
export function interleave<T>(lists: readonly (readonly T[])[]): T[] {
  const result: T[] = [];
  const longest = Math.max(0, ...lists.map((list) => list.length));
  for (let at = 0; at < longest; at++)
    for (const list of lists) {
      const item = list[at];
      if (item !== undefined) result.push(item);
    }
  return result;
}

type Preferred = MusicPlatform | null;

const favoredTrack = (track: MusicTrack, preferred: Preferred) =>
  track.ref.platform === preferred && playsDirectly(track);
const favorTracks = (preferred: Preferred) => (candidate: MusicTrack, kept: MusicTrack) =>
  favoredTrack(candidate, preferred) && !favoredTrack(kept, preferred);
const favorAlbums = (preferred: Preferred) => (candidate: MusicAlbum, kept: MusicAlbum) =>
  candidate.ref.platform === preferred && kept.ref.platform !== preferred;

/** 同一首歌留哪一家：首选平台优先，其次是标为免费的，平台标为不可用的排最后 */
const ACCESS_RANK = { free: 0, vip: 1, purchase: 1, unavailable: 2 } as const;
const rankOf = (track: MusicTrack, preferred: Preferred) =>
  favoredTrack(track, preferred) ? -1 : track.access ? ACCESS_RANK[track.access] : 1;

/** 几家轮流排，同一首或同一张只留一份：留先出现的那家，`better` 为真时换成后出现的那家 */
function mergeUnique<T>(
  lists: readonly (readonly T[])[],
  same: (a: T, b: T) => boolean,
  better: (candidate: T, kept: T) => boolean,
): T[] {
  const kept: T[] = [];
  for (const item of interleave(lists)) {
    const at = kept.findIndex((other) => same(other, item));
    const other = kept[at];
    if (other === undefined) kept.push(item);
    else if (better(item, other)) kept[at] = item;
  }
  return kept;
}

/** 按发行日从新到旧排，同一天的照轮流的次序；没有发行日的排在最后 */
function mergeByDate(
  lists: readonly (readonly MusicAlbum[])[],
  better: (candidate: MusicAlbum, kept: MusicAlbum) => boolean,
): MusicAlbum[] {
  return mergeUnique(lists, sameAlbum, better).sort((a, b) =>
    (b.releaseDate ?? '').localeCompare(a.releaseDate ?? ''),
  );
}

/** 新歌速递的合并：几家轮流排。网易云不给发行日，按日期排时它的歌都会落到最后 */
export function mergeTracks(
  lists: readonly (readonly MusicTrack[])[],
  preferred: Preferred = null,
): MusicTrack[] {
  return mergeUnique(
    lists,
    sameTrack,
    (candidate, kept) => rankOf(candidate, preferred) < rankOf(kept, preferred),
  );
}

/** 最新发布的合并 */
export function mergeAlbums(
  lists: readonly (readonly MusicAlbum[])[],
  preferred: Preferred = null,
): MusicAlbum[] {
  return mergeByDate(lists, favorAlbums(preferred));
}

/** 关注艺人的新发行一行最多的张数 */
const ARTIST_NEW_COUNT = 14;
/** 全部平台时风格推荐与因为你听了一行最多的首数 */
const STYLE_COUNT = 24;

/** 关注艺人的新发行的合并：同一张在首选平台没有时，留发行早的那家，同一天留平台次序在前的 */
export function mergeArtistNew(
  lists: readonly (readonly MusicAlbum[])[],
  preferred: Preferred = null,
): MusicAlbum[] {
  const favors = favorAlbums(preferred);
  return mergeByDate(
    lists,
    (candidate, kept) =>
      favors(candidate, kept) ||
      (!favors(kept, candidate) &&
        candidate.releaseDate !== null &&
        (kept.releaseDate ?? '9') > candidate.releaseDate),
  ).slice(0, ARTIST_NEW_COUNT);
}

/** 推荐专辑的合并：各家轮流排，同一张只留一份 */
export function mergeAlbumPicks(
  lists: readonly (readonly MusicAlbum[])[],
  preferred: Preferred = null,
): MusicAlbum[] {
  return mergeUnique(lists, sameAlbum, favorAlbums(preferred));
}

/** 风格推荐的合并：只有一家时照这一家出，带平台给的题目；几家时曲目轮流排、同一首只留一份，不写题目 */
export function mergeStyle(
  lists: readonly MusicStyleTracks[],
  preferred: Preferred = null,
): MusicStyleTracks {
  const [only] = lists;
  if (only && lists.length === 1) return only;
  const tracks = mergeUnique(
    lists.map((list) => list.tracks),
    sameTrack,
    favorTracks(preferred),
  );
  return { title: null, tracks: tracks.slice(0, STYLE_COUNT) };
}

/** 因为你听了的合并：几家轮流排，同一首只留一份，去掉种子自己 */
export function mergeSimilar(
  lists: readonly (readonly MusicTrack[])[],
  isSeed: (track: MusicTrack) => boolean,
  preferred: Preferred = null,
): MusicTrack[] {
  return mergeUnique(
    lists.map((list) => list.filter((track) => !isSeed(track))),
    sameTrack,
    favorTracks(preferred),
  ).slice(0, STYLE_COUNT);
}

/** 最近播放里的专辑与歌单 */
type RecentObject = Extract<MusicRecentItem, { readonly kind: 'album' | 'playlist' }>;

/**
 * 最近播放的合并：只留专辑与歌单。给时刻的几家按时刻排，只给次序的插在它们之间。
 * 几家合起来最多留一家能给的条数
 */
export function mergeRecentPlayed(lists: readonly (readonly MusicRecentItem[])[]): RecentObject[] {
  const objects = lists.map((list) => list.filter((item) => item.kind !== 'track'));
  const untimed = (list: readonly RecentObject[]) => list.some((item) => item.playedAt === null);
  const timed = objects
    .filter((list) => !untimed(list))
    .flat()
    .sort((a, b) => (b.playedAt ?? 0) - (a.playedAt ?? 0));
  return orderRecent(timed, objects.filter(untimed).flat()).slice(0, MUSIC_PERSONAL_LIMITS.recent);
}

/** 各家排在最前的几张榜：热歌、飙升、新歌，三家的次序相同 */
const LEADING_CHARTS = 3;

/** 榜单不合并：各家的前三张按种类交错排在前面，之后是各家其余的榜，照原来的次序 */
export function mergeCharts(lists: readonly (readonly MusicChart[])[]): MusicChart[] {
  return [
    ...interleave(lists.map((list) => list.slice(0, LEADING_CHARTS))),
    ...lists.flatMap((list) => list.slice(LEADING_CHARTS)),
  ];
}
