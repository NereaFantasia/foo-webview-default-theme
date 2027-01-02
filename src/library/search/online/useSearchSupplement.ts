import { useService } from '../../../kit/useService.ts';
import { elsewhereKey, type ElsewhereService } from '../../../playback/elsewhere.ts';
import { musicClientKey } from '../../../playback/musicClient.ts';
import type {
  MusicAlbum,
  MusicArtist,
  MusicPlatform,
  MusicTrack,
} from '../../../server/musicObjects.ts';
import {
  isPressing,
  sameAlbum,
  sameTrack,
  shareArtist,
  shareName,
} from '../../../track/sameRecording.ts';
import {
  allAlbums,
  compareAlbums,
  creditedElsewhere,
  sharesAlbums,
} from '../../online/artistElsewhere.ts';
import { matchesQuery, mentionsTitle } from './onlineRelevance.ts';
import { usePlatformsElsewhere, useSupplement } from './useElsewhere.ts';

/** 歌曲最多补几首、专辑最多补几张 */
const LIMITS = { track: 5, album: 8 } as const;
/** 一次搜索每类最多核对几项：每核对一项要向当前平台搜一两次 */
const CHECKS = 8;

const NO_TRACKS: readonly MusicTrack[] = [];
const NO_ALBUMS: readonly MusicAlbum[] = [];

/** 搜索结果的署名不一定带别名，`artist` 的别名按 ID 补进来，核对时才能换别名去搜 */
function withAliases<T extends MusicTrack | MusicAlbum>(item: T, artist?: MusicArtist): T {
  const { aliases } = artist ?? {};
  if (!artist || !aliases) return item;
  const artists = item.artists.map((credit) =>
    credit.ref?.id === artist.ref.id ? { ...credit, aliases } : credit,
  );
  return { ...item, artists };
}

/**
 * 依次搜各平台，去掉已列出的与不相干的，余下的交给 `lacking` 到当前平台核对，凑满 `limit` 项就停。
 * 同名的翻唱与冒名上传很多，所以只留三种：查询词就是这位艺人；当前平台的结果里也有这位艺人；
 * 平台排在第一、查询词又写着它的标题。`partial` 为真时有平台没能查完
 */
async function gather<T extends MusicTrack | MusicAlbum>({
  text,
  platforms,
  shown,
  limit,
  search,
  same,
  artists,
  lacking,
  signal,
}: {
  readonly text: string;
  readonly platforms: readonly MusicPlatform[];
  /** 当前平台已取到的 */
  readonly shown: readonly T[];
  readonly limit: number;
  search(platform: MusicPlatform): Promise<readonly T[]>;
  same(a: T, b: T): boolean;
  readonly artists: ElsewhereService['artists'];
  /** `named` 是那个平台上名字就是查询词的艺人，没有时省略 */
  lacking(candidates: readonly T[], limit: number, named?: MusicArtist): Promise<readonly T[]>;
  readonly signal: AbortSignal;
}): Promise<{ readonly rows: readonly T[]; readonly partial: boolean }> {
  const rows: T[] = [];
  const seen = [...shown];
  const known = shown.flatMap((item) => item.artists);
  let checks = CHECKS;
  let failure: unknown = null;
  for (const platform of platforms) {
    if (rows.length >= limit || checks <= 0) break;
    try {
      const [found, [named]] = await Promise.all([
        search(platform),
        artists(text, platform).catch(() => []),
      ]);
      const fits = (item: T, rank: number) =>
        item.artists.some(({ ref }) => !!ref && ref.id === named?.ref.id) ||
        (matchesQuery(text, item) &&
          (shareName(known, item.artists) || (rank === 0 && mentionsTitle(text, item))));
      const candidates: T[] = [];
      for (const [rank, item] of found.entries()) {
        if (candidates.length >= checks) break;
        if (isPressing(item) || ('access' in item && item.access === 'unavailable')) continue;
        if (!fits(item, rank) || seen.some((other) => same(other, item))) continue;
        seen.push(item);
        candidates.push(withAliases(item, named));
      }
      checks -= candidates.length;
      rows.push(...(await lacking(candidates, limit - rows.length, named)));
    } catch (error) {
      signal.throwIfAborted();
      failure = error;
    }
  }
  if (failure && !rows.length) throw failure;
  return { rows, partial: failure !== null };
}

const keyOf = (
  kind: string,
  from: MusicPlatform,
  text: string,
  platforms: readonly MusicPlatform[],
) => (platforms.length ? JSON.stringify(['search', kind, from, text, ...platforms]) : null);

/**
 * 搜索结果里当前平台没有、别的平台有的歌，按平台次序取。`tracks` 是当前平台已取到的曲目；
 * `ready` 为假时不取，用于第一页还没到或不显示曲目的时候
 */
export function useSearchSupplement(
  text: string,
  from: MusicPlatform,
  tracks: readonly MusicTrack[],
  ready: boolean,
): readonly MusicTrack[] {
  const client = useService(musicClientKey);
  const service = useService(elsewhereKey);
  const platforms = usePlatformsElsewhere(from, 'track', { listed: true });
  const load = async (signal: AbortSignal) => {
    const { rows, partial } = await gather({
      text,
      platforms,
      shown: tracks,
      limit: LIMITS.track,
      search: async (platform) =>
        (await client.search({ platform, kind: 'track', query: text, cursor: null }, { signal }))
          .items,
      same: sameTrack,
      artists: service.artists,
      lacking: (candidates, limit) => service.lacking(candidates, from, limit, signal),
      signal,
    });
    return { tracks: rows, partial };
  };
  return (
    useSupplement(ready ? keyOf('track', from, text, platforms) : null, load).tracks ?? NO_TRACKS
  );
}

/** 同 `useSearchSupplement`，补的是专辑 */
export function useAlbumSupplement(
  text: string,
  from: MusicPlatform,
  albums: readonly MusicAlbum[],
  ready: boolean,
): readonly MusicAlbum[] {
  const client = useService(musicClientKey);
  const service = useService(elsewhereKey);
  const platforms = usePlatformsElsewhere(from, 'album', { listed: true });
  /**
   * 核对专辑。查询词是艺人名时，他自己的专辑取两个平台的名单来比，省掉逐张搜索；算在别人名下的名单里不一定有，
   * 仍逐张搜。名单对不上几张时可能只是同名，与其余的情形一样逐张搜
   */
  async function lacking(
    candidates: readonly MusicAlbum[],
    limit: number,
    named: MusicArtist | undefined,
    signal: AbortSignal,
  ): Promise<readonly MusicAlbum[]> {
    if (named && candidates.length) {
      const [mine] = await service.artists(text, from).catch(() => []);
      const lists =
        mine &&
        ([
          allAlbums(client, mine, signal),
          allAlbums(client, named, signal),
          client.list({ kind: 'artist', ref: mine.ref, cursor: null }, { signal }),
        ] as const);
      const [own, theirs, hot] = lists ? await Promise.all(lists).catch(() => []) : [];
      signal.throwIfAborted();
      if (mine && own && theirs && hot && sharesAlbums(own, theirs)) {
        const aliases = [...(mine.aliases ?? []), named.name, ...(named.aliases ?? [])];
        const known = { name: mine.name, aliases, tracks: hot.items };
        const lookAlikes = compareAlbums(own, theirs, known);
        const his = candidates.filter((album) => shareArtist([named], album.artists));
        const guest = his.filter((album) => creditedElsewhere(album, named));
        const rows = new Set(await service.lackingAlbums(guest, from, limit, signal));
        for (const album of his)
          if (!guest.includes(album) && lookAlikes(album)?.length === 0) rows.add(album);
        return his.filter((album) => rows.has(album)).slice(0, limit);
      }
    }
    return service.lackingAlbums(candidates, from, limit, signal);
  }
  const load = async (signal: AbortSignal) => {
    const { rows, partial } = await gather({
      text,
      platforms,
      shown: albums,
      limit: LIMITS.album,
      search: async (platform) =>
        (await client.search({ platform, kind: 'album', query: text, cursor: null }, { signal }))
          .items,
      same: sameAlbum,
      artists: service.artists,
      lacking: (candidates, limit, named) => lacking(candidates, limit, named, signal),
      signal,
    });
    return { albums: rows, partial };
  };
  return (
    useSupplement(ready ? keyOf('album', from, text, platforms) : null, load).albums ?? NO_ALBUMS
  );
}
