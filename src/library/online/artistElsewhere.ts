import type { ElsewhereService } from '../../playback/elsewhere.ts';
import type { MusicClient } from '../../playback/musicClient.ts';
import type {
  MusicAlbum,
  MusicArtist,
  MusicPlatform,
  MusicTrack,
} from '../../server/musicObjects.ts';
import { isPressing, likeAlbumTitle, sameAlbumTitle, sameWork } from '../../track/sameRecording.ts';
import { isFeatured } from './artistReleases.ts';

/** 本名与别名一共用几个去找 */
const NAMES = 3;
/** 每个名字最多看几位同名的艺人 */
const NAMESAKES = 2;
/** 至少有这么多首热门歌曲或这么多张专辑相同，才认定是同一位艺人 */
const SHARED = 2;
/** 专辑最多取几页，再多的不补 */
const PAGES = 6;
/** 同一张专辑在各平台的发行日最多差几天 */
const RELEASE_SLACK_DAYS = 3;
/** 最多比几次曲目名单，每次要取两张专辑；超出的拿不准，不补 */
const COMPARISONS = 12;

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

const dayOf = ({ releaseDate }: MusicAlbum) =>
  releaseDate === null ? null : Date.parse(releaseDate) / 86_400_000;

function releasedTogether(a: MusicAlbum, b: MusicAlbum): boolean {
  const [left, right] = [dayOf(a), dayOf(b)];
  return left !== null && right !== null && Math.abs(left - right) <= RELEASE_SLACK_DAYS;
}

/**
 * 同一位艺人在两个平台的专辑名单，答 `theirs` 里的一张在 `own` 里的情形：有这一张时为 null；没有时列出
 * `own` 里可能是它另一种写法的几张，即发行日相近、又没有和 `theirs` 的别的专辑对上的。一张都没列就是确实没有
 */
export function compareAlbums(
  own: readonly MusicAlbum[],
  theirs: readonly MusicAlbum[],
): (album: MusicAlbum) => readonly MusicAlbum[] | null {
  const unmatched = own.filter((album) => !theirs.some((other) => likeAlbumTitle(album, other)));
  return (album) =>
    own.some((other) => likeAlbumTitle(other, album))
      ? null
      : unmatched.filter((other) => releasedTogether(other, album));
}

/**
 * 同一位艺人在别的平台上多出的专辑，不含参与的与黑胶版，次序不变；`own` 是当前平台的全部专辑。标题对不上、
 * 发行日又相近的多半是另一种写法，比曲目名单，有一半以上相同就算同一张。拿不准的不补
 */
export async function extraAlbums(
  client: ArtistClient,
  own: readonly MusicAlbum[],
  artist: MusicArtist,
  signal: AbortSignal,
): Promise<readonly MusicAlbum[]> {
  const theirs = await allAlbums(client, artist, signal);
  if (!theirs) return [];
  const lookAlikes = compareAlbums(own, theirs);
  const songsOf = async ({ ref }: MusicAlbum) =>
    (await client.list({ kind: 'album', ref, cursor: null }, { signal })).items;
  let comparisons = COMPARISONS;

  async function lacks(album: MusicAlbum): Promise<boolean> {
    const alike = lookAlikes(album);
    if (!alike) return false;
    for (const other of alike) {
      if (comparisons <= 0) return false;
      comparisons -= 1;
      const [left, right] = await Promise.all([songsOf(other), songsOf(album)]);
      const shared = right.filter((track) => left.some((item) => sameWork(item, track)));
      if (shared.length * 2 >= Math.min(left.length, right.length)) return false;
    }
    return true;
  }

  const extra: MusicAlbum[] = [];
  for (const album of theirs) {
    if (isFeatured(album, artist.ref) || isPressing(album)) continue;
    // 名单取不到就拿不准
    const lacking = await lacks(album).catch(() => {
      signal.throwIfAborted();
      return false;
    });
    if (lacking) extra.push(album);
  }
  return extra;
}
