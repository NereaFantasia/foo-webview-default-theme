import { MUSIC_QUALITIES, type MusicQuality, type MusicTrack } from '../../server/musicObjects.ts';
import type { OnlineColumn, OnlineTrackSort } from '../search/online/onlineColumns.ts';
import { artistNames, bestQuality } from '../search/online/OnlineItems.tsx';

export type OnlineSortField = Exclude<OnlineColumn, 'cover' | 'menu' | 'favorite' | 'platform'>;

const LIST_FIELDS: readonly OnlineSortField[] = [
  'number',
  'title',
  'artist',
  'album',
  'quality',
  'duration',
];
const ALBUM_FIELDS = LIST_FIELDS.filter((field) => field !== 'album');

/** 工具行里可选的排序字段，专辑页不列「专辑」。第一项 `number` 是列表本来的顺序 */
export function onlineSortFields(kind: 'album' | 'list'): readonly OnlineSortField[] {
  return kind === 'album' ? ALBUM_FIELDS : LIST_FIELDS;
}

/** 各首能取到的最高音质都是同一档时答这一档；有一首不同或没列出音质就答 null */
export function commonQuality(tracks: readonly MusicTrack[]): MusicQuality | null {
  const first = tracks[0] ? bestQuality(tracks[0]) : null;
  return tracks.every((track) => bestQuality(track) === first) ? first : null;
}

/** 列表里每一首都是纯音乐；空列表答否 */
export function allInstrumental(tracks: readonly MusicTrack[]): boolean {
  return tracks.length > 0 && tracks.every((track) => track.instrumental === true);
}

/** 各首时长之和，秒；空列表或有一首时长不明时为 null */
export function totalSeconds(tracks: readonly MusicTrack[]): number | null {
  let total = 0;
  for (const track of tracks) {
    if (track.durationMs === null) return null;
    total += track.durationMs;
  }
  return tracks.length > 0 ? total / 1000 : null;
}

const discOf = (track: MusicTrack) => track.disc ?? 1;

/** 一共有几张碟；平台不报碟号时算一张 */
export const discCountOf = (tracks: readonly MusicTrack[]) => new Set(tracks.map(discOf)).size;

/** 各首在所在那张碟里的序号，从 1 起；只有一张碟时就是列表里的位置 */
export function discPositions(tracks: readonly MusicTrack[]): ReadonlyMap<MusicTrack, number> {
  const counts = new Map<number, number>();
  return new Map(
    tracks.map((track) => {
      const position = (counts.get(discOf(track)) ?? 0) + 1;
      counts.set(discOf(track), position);
      return [track, position];
    }),
  );
}

/** 按显示顺序分成一张张碟 */
export function discGroups(
  rows: readonly MusicTrack[],
): ReadonlyMap<number, readonly [MusicTrack, ...MusicTrack[]]> {
  const groups = new Map<number, [MusicTrack, ...MusicTrack[]]>();
  for (const track of rows) {
    const group = groups.get(discOf(track));
    if (group) group.push(track);
    else groups.set(discOf(track), [track]);
  }
  return groups;
}

/** 列表顺序升序是缺省，存成 null */
export function onlineSort(column: OnlineColumn, descending: boolean): OnlineTrackSort | null {
  return column === 'number' && !descending ? null : { column, descending };
}

/** 页内查找：不分大小写，按空白拆词，每个词都要出现在标题、别名、艺人或专辑里 */
function matches(words: readonly string[]) {
  return (track: MusicTrack) => {
    const text = [
      track.title,
      track.subtitle ?? '',
      ...(track.aliases ?? []),
      artistNames(track),
      track.album?.title ?? '',
    ]
      .join('\n')
      .toLocaleLowerCase();
    return words.every((word) => text.includes(word));
  };
}

/**
 * 页面上显示的曲目：先按查找筛，再按所选字段排；只排已取到的那些。值相同的保持列表顺序，没有音质、
 * 时长的排在升序的最前
 */
export function onlineListRows(
  tracks: readonly MusicTrack[],
  query: string,
  sort: OnlineTrackSort | null,
  collator: Intl.Collator,
): readonly MusicTrack[] {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const shown = words.length > 0 ? tracks.filter(matches(words)) : tracks;
  if (!sort) return shown;
  const position = new Map(tracks.map((track, index) => [track, index]));
  const at = (track: MusicTrack) => position.get(track) ?? 0;
  const compare = (a: MusicTrack, b: MusicTrack): number => {
    switch (sort.column) {
      case 'title':
        return collator.compare(a.title, b.title);
      case 'artist':
        return collator.compare(artistNames(a), artistNames(b));
      case 'album':
        return collator.compare(a.album?.title ?? '', b.album?.title ?? '');
      case 'quality': {
        const rank = (track: MusicTrack) => {
          const best = bestQuality(track);
          return best ? MUSIC_QUALITIES.indexOf(best) : -1;
        };
        return rank(a) - rank(b);
      }
      case 'duration':
        return (a.durationMs ?? -1) - (b.durationMs ?? -1);
      case 'number':
      case 'menu':
      case 'cover':
      case 'added':
      case 'favorite':
      case 'platform':
      default:
        return at(a) - at(b);
    }
  };
  const sign = sort.descending ? -1 : 1;
  return [...shown].sort((a, b) => sign * compare(a, b) || at(a) - at(b));
}

/** 打乱顺序的副本，随机播放用 */
export function shuffled<T>(items: readonly T[]): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[other]] = [copy[other] as T, copy[index] as T];
  }
  return copy;
}
