import { useService } from '../../kit/useService.ts';
import { elsewhereKey, type RankedTrack } from '../../playback/elsewhere.ts';
import { musicClientKey } from '../../playback/musicClient.ts';
import type {
  MusicAlbum,
  MusicArtist,
  MusicPlatform,
  MusicRef,
  MusicTrack,
} from '../../server/musicObjects.ts';
import { bareName, sameWork } from '../../track/sameRecording.ts';
import { usePlatformsElsewhere, useSupplement } from '../search/online/useElsewhere.ts';
import type { ArtistAlbumsState } from './artistAlbums.ts';
import { extraAlbums, findArtist, type FoundArtist, type KnownArtist } from './artistElsewhere.ts';

/** 热门歌曲最多补几首 */
const LIMIT = 5;
/** 热门歌曲最多核对几首：每核对一首要向当前平台搜一两次 */
const CHECKS = 10;

const NO_RANKED: readonly RankedTrack[] = [];
const NO_ALBUMS: readonly MusicAlbum[] = [];

/** 在各平台上认同一位艺人。`platforms` 是依次去找的平台，`find` 认不出时答 null */
function useFindArtist(ref: MusicRef | null) {
  const client = useService(musicClientKey);
  const { artists, recall } = useService(elsewhereKey);
  const platforms = usePlatformsElsewhere(ref?.platform ?? 'wy', 'artist', { listed: true });
  const find = (
    asked: MusicRef,
    platform: MusicPlatform,
    known: KnownArtist,
    signal: AbortSignal,
  ): Promise<FoundArtist | null> =>
    recall(
      {
        kind: 'artist',
        ref: asked,
        platform,
        partial: !known.tracks.length || !known.albums.length,
      },
      {
        open: async (found) => {
          const input = { kind: 'artist', ref: found, cursor: null } as const;
          const { owner, items } = await client.list(input, { signal });
          return { artist: owner, tracks: items };
        },
        look: () => findArtist(client, artists, platform, known, signal),
        refOf: ({ artist }) => artist.ref,
      },
    );
  const keyOf = (kind: string) =>
    ref && platforms.length
      ? JSON.stringify(['artist', kind, ref.platform, ref.id, ...platforms])
      : null;
  return { client, platforms, find, keyOf };
}

/**
 * 艺人的热门歌曲里当前平台没有、别的平台有的歌，带它在那边的名次，最多 5 首。只取认出他的第一家：
 * 各平台的名次不能放在一起排。
 * `albums` 是这位艺人已取到的专辑，用来认人；还没取到时为 null，不开始取
 */
export function useArtistSupplement(
  artist: MusicArtist | null,
  tracks: readonly MusicTrack[],
  albums: readonly MusicAlbum[] | null,
): readonly RankedTrack[] {
  const service = useService(elsewhereKey);
  const { platforms, find, keyOf } = useFindArtist(artist?.ref ?? null);
  const load = async (signal: AbortSignal) => {
    if (!artist) return {};
    const known = { ...artist, tracks, albums: albums ?? [] };
    let found: FoundArtist | null = null;
    let failure: unknown = null;
    for (const platform of platforms) {
      if (found) break;
      found = await find(artist.ref, platform, known, signal).catch((error: unknown) => {
        signal.throwIfAborted();
        failure = error;
        return null;
      });
    }
    if (!found) {
      if (failure) throw failure;
      return {};
    }
    const candidates = found.tracks
      .filter((track) => track.access !== 'unavailable')
      .filter((track) => !tracks.some((own) => sameWork(own, track)))
      .slice(0, CHECKS);
    const lacking = await service.lacking(candidates, artist.ref.platform, LIMIT, signal);
    const ranks = found.tracks;
    return { ranked: lacking.map((track) => ({ track, rank: ranks.indexOf(track) })) };
  };
  const key = albums && tracks.length ? keyOf('tracks') : null;
  return useSupplement(key, load).ranked ?? NO_RANKED;
}

/**
 * 别的平台多出的专辑，规则见 `extraAlbums`。按平台次序合并，每一家只补前面各家都没有的。
 * `state` 是当前平台的专辑，全部取完才开始比；`artist` 为 null 时还不能取
 */
export function useExtraAlbums(
  artist: Pick<MusicArtist, 'ref' | 'name' | 'aliases'> | null,
  state: ArtistAlbumsState | undefined,
): readonly MusicAlbum[] {
  const { client, platforms, find, keyOf } = useFindArtist(artist?.ref ?? null);
  const load = async (signal: AbortSignal) => {
    if (!artist) return {};
    const own = state?.albums ?? [];
    const extra: MusicAlbum[] = [];
    // 前面各家认出的名字也拿去找：平台可能只按其中一个收录
    const names = [...(artist.aliases ?? [])];
    let failure: unknown = null;
    const hot = { kind: 'artist', ref: artist.ref, cursor: null } as const;
    const { items: tracks } = await client.list(hot, { signal });
    for (const platform of platforms)
      try {
        const albums = [...own, ...extra];
        const known = { ...artist, aliases: names, tracks, albums };
        const found = await find(artist.ref, platform, known, signal);
        if (!found) continue;
        names.push(bareName(found.artist.name));
        extra.push(...(await extraAlbums(client, albums, known, found.artist, signal)));
      } catch (error) {
        signal.throwIfAborted();
        failure = error;
      }
    if (failure && !extra.length) throw failure;
    return { albums: extra, partial: failure !== null };
  };
  const complete = state?.phase === 'ready' && state.cursor === null && !state.truncated;
  return useSupplement(complete ? keyOf('albums') : null, load).albums ?? NO_ALBUMS;
}
