import { readOnlineListSubject, type OnlineListSubject } from '../../nav/places.ts';
import type { ListenEntry } from '../../server/listenHistoryProtocol.ts';
import type {
  MusicAlbum,
  MusicPlatform,
  MusicPlaylist,
  MusicRef,
  MusicTrack,
} from '../../server/musicObjects.ts';
import type { MusicRecentItem } from '../../server/musicPersonal.ts';

// 接着听里的在线条目，来自本机收听记录里经主题播放的曲目，与各家的云端最近播放（只记官方客户端里的播放）

/** 收听记录读最近这么多条在线播放；连着听一张专辑或歌单的几首归并成一项 */
export const HOME_LISTENS_READ = 200;
/** 在线条目最多留这么多项；格子最多六格，多留的给同一张专辑的几首归并后补位 */
export const HOME_LISTENED_COUNT = 12;

/** 接着听的一项在线条目；`playedAt` 是最后一次播放的时刻，Unix 毫秒，平台只给先后次序时为 null */
export type HomeListened =
  | { readonly kind: 'track'; readonly track: MusicTrack; readonly playedAt: number | null }
  | {
      readonly kind: 'list';
      /** 专辑或歌单 */
      readonly list: OnlineListSubject;
      /** 云端最近播放给的对象；收听记录里的条目只有列表，为 null */
      readonly item: MusicAlbum | MusicPlaylist | null;
      readonly cover: string | null;
      readonly playedAt: number | null;
    };

const refKey = (ref: MusicRef) => `${ref.platform}:${ref.id}`;

export const listenedPlatform = (item: HomeListened): MusicPlatform =>
  item.kind === 'list' ? item.list.ref.platform : item.track.ref.platform;

/** 同一张专辑的几首单曲只出一次：单曲按所在专辑归并，没有专辑时按它自己 */
function keyOf(item: HomeListened) {
  if (item.kind === 'list') return `${item.list.kind}:${refKey(item.list.ref)}`;
  const album = item.track.album?.ref;
  return album ? `album:${refKey(album)}` : `track:${refKey(item.track.ref)}`;
}

interface Played {
  readonly playedAt: number | null;
}

/**
 * 把 `sequence` 排进 `timed`，两份都是最近播放的在前。`sequence` 里不知道时刻的一项，后面有知道时刻的就紧跟着排在
 * 它前面，否则与 `timed` 余下的一项隔一项
 */
export function orderRecent<T extends Played>(timed: readonly T[], sequence: readonly T[]): T[] {
  const rest = [...timed];
  const ordered = sequence.flatMap((item, index) => {
    const bound = sequence.slice(index).find(({ playedAt }) => playedAt !== null)?.playedAt ?? null;
    const at = bound === null ? 1 : rest.findIndex(({ playedAt }) => (playedAt ?? 0) <= bound);
    return [...rest.splice(0, at < 0 ? rest.length : at), item];
  });
  return [...ordered, ...rest];
}

/**
 * 几份条目合成一份，最近播放的在前，同一项只留最前面的那次。只给次序的那几份里，别处也播放过的一项取那边的时刻，
 * 其余的由 `orderRecent` 安排
 */
export function mergeListened(lists: readonly (readonly HomeListened[])[]): HomeListened[] {
  const untimed = (list: readonly HomeListened[]) => list.some((item) => item.playedAt === null);
  const timed = lists
    .filter((list) => !untimed(list))
    .flat()
    .sort((a, b) => (b.playedAt ?? 0) - (a.playedAt ?? 0));
  const known = new Map([...timed].reverse().map((item) => [keyOf(item), item.playedAt]));
  const sequence = lists
    .filter(untimed)
    .flat()
    .map((item) => ({ ...item, playedAt: item.playedAt ?? known.get(keyOf(item)) ?? null }));
  const seen = new Set<string>();
  return orderRecent(timed, sequence)
    .filter((item) => {
      const key = keyOf(item);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, HOME_LISTENED_COUNT);
}

export function listenedOfRecent(items: readonly MusicRecentItem[]): HomeListened[] {
  return items.map((item): HomeListened => {
    switch (item.kind) {
      case 'track':
        return item;
      case 'album': {
        const { album, playedAt } = item;
        const list = { kind: 'album', ref: album.ref, title: album.title } as const;
        return { kind: 'list', list, item: album, cover: album.artwork, playedAt };
      }
      case 'playlist': {
        const { playlist, playedAt } = item;
        const list = { kind: 'playlist', ref: playlist.ref, title: playlist.title } as const;
        return { kind: 'list', list, item: playlist, cover: playlist.cover, playedAt };
      }
    }
  });
}

/** 起播来源是在线专辑或歌单时按它归并 */
function sourceList({ source }: ListenEntry): OnlineListSubject | null {
  if (source?.kind !== 'onlineAlbum' && source?.kind !== 'onlinePlaylist') return null;
  const list = readOnlineListSubject(source.subject);
  return list && (list.kind === 'album' || list.kind === 'playlist') ? list : null;
}

/**
 * 收听记录里的在线播放转成接着听的条目：从专辑与歌单起播的按它归并，其余按单曲出。
 * 记录里只有曲目身份，封面按记下的曲目经 `tracks` 向平台取：专辑与歌单的 `cover` 都是最近播放那一首的封面，
 * 歌单自己的封面不在记录里，由画卡片的一方按列表另读。取不到的单曲不出
 */
export async function listenedOfHistory(
  entries: readonly ListenEntry[],
  tracks: (platform: MusicPlatform, ids: readonly string[]) => Promise<readonly MusicTrack[]>,
): Promise<HomeListened[]> {
  const picked: {
    readonly list: OnlineListSubject | null;
    readonly ref: MusicRef;
    readonly playedAt: number;
  }[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    if (entry.track.kind !== 'online') continue;
    const list = sourceList(entry);
    const key = list ? `${list.kind}:${refKey(list.ref)}` : `track:${refKey(entry.track.ref)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push({ list, ref: entry.track.ref, playedAt: entry.at });
    if (picked.length === HOME_LISTENED_COUNT) break;
  }
  const wanted = new Map<MusicPlatform, Set<string>>();
  for (const { ref } of picked)
    wanted.set(ref.platform, (wanted.get(ref.platform) ?? new Set()).add(ref.id));
  const found = new Map<string, MusicTrack>();
  await Promise.all(
    [...wanted].map(async ([platform, ids]) => {
      // 一家取不到时，它的单曲不出，专辑与歌单没有封面
      const read = await tracks(platform, [...ids]).catch(() => []);
      for (const track of read) found.set(refKey(track.ref), track);
    }),
  );
  return picked.flatMap(({ list, ref, playedAt }): HomeListened[] => {
    const track = found.get(refKey(ref));
    if (list) return [{ kind: 'list', list, item: null, cover: track?.artwork ?? null, playedAt }];
    return track ? [{ kind: 'track', track, playedAt }] : [];
  });
}
