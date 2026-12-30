import { sameTitle } from '../../track/sameRecording.ts';

/** 媒体库里的一首 */
export interface LocalSong {
  readonly title: string;
  readonly seconds: number;
}

/** 目录里的一首 */
export interface CatalogSong {
  readonly title: string;
  readonly aliases?: readonly string[];
  readonly durationMs: number | null;
  /** 在所在碟里是第几首，从 1 起 */
  readonly number: number;
}

/** 媒体库各首对应目录里的第几首，从 0 起；没有对应的为 null */
export type SongMatches = readonly (number | null)[];

/** 同一录音在各处的时长最多相差这么多，毫秒 */
const DURATION_SLACK_MS = 3000;
/** 不到这么多首的专辑只看曲名容易认错，还要核对时长 */
const FEW_SONGS = 3;

type Titled = Pick<CatalogSong, 'title' | 'aliases'>;

/** 平台会把演唱者写在曲名前面，如「NAGI☆ - Intertwined infinite」 */
const withoutPerformer = (title: string) => title.replace(/^.+?\s-\s(?=\S)/, '');

/** 曲名的几种写法，任一种相同就算同名 */
const spellings = (song: Titled): readonly Titled[] => {
  const bare = withoutPerformer(song.title);
  return bare === song.title ? [song] : [song, { title: bare }];
};

/** 逐首按曲名找对应的一首，每首只用一次。同名的有几首时，先取位置相同的 */
export function matchSongs(
  local: readonly LocalSong[],
  catalog: readonly CatalogSong[],
): SongMatches {
  const ours = local.map(spellings);
  const theirs = catalog.map(spellings);
  const used = new Set<number>();
  const same = (mine: number, other: number) =>
    !used.has(other) && !!ours[mine]?.some((a) => theirs[other]?.some((b) => sameTitle(a, b)));
  const take = (at: number | null) => {
    if (at !== null) used.add(at);
    return at;
  };
  const placed = local.map((_, at) => take(same(at, at) ? at : null));
  return placed.map((found, at) => {
    if (found !== null) return found;
    const other = catalog.findIndex((_, index) => same(at, index));
    return take(other < 0 ? null : other);
  });
}

export const matchedCount = (matches: SongMatches) => matches.filter((at) => at !== null).length;

/**
 * 是不是同一张专辑：至少一半的曲名有对应。目录里多出的曲目不算不同，配信版常有附加曲。
 * 曲目很少时要求全部对应，而且时长相近
 */
export function isSameRelease(
  local: readonly LocalSong[],
  catalog: readonly CatalogSong[],
  matches: SongMatches,
): boolean {
  const count = matchedCount(matches);
  if (count === 0) return false;
  if (local.length >= FEW_SONGS) return count * 2 >= local.length;
  return local.every((song, at) => {
    const index = matches[at] ?? null;
    if (index === null) return false;
    const other = catalog[index]?.durationMs ?? null;
    return other === null || Math.abs(song.seconds * 1000 - other) < DURATION_SLACK_MS;
  });
}

/** 分碟的专辑名末尾常写着碟号，平台上没有 */
const DISC_SUFFIX = /[\s\-–—([【]*\b(?:disc|disk|cd)\s*\.?\s*\d+\s*[)\]】]*\s*$/i;

const VERSION_NOTE =
  /[(（[［【][^()（）[\]［］【】]*(?:版|盤|盘|edition|remaster|reissue|deluxe|version|anniversary)[^()（）[\]［］【】]*[)）\]］】]\s*$/i;

/** 目录里的专辑名末尾注明了版本（如「(配信版)」）而本地没有：曲目相同，发行日期与厂牌却可能不同 */
export const isOtherVersion = (mine: string, theirs: string) =>
  VERSION_NOTE.test(theirs) && !VERSION_NOTE.test(mine);

/** 依次试的搜索词：专辑名加艺人，再只用专辑名 */
export function albumQueries(title: string, artist: string): readonly string[] {
  const name = title.replace(DISC_SUFFIX, '').trim() || title.trim();
  return [...new Set([`${name} ${artist}`.trim(), name])].filter(Boolean);
}
