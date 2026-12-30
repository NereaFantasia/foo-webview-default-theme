import type { MusicAlbum, MusicArtist, MusicTrack } from '../../../server/musicObjects.ts';
import type { MusicSearchItems, MusicSearchKind } from '../../../server/musicProtocol.ts';
import { searchNameRank, wordsOf } from '../searchQuery.ts';

/** 含有全部查询词的曲目达到这个比例，才认为查询词是曲目的字段内容 */
const MATCHED_SHARE = 0.3;

const fold = (text: string) => text.normalize('NFKC').toLowerCase().replace(/['’‘]/g, '');

function fieldsOf(item: MusicTrack | MusicAlbum): string {
  return fold(
    [
      item.title,
      ...(item.aliases ?? []),
      ...item.artists.flatMap((artist) => [artist.name, ...(artist.aliases ?? [])]),
      ...('durationMs' in item ? [item.subtitle, item.album?.title] : []),
    ]
      .filter(Boolean)
      .join('\n'),
  );
}

/** 标题、别名、艺人与曲目的专辑名合起来是否含有全部查询词 */
export function matchesQuery(text: string, item: MusicTrack | MusicAlbum): boolean {
  const fields = fieldsOf(item);
  return wordsOf(fold(text)).every((word) => fields.includes(word));
}

/** 查询词里写着这个标题 */
export function mentionsTitle(text: string, { title }: MusicTrack | MusicAlbum): boolean {
  return fold(text).includes(fold(title));
}

/**
 * 平台会在搜索结果里插入推荐的曲目。曲名、别名、艺人与专辑名合起来不含全部查询词的曲目排到这一页末尾，
 * 其余保持平台的次序。按歌词、拼音或错别字查到的结果多数不含查询词，这时次序不变。艺人、专辑与歌单原样返回
 */
export function relevantFirst<T extends MusicSearchItems[MusicSearchKind]>(
  text: string,
  items: readonly T[],
): readonly T[] {
  const matched = new Set(items.filter((item) => 'durationMs' in item && matchesQuery(text, item)));
  if (matched.size < items.length * MATCHED_SHARE) return items;
  return [...matched, ...items.filter((item) => !matched.has(item))];
}

export type OnlineBest =
  | { readonly kind: 'artist'; readonly item: MusicArtist }
  | { readonly kind: 'track'; readonly item: MusicTrack }
  | { readonly kind: 'album'; readonly item: MusicAlbum };

/**
 * 在线结果的最佳匹配：艺人、曲目、专辑各取排在最前的一个，名字最贴近的胜出，同档依次优先艺人、曲目。
 * 流行歌多有同名的单曲专辑，所以曲目优先于专辑；按专辑名查时首条曲目与专辑不同名，仍是专辑胜出
 */
export function bestOnlineMatch(
  text: string,
  artists: readonly MusicArtist[],
  tracks: readonly MusicTrack[],
  albums: readonly MusicAlbum[],
): OnlineBest | null {
  const candidates: [OnlineBest, string][] = [];
  if (artists[0]) candidates.push([{ kind: 'artist', item: artists[0] }, artists[0].name]);
  if (tracks[0]) candidates.push([{ kind: 'track', item: tracks[0] }, tracks[0].title]);
  if (albums[0]) candidates.push([{ kind: 'album', item: albums[0] }, albums[0].title]);
  let best: OnlineBest | null = null;
  let rank = Infinity;
  for (const [candidate, name] of candidates) {
    const next = searchNameRank(name, text);
    if (next < rank) [best, rank] = [candidate, next];
  }
  return best;
}
