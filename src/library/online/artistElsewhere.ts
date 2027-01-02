import type { ElsewhereService } from '../../playback/elsewhere.ts';
import type { MusicClient } from '../../playback/musicClient.ts';
import type {
  MusicAlbum,
  MusicArtist,
  MusicPlatform,
  MusicTrack,
} from '../../server/musicObjects.ts';
import {
  differInScript,
  isPressing,
  namesOf,
  readRelease,
  readReleases,
  releaseLikeness,
  sameAlbumTitle,
  sameTitle,
  sameWork,
  shareArtist,
  titleLikeness,
  translatedWork,
  type ReleaseTitle,
} from '../../track/sameRecording.ts';
import { isFeatured } from './artistReleases.ts';

/** 本名与别名一共用几个去找 */
const NAMES = 3;
/** 每个名字最多看几位同名的艺人 */
const NAMESAKES = 2;
/** 至少有这么多首热门歌曲或这么多张专辑相同，才认定是同一位艺人 */
const SHARED = 2;
/** 专辑最多取几页，再多的不补 */
const PAGES = 6;
/** 同一张专辑在各平台的发行日最多差几天；标题一边是外文名、一边是本名时放宽 */
const RELEASE_SLACK_DAYS = 3;
const TRANSLATED_SLACK_DAYS = 10;
/** 比曲目时每家最多取几张专辑的名单，两边合计；再多的拿不准，不补 */
const SONG_LISTS = 40;
/** 署名超过这么多人的专辑算合辑 */
const COMPILED = 3;
/**
 * 同一首歌在两个平台的专辑里时长最多差这么多，毫秒。QQ 音乐把时长进到整秒，会多出一秒多；只有一两首的碰巧
 * 一样长的多，收紧到刚好容得下
 */
const LENGTH_SLACK_MS = 1500;
const SINGLE_SLACK_MS = 1200;
/** 按次序比时长时，较短的那份至少有这么多对得上才算同一张 */
const ALIGNED_SHARE = 0.7;

type ArtistClient = Pick<MusicClient, 'list' | 'artistAlbums'>;

/** 两份专辑名单里有几张对得上，可以认定是同一位艺人 */
export const sharesAlbums = (a: readonly MusicAlbum[], b: readonly MusicAlbum[]) =>
  b.filter((album) => a.some((other) => sameAlbumTitle(other, album))).length >= SHARED;

/** 要认的艺人与他在当前平台的作品 */
export interface KnownArtist extends Pick<MusicArtist, 'name' | 'aliases'> {
  readonly tracks: readonly MusicTrack[];
  readonly albums: readonly MusicAlbum[];
}

export interface FoundArtist {
  readonly artist: MusicArtist;
  /** 他在那个平台的热门歌曲，次序是名次 */
  readonly tracks: readonly MusicTrack[];
}

/**
 * 在 `platform` 上找同一位艺人：名字或别名相同，并且有几首热门歌曲或几张专辑对得上。认不出时为 null。
 * `artists` 按名字查那个平台的艺人，见 `ElsewhereService`
 */
export async function findArtist(
  client: ArtistClient,
  artists: ElsewhereService['artists'],
  platform: MusicPlatform,
  known: KnownArtist,
  signal: AbortSignal,
): Promise<FoundArtist | null> {
  const namesakes = new Map<string, MusicArtist>();
  for (const name of [known.name, ...(known.aliases ?? [])].slice(0, NAMES))
    for (const artist of (await artists(name, platform)).slice(0, NAMESAKES))
      namesakes.set(artist.ref.id, artist);
  signal.throwIfAborted();
  for (const artist of namesakes.values()) {
    const { ref } = artist;
    const { items: tracks } = await client.list({ kind: 'artist', ref, cursor: null }, { signal });
    const songs = tracks.filter((track) => known.tracks.some((own) => sameWork(own, track)));
    if (songs.length >= SHARED) return { artist, tracks };
    if (!known.albums.length) continue;
    const { items: albums } = await client.artistAlbums({ ref, cursor: null }, { signal });
    if (sharesAlbums(known.albums, albums)) return { artist, tracks };
  }
  return null;
}

/** 艺人的全部专辑，含参与的；页数太多时为 null */
export async function allAlbums(
  client: Pick<MusicClient, 'artistAlbums'>,
  { ref }: Pick<MusicArtist, 'ref'>,
  signal: AbortSignal,
): Promise<readonly MusicAlbum[] | null> {
  const albums: MusicAlbum[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < PAGES; page += 1) {
    const { items, nextCursor } = await client.artistAlbums({ ref, cursor }, { signal });
    albums.push(...items);
    if (nextCursor === null) return albums;
    cursor = nextCursor;
  }
  return null;
}

/** 逐对比名单时同一张要问几百次，算过的留着 */
const days = new WeakMap<MusicAlbum, number>();
/** 发行日，从 1970 年起的天数；没有时为 `NaN` */
function dayOf(album: MusicAlbum): number {
  const day = days.get(album) ?? Date.parse(album.releaseDate ?? '') / 86_400_000;
  days.set(album, day);
  return day;
}

/** 两张专辑的发行日差几天，有一边没给时为 `Infinity` */
function daysApart(a: MusicAlbum, b: MusicAlbum): number {
  const gap = Math.abs(dayOf(a) - dayOf(b));
  return Number.isNaN(gap) ? Infinity : gap;
}

/** 两个都是中文标题、相同的字不到一半：不会是同一个名字的两种写法。日文与韩文标题可能是另一边的译名 */
function unrelated({ core: a }: ReleaseTitle, { core: b }: ReleaseTitle): boolean {
  if (/[\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/u.test(a + b)) return false;
  const [left, right] = [a, b].map((title) => new Set(title.match(/\p{sc=Han}/gu)));
  const shared = [...left!].filter((char) => right!.has(char)).length;
  return shared * 2 < Math.min(left!.size, right!.size);
}

/** 标题相似的两张，不用比曲目就能断定是同一张：曲数相同，发行日也相近 */
function surelySame(a: MusicAlbum, b: MusicAlbum): boolean {
  if (a.trackCount === null || a.trackCount !== b.trackCount) return false;
  // 曲数少的碰巧相同的多，日期要求得严一些
  return daysApart(a, b) <= (a.trackCount >= 4 ? 60 : 10);
}

/**
 * 同一位艺人在两个平台的专辑名单，答 `theirs` 里的一张在 `own` 里的情形：有这一张，或它的歌收在别的专辑里时
 * 为 null；没有时列出 `own` 里可能是它另一种写法的几张，一张都没列就是确实没有。
 * `known.tracks` 是当前平台的热门歌曲，专辑名单不全时靠它们补上
 */
export function compareAlbums(
  own: readonly MusicAlbum[],
  theirs: readonly MusicAlbum[],
  known: Pick<KnownArtist, 'name' | 'aliases' | 'tracks'>,
): (album: MusicAlbum) => readonly MusicAlbum[] | null {
  const names = namesOf([known]);
  const read = (title: string) => readRelease(title, names);
  const titles = new Map<MusicAlbum, readonly ReleaseTitle[]>();
  const titlesOf = (album: MusicAlbum) => {
    const read = titles.get(album) ?? readReleases(album, names);
    titles.set(album, read);
    return read;
  };
  const likeness = (a: MusicAlbum, b: MusicAlbum) => releaseLikeness(titlesOf(a), titlesOf(b));
  /** 可能是本名与译名：标题一边全是拉丁字母、另一边不是，版本相同，发行日相近 */
  const translated = (a: MusicAlbum, b: MusicAlbum) => {
    const [left, right] = [titlesOf(a)[0]!, titlesOf(b)[0]!];
    return (
      daysApart(a, b) <= TRANSLATED_SLACK_DAYS &&
      left.versions === right.versions &&
      differInScript([left.core], [right.core])
    );
  };
  const same = (a: MusicAlbum, b: MusicAlbum) => {
    const like = likeness(a, b);
    if (like === 1) return true;
    return surelySame(a, b) && (like >= 0.3 || ((a.trackCount ?? 0) >= 4 && translated(a, b)));
  };
  const unmatched = new Set(own.filter((album) => !theirs.some((other) => same(album, other))));
  // 收着几首主打歌的单曲，标题用斜杠列出各首
  const sidesOf = ({ title }: MusicAlbum) => title.split('/').map(read);
  const sides = own.filter(({ title }) => title.includes('/')).flatMap(sidesOf);
  const hotAlbums = known.tracks.flatMap(({ album }) => (album ? [read(album.title)] : []));
  const listed = (title: ReleaseTitle, list: readonly ReleaseTitle[]) =>
    list.some((other) => titleLikeness(title, other) === 1);

  return (album) => {
    const single = album.trackCount === null ? album.kind === 'single' : album.trackCount <= 2;
    if (
      own.some((other) => same(other, album)) ||
      titlesOf(album).some((title) => listed(title, hotAlbums)) ||
      ((single || album.title.includes('/')) &&
        sidesOf(album).every((side) => listed(side, sides))) ||
      (single && known.tracks.some((track) => sameTitle(track, album)))
    )
      return null;
    return own.filter((other) => {
      // 两边的专辑都可能列两遍，已和别的对上的，曲数不同时才排除
      const countsDiffer =
        other.trackCount !== null &&
        album.trackCount !== null &&
        other.trackCount !== album.trackCount;
      return daysApart(other, album) <= RELEASE_SLACK_DAYS || translated(other, album)
        ? (unmatched.has(other) || !countsDiffer) &&
            !unrelated(titlesOf(other)[0]!, titlesOf(album)[0]!)
        : likeness(other, album) >= 0.4;
    });
  };
}

/** 两份曲目按次序比时长，最多有几首一样长 */
function alignedLengths(
  a: readonly MusicTrack[],
  b: readonly MusicTrack[],
  slackMs: number,
): number {
  let row = new Array<number>(b.length + 1).fill(0);
  for (const { durationMs: left } of a) {
    const next = [0];
    for (const [at, { durationMs: right }] of b.entries()) {
      const close = left !== null && right !== null && Math.abs(left - right) <= slackMs;
      next.push(close ? row[at]! + 1 : Math.max(next[at]!, row[at + 1]!));
    }
    row = next;
  }
  return row[b.length]!;
}

/**
 * 两份曲目名单是同一张专辑：一半以上的曲目相同；曲名全是译名时认不出曲目，改为按次序比时长。
 * 有一边只有一两首、两边首数又不同时，碰巧一样长的多，不比时长
 */
function sameSongs(a: readonly MusicTrack[], b: readonly MusicTrack[]): boolean {
  const shorter = Math.min(a.length, b.length);
  const few = shorter <= 2;
  const shared = b.filter((track) =>
    a.some(
      (other) => sameWork(other, track) || (few && translatedWork(other, track, SINGLE_SLACK_MS)),
    ),
  );
  if (shared.length * 2 >= shorter) return true;
  if (few && a.length !== b.length) return false;
  return alignedLengths(a, b, few ? SINGLE_SLACK_MS : LENGTH_SLACK_MS) >= shorter * ALIGNED_SHARE;
}

/** 算在别人名下的专辑：第一位署名不是这位艺人，或者是许多人的合辑。各平台把它们归在不同的名下 */
export function creditedElsewhere(album: MusicAlbum, artist: MusicArtist): boolean {
  const [lead] = album.artists;
  if (album.artists.length > COMPILED || isFeatured(album, artist.ref)) return true;
  // QQ 音乐的专辑名单只给名字，没有 ID
  return !!lead && !lead.ref && !shareArtist([artist], [lead]);
}

/**
 * 同一位艺人在别的平台上多出的专辑，不含参与的、多人的合辑与黑胶版，次序不变；`own` 是当前平台的全部专辑。
 * 可能是另一种写法的比曲目名单。拿不准的不补
 */
export async function extraAlbums(
  client: ArtistClient,
  own: readonly MusicAlbum[],
  known: Pick<KnownArtist, 'name' | 'aliases' | 'tracks'>,
  artist: MusicArtist,
  signal: AbortSignal,
): Promise<readonly MusicAlbum[]> {
  const theirs = await allAlbums(client, artist, signal);
  if (!theirs) return [];
  const aliases = [...(known.aliases ?? []), artist.name, ...(artist.aliases ?? [])];
  const lookAlikes = compareAlbums(own, theirs, { ...known, aliases });
  const lists = new Map<MusicAlbum, Promise<readonly MusicTrack[]>>();
  const songsOf = (album: MusicAlbum) => {
    const { ref } = album;
    const list =
      lists.get(album) ??
      client.list({ kind: 'album', ref, cursor: null }, { signal }).then(({ items }) => items);
    lists.set(album, list);
    return list;
  };

  async function lacks(album: MusicAlbum): Promise<boolean> {
    const alike = lookAlikes(album);
    if (!alike) return false;
    for (const other of alike) {
      if (lists.size >= SONG_LISTS && !(lists.has(other) && lists.has(album))) return false;
      const [left, right] = await Promise.all([songsOf(other), songsOf(album)]);
      if (sameSongs(left, right)) return false;
    }
    return true;
  }

  const extra: MusicAlbum[] = [];
  for (const album of theirs) {
    if (creditedElsewhere(album, artist) || isPressing(album)) continue;
    // 名单取不到就拿不准
    const lacking = await lacks(album).catch(() => {
      signal.throwIfAborted();
      return false;
    });
    if (lacking) extra.push(album);
  }
  return extra;
}
