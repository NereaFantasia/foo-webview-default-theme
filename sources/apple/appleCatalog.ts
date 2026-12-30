import {
  MUSIC_ARTIST_ALBUMS_LIMIT,
  type MusicArtistAlbumsRequest,
} from '../../src/server/musicArtistAlbums.ts';
import {
  MUSIC_CHART_TOP,
  type MusicChart,
  type MusicChartEntry,
  type MusicChartRegion,
  type MusicDiscoverKind,
  type MusicDiscoverRequest,
  type MusicDiscoverResults,
} from '../../src/server/musicDiscover.ts';
import type { MusicCategory, MusicCategoryPage } from '../../src/server/musicCategory.ts';
import { MusicError } from '../../src/server/musicError.ts';
import type { MusicAbout, MusicFacts } from '../../src/server/musicFacts.ts';
import {
  isRecord,
  type MusicAlbum,
  type MusicAlbumCredit,
  type MusicPlatform,
  type MusicPlaylist,
  type MusicRef,
  type MusicTrack,
} from '../../src/server/musicObjects.ts';
import {
  MUSIC_LIST_LIMIT,
  type MusicListRequest,
  type MusicListResult,
  type MusicSearchItems,
  type MusicSearchKind,
  type MusicSearchRequest,
  type MusicSearchResult,
  type MusicTracksRequest,
} from '../../src/server/musicProtocol.ts';
import { markPartial } from '../../src/server/musicSource.ts';
import type { AppleAccount } from './appleAccount.ts';
import { createAppleBrowse, createAppleCategories } from './appleBrowse.ts';
import type { AppleHost } from './appleHost.ts';
import {
  APPLE_PLATFORM,
  appleMvIdOf,
  isAppleCatalogId,
  isAppleLibraryPlaylistId,
  isAppleMvTrackId,
  isApplePlaylistId,
  readAppleAlbum,
  readAppleAlbumAbout,
  appleArtistHero,
  readAppleArtist,
  readAppleMusicVideo,
  readAppleOffset,
  readApplePage,
  readApplePlaylist,
  readAppleSong,
  readAppleSongPage,
  readAppleTimestamp,
  type AppleAlbumOverrides,
  type ApplePage,
} from './appleRecords.ts';
import { createAppleSong } from './appleSong.ts';

/** 艺人详情页热门曲目与每个专辑版块的翻页上限 */
const ARTIST_TOP_SONGS = 50;
const SHELF_MAX_PAGES = 4;
const CHART_DETAIL_WORKERS = 4;
/** 榜单的分组与名额，按这个次序排：先国家和地区榜，后城市榜。名额分开给，城市榜不被国家榜挤掉 */
const CHART_QUOTAS = [
  ['daily-global-top', 9],
  ['city-top', 5],
] as const;
const MAX_CACHED_OWNERS = 64;

const SEARCH_KINDS: Readonly<Record<MusicSearchKind, string>> = {
  track: 'songs',
  album: 'albums',
  artist: 'artists',
  playlist: 'playlists',
  mv: 'music-videos',
};

const SEARCH_PAGES: {
  readonly [K in MusicSearchKind]: (value: unknown) => ApplePage<MusicSearchItems[K]> | null;
} = {
  track: (value) => readApplePage(value, (item) => readAppleSong(item)),
  album: (value) => readApplePage(value, (item) => readAppleAlbum(item)),
  artist: (value) => readApplePage(value, readAppleArtist),
  playlist: (value) => readApplePage(value, (item) => readApplePlaylist(item)),
  mv: (value) => readApplePage(value, readAppleMusicVideo),
};

/** 艺人专辑按版块优先合并：现场与合辑优先保留显式分类，再并入正式专辑、单曲与参与作品 */
const ARTIST_ALBUM_SHELVES: readonly (readonly [string, AppleAlbumOverrides])[] = [
  ['live-albums', { kind: 'album', subType: 'live' }],
  ['compilation-albums', { kind: 'compilation' }],
  ['full-albums', { kind: 'album' }],
  ['singles', {}],
  ['appears-on-albums', {}],
];

const REGION_RULES: readonly (readonly [RegExp, MusicChartRegion])[] = [
  [/全球|global/i, 'global'],
  [/美国|usa|united states/i, 'us'],
  [/英国|\buk\b|united kingdom/i, 'uk'],
  [/日本|japan/i, 'jp'],
  [/韩国|south korea|korea/i, 'kr'],
  [/法国|france/i, 'fr'],
  [/俄罗斯|russia/i, 'ru'],
  [/泰国|thailand/i, 'th'],
  [/越南|vietnam/i, 'vn'],
];

function chartRegionOf(title: string): MusicChartRegion | null {
  for (const [pattern, region] of REGION_RULES) {
    if (pattern.test(title)) return region;
  }
  return null;
}

async function storefrontOf(account: AppleAccount, signal: AbortSignal): Promise<string> {
  const state = await account.account(false, signal);
  const value = state.state === 'signed-in' ? state.profile.storefront : undefined;
  return typeof value === 'string' && /^[a-z]{2}$/.test(value) ? value : 'cn';
}

async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  task: (item: T, index: number) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  const results = new Array<PromiseSettledResult<R>>(items.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      const index = cursor++;
      try {
        results[index] = { status: 'fulfilled', value: await task(items[index]!, index) };
      } catch (reason) {
        results[index] = { status: 'rejected', reason };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return results;
}

export interface AppleCatalog {
  search<K extends MusicSearchKind>(
    input: MusicSearchRequest & { readonly kind: K },
    signal: AbortSignal,
  ): Promise<MusicSearchResult<K>>;
  tracks(input: MusicTracksRequest, signal: AbortSignal): Promise<readonly MusicTrack[]>;
  list(input: MusicListRequest, signal: AbortSignal): Promise<MusicListResult>;
  artistAlbums(
    input: MusicArtistAlbumsRequest,
    signal: AbortSignal,
  ): Promise<MusicSearchResult<'album'>>;
  discover<K extends MusicDiscoverKind>(
    platform: MusicPlatform,
    input: MusicDiscoverRequest & { readonly kind: K },
    signal: AbortSignal,
  ): Promise<MusicDiscoverResults[K]>;
  categories(platform: MusicPlatform, signal: AbortSignal): Promise<MusicCategory[]>;
  category(ref: MusicRef, signal: AbortSignal): Promise<MusicCategoryPage>;
  facts(ref: MusicRef, signal: AbortSignal): Promise<MusicFacts>;
  about(ref: MusicRef, signal: AbortSignal): Promise<MusicAbout>;
  loudness: ReturnType<typeof createAppleSong>['loudness'];
  clear(): void;
}

/** 适配 Apple Music 的目录搜索、专辑/歌单/艺人列表、艺人专辑、榜单发现与单曲资料 */
export function createAppleCatalog(host: AppleHost, account: AppleAccount): AppleCatalog {
  const song = createAppleSong(host, (signal) => storefrontOf(account, signal));
  const browse = createAppleBrowse(host);
  const pages = createAppleCategories(host);
  const playlistOwners = new Map<string, MusicPlaylist>();

  function cacheOwner(key: string, owner: MusicPlaylist): void {
    playlistOwners.delete(key);
    playlistOwners.set(key, owner);
    if (playlistOwners.size > MAX_CACHED_OWNERS) {
      const oldest = playlistOwners.keys().next().value;
      if (oldest !== undefined) playlistOwners.delete(oldest);
    }
  }

  async function collectTracks(
    first: unknown,
    nextPage: (offset: number) => Promise<unknown>,
    limit: number,
    fallbackAlbum?: MusicAlbumCredit | null,
  ): Promise<{ readonly items: MusicTrack[]; readonly discardedCount: number }> {
    const items: MusicTrack[] = [];
    const seen = new Set<string>();
    let discardedCount = 0;
    let current = first;
    for (let round = 0; round < SHELF_MAX_PAGES && items.length < limit; round += 1) {
      const page = readAppleSongPage(current, fallbackAlbum);
      if (!page) {
        if (round === 0) throw new MusicError('invalid-upstream');
        break;
      }
      discardedCount += page.discardedCount;
      for (const track of page.items) {
        if (items.length >= limit) break;
        if (seen.has(track.ref.id)) {
          discardedCount += 1;
          continue;
        }
        seen.add(track.ref.id);
        items.push(track);
      }
      if (!page.nextCursor || items.length >= limit) break;
      const offset = readAppleOffset(page.nextCursor);
      if (offset === null) break;
      current = await nextPage(offset);
    }
    return { items, discardedCount };
  }

  async function search<K extends MusicSearchKind>(
    input: MusicSearchRequest & { readonly kind: K },
    signal: AbortSignal,
  ): Promise<MusicSearchResult<K>> {
    if (input.platform !== APPLE_PLATFORM) throw new MusicError('unsupported');
    const offset = readAppleOffset(input.cursor);
    if (offset === null) throw new MusicError('invalid-request');
    const storefront = await storefrontOf(account, signal);
    const raw = await host.call(
      'search',
      {
        kind: SEARCH_KINDS[input.kind],
        term: input.query,
        storefront,
        ...(offset > 0 ? { offset } : {}),
      },
      signal,
    );
    const page = SEARCH_PAGES[input.kind](raw);
    if (!page) throw new MusicError('invalid-upstream');
    return {
      items: page.items,
      nextCursor: page.nextCursor,
      total: null,
      discardedCount: page.discardedCount,
    };
  }

  async function tracks(
    input: MusicTracksRequest,
    signal: AbortSignal,
  ): Promise<readonly MusicTrack[]> {
    if (
      input.platform !== APPLE_PLATFORM ||
      input.ids.some((id) => !isAppleCatalogId(id) && !isAppleMvTrackId(id))
    )
      throw new MusicError('invalid-request');
    const ids = [...new Set(input.ids)];
    const storefront = await storefrontOf(account, signal);
    const found: MusicTrack[] = [];
    for (let start = 0; start < ids.length; start += 4) {
      const batch = ids.slice(start, start + 4);
      const batchTracks = await Promise.all(
        batch.map(async (id): Promise<MusicTrack | null> => {
          try {
            const mvId = appleMvIdOf(id);
            if (mvId) {
              const raw = await host.call(
                'details',
                { kind: 'music-videos', id: mvId, storefront },
                signal,
              );
              return readAppleMusicVideo(raw);
            }
            const raw = await host.call('details', { kind: 'songs', id, storefront }, signal);
            return readAppleSong(raw);
          } catch (error) {
            if (
              signal.aborted ||
              (error instanceof MusicError &&
                (error.code === 'cancelled' || error.code === 'timeout'))
            )
              throw error;
            return null;
          }
        }),
      );
      for (const track of batchTracks) if (track) found.push(track);
    }
    return found;
  }

  async function list(input: MusicListRequest, signal: AbortSignal): Promise<MusicListResult> {
    if (input.ref.platform !== APPLE_PLATFORM) throw new MusicError('unsupported');
    const offset = readAppleOffset(input.cursor);
    if (offset === null) throw new MusicError('invalid-request');
    if (input.kind !== 'playlist' && input.cursor !== null) throw new MusicError('invalid-request');

    if (input.kind === 'album') {
      if (!isAppleCatalogId(input.ref.id)) throw new MusicError('invalid-request');
      const storefront = await storefrontOf(account, signal);
      const raw = await host.call(
        'details',
        { kind: 'albums', id: input.ref.id, storefront },
        signal,
      );
      const owner = readAppleAlbum(raw);
      const about = readAppleAlbumAbout(raw);
      const shelves = isRecord(raw) && isRecord(raw.shelves) ? raw.shelves : null;
      if (!owner || !shelves) throw new MusicError('invalid-upstream');
      const collected = await collectTracks(
        shelves.tracks,
        (next) =>
          host.call(
            'shelf',
            { kind: 'albums', id: input.ref.id, shelf: 'tracks', offset: next, storefront },
            signal,
          ),
        MUSIC_LIST_LIMIT,
        { ref: owner.ref, title: owner.title },
      );
      // Apple 把排在专辑里的 MV 也算进首数，曲目表不收 MV；取全时以实际收下的为准
      const trackCount =
        collected.items.length < MUSIC_LIST_LIMIT ? collected.items.length : owner.trackCount;
      return {
        ...collected,
        nextCursor: null,
        total: trackCount,
        owner: { ...owner, trackCount },
        ...(about ? { about } : {}),
      };
    }

    if (input.kind === 'artist') {
      if (!isAppleCatalogId(input.ref.id)) throw new MusicError('invalid-request');
      const storefront = await storefrontOf(account, signal);
      const raw = await host.call(
        'details',
        { kind: 'artists', id: input.ref.id, storefront },
        signal,
      );
      const artist = readAppleArtist(raw);
      const hero = appleArtistHero(raw);
      const owner = artist && hero ? { ...artist, hero } : artist;
      const shelves = isRecord(raw) && isRecord(raw.shelves) ? raw.shelves : null;
      if (!owner || !shelves) throw new MusicError('invalid-upstream');
      if (!shelves['top-songs']) {
        return { items: [], discardedCount: 0, nextCursor: null, total: null, owner };
      }
      const collected = await collectTracks(
        shelves['top-songs'],
        (next) =>
          host.call(
            'shelf',
            { kind: 'artists', id: input.ref.id, shelf: 'top-songs', offset: next, storefront },
            signal,
          ),
        ARTIST_TOP_SONGS,
      );
      return { ...collected, nextCursor: null, total: null, owner };
    }

    if (input.kind === 'playlist') {
      if (!isApplePlaylistId(input.ref.id)) throw new MusicError('invalid-request');
      if (isAppleLibraryPlaylistId(input.ref.id)) {
        const key = `lib:${input.ref.id}`;
        if (offset === 0) {
          const raw = await account.call(
            'library-details',
            { kind: 'playlists', id: input.ref.id },
            signal,
          );
          const owner = readApplePlaylist(raw);
          const page = isRecord(raw) ? readAppleSongPage(raw.children) : null;
          if (!owner || !page) throw new MusicError('invalid-upstream');
          cacheOwner(key, owner);
          return { ...page, total: owner.trackCount, owner };
        }
        const [owner, rawPage] = await Promise.all([
          (async () => {
            const cached = playlistOwners.get(key);
            if (cached) return cached;
            const raw = await account.call(
              'library-details',
              { kind: 'playlists', id: input.ref.id },
              signal,
            );
            const parsed = readApplePlaylist(raw);
            if (!parsed) throw new MusicError('invalid-upstream');
            cacheOwner(key, parsed);
            return parsed;
          })(),
          account.call('library-shelf', { kind: 'playlists', id: input.ref.id, offset }, signal),
        ]);
        const page = readAppleSongPage(rawPage);
        if (!page) throw new MusicError('invalid-upstream');
        return { ...page, total: owner.trackCount, owner };
      }

      const storefront = await storefrontOf(account, signal);
      const key = `${storefront}:${input.ref.id}`;
      if (offset === 0) {
        const raw = await host.call(
          'details',
          { kind: 'playlists', id: input.ref.id, storefront },
          signal,
        );
        const owner = readApplePlaylist(raw);
        const shelves = isRecord(raw) && isRecord(raw.shelves) ? raw.shelves : null;
        const page = shelves ? readAppleSongPage(shelves.tracks) : null;
        if (!owner || !page) throw new MusicError('invalid-upstream');
        cacheOwner(key, owner);
        return { ...page, total: owner.trackCount, owner };
      }
      const [owner, rawPage] = await Promise.all([
        (async () => {
          const cached = playlistOwners.get(key);
          if (cached) return cached;
          const raw = await host.call(
            'details',
            { kind: 'playlists', id: input.ref.id, storefront },
            signal,
          );
          const parsed = readApplePlaylist(raw);
          if (!parsed) throw new MusicError('invalid-upstream');
          cacheOwner(key, parsed);
          return parsed;
        })(),
        host.call(
          'shelf',
          { kind: 'playlists', id: input.ref.id, shelf: 'tracks', offset, storefront },
          signal,
        ),
      ]);
      const page = readAppleSongPage(rawPage);
      if (!page) throw new MusicError('invalid-upstream');
      return { ...page, total: owner.trackCount, owner };
    }

    throw new MusicError('unsupported');
  }

  async function artistAlbums(
    input: MusicArtistAlbumsRequest,
    signal: AbortSignal,
  ): Promise<MusicSearchResult<'album'>> {
    if (input.ref.platform !== APPLE_PLATFORM) throw new MusicError('unsupported');
    if (!isAppleCatalogId(input.ref.id) || input.cursor !== null)
      throw new MusicError('invalid-request');
    const storefront = await storefrontOf(account, signal);
    const raw = await host.call(
      'details',
      { kind: 'artists', id: input.ref.id, storefront },
      signal,
    );
    const shelves = isRecord(raw) && isRecord(raw.shelves) ? raw.shelves : null;
    if (!readAppleArtist(raw) || !shelves) throw new MusicError('invalid-upstream');

    const seen = new Set<string>();
    const items: MusicAlbum[] = [];
    let discardedCount = 0;

    for (const [shelfName, overrides] of ARTIST_ALBUM_SHELVES) {
      let current = shelves[shelfName];
      if (!current) continue;
      for (
        let round = 0;
        round < SHELF_MAX_PAGES && items.length < MUSIC_ARTIST_ALBUMS_LIMIT;
        round += 1
      ) {
        const page = readApplePage<MusicAlbum>(current, (entry) => {
          const parsed = readAppleAlbum(entry, overrides);
          if (!parsed) return null;
          if (shelfName === 'singles' && parsed.kind === null) return { ...parsed, kind: 'single' };
          return parsed;
        });
        if (!page) break;
        discardedCount += page.discardedCount;
        for (const album of page.items) {
          if (items.length >= MUSIC_ARTIST_ALBUMS_LIMIT) break;
          if (seen.has(album.ref.id)) continue;
          seen.add(album.ref.id);
          items.push(album);
        }
        if (!page.nextCursor || items.length >= MUSIC_ARTIST_ALBUMS_LIMIT) break;
        const offset = readAppleOffset(page.nextCursor);
        if (offset === null) break;
        current = await host.call(
          'shelf',
          { kind: 'artists', id: input.ref.id, shelf: shelfName, offset, storefront },
          signal,
        );
      }
    }

    items.sort((left, right) => {
      if (left.releaseDate === right.releaseDate) return 0;
      if (left.releaseDate === null) return 1;
      if (right.releaseDate === null) return -1;
      return right.releaseDate.localeCompare(left.releaseDate);
    });
    const budget = MUSIC_ARTIST_ALBUMS_LIMIT - items.length;
    return {
      items,
      nextCursor: null,
      total: items.length,
      discardedCount: Math.min(discardedCount, budget),
    };
  }

  async function discoverCharts(storefront: string, signal: AbortSignal): Promise<MusicChart[]> {
    const raw = await host.call('charts', { storefront }, signal);
    if (!Array.isArray(raw)) throw new MusicError('invalid-upstream');
    const seen = new Set<string>();
    const summaries: MusicPlaylist[] = [];
    for (const [groupId, quota] of CHART_QUOTAS) {
      const end = summaries.length + quota;
      for (const group of raw) {
        if (!isRecord(group) || group.id !== groupId || !Array.isArray(group.items)) continue;
        for (const item of group.items) {
          if (summaries.length >= end) break;
          const playlist = readApplePlaylist(item, 'chart');
          if (!playlist || seen.has(playlist.ref.id)) continue;
          seen.add(playlist.ref.id);
          summaries.push(playlist);
        }
      }
    }
    if (summaries.length === 0) return [];

    const settled = await mapLimit(summaries, CHART_DETAIL_WORKERS, async (summary) => {
      const detail = await host.call(
        'details',
        { kind: 'playlists', id: summary.ref.id, storefront },
        signal,
      );
      const chart = readApplePlaylist(detail, 'chart') ?? summary;
      const shelves = isRecord(detail) && isRecord(detail.shelves) ? detail.shelves : null;
      const page = shelves ? readAppleSongPage(shelves.tracks) : null;
      const entries: MusicChartEntry[] = (page?.items ?? [])
        .slice(0, MUSIC_CHART_TOP)
        .map((track) => ({ track, since: null }));
      const updatedAt = isRecord(detail) ? readAppleTimestamp(detail.modified) : null;
      return { chart, region: chartRegionOf(chart.title), updatedAt, entries } satisfies MusicChart;
    });
    const charts: MusicChart[] = [];
    let failed: unknown = null;
    for (const outcome of settled) {
      if (outcome.status === 'fulfilled') charts.push(outcome.value);
      else if (failed === null) failed = outcome.reason;
    }
    if (charts.length === 0 && failed !== null) throw failed;
    return failed !== null ? markPartial(charts) : charts;
  }

  const DISCOVER_LOADERS: {
    readonly [K in MusicDiscoverKind]: (
      storefront: string,
      signal: AbortSignal,
    ) => Promise<MusicDiscoverResults[K]>;
  } = {
    ...browse,
    charts: discoverCharts,
  };

  async function discover<K extends MusicDiscoverKind>(
    platform: MusicPlatform,
    input: MusicDiscoverRequest & { readonly kind: K },
    signal: AbortSignal,
  ): Promise<MusicDiscoverResults[K]> {
    if (platform !== APPLE_PLATFORM) throw new MusicError('unsupported');
    const storefront = await storefrontOf(account, signal);
    return DISCOVER_LOADERS[input.kind](storefront, signal);
  }

  return {
    search,
    tracks,
    list,
    artistAlbums,
    discover,
    async categories(platform, signal) {
      if (platform !== APPLE_PLATFORM) throw new MusicError('unsupported');
      return pages.categories(await storefrontOf(account, signal), signal);
    },
    async category(ref, signal) {
      if (ref.platform !== APPLE_PLATFORM) throw new MusicError('unsupported');
      return pages.category(await storefrontOf(account, signal), ref.id, signal);
    },
    facts: song.facts,
    about: song.about,
    loudness: song.loudness,
    clear() {
      song.clear();
      playlistOwners.clear();
    },
  };
}
