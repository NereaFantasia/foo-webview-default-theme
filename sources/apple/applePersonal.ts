import {
  ACCOUNT_FAVORITE_KEYS_LIMIT,
  FAVORITE_PAGE_LIMIT,
  type AccountFavoriteEntry,
  type AccountFavoriteKeys,
  type AccountFavoriteList,
  type AccountFavoriteListRequest,
  type AccountFavoriteWrite,
  type AccountPlaylistWrite,
  type AccountPlaylistWritten,
  type FavoriteItems,
  type FavoriteKind,
} from '../../src/server/musicFavorites.ts';
import { MusicError } from '../../src/server/musicError.ts';
import {
  isInteger,
  isRecord,
  type MusicAlbum,
  type MusicPlatform,
  type MusicPlaylist,
  type MusicTrack,
} from '../../src/server/musicObjects.ts';
import {
  MUSIC_PERSONAL_LIMITS,
  MUSIC_SHELF_ITEMS,
  shelfRef,
  type MusicForYouCard,
  type MusicPersonalKind,
  type MusicPersonalRequest,
  type MusicPersonalResults,
  type MusicRecentItem,
  type MusicShelf,
  type MusicShelfItem,
} from '../../src/server/musicPersonal.ts';
import type { AppleAccount } from './appleAccount.ts';
import {
  APPLE_PLATFORM,
  applePoster,
  clipText,
  isAppleCatalogId,
  isApplePlaylistId,
  isAppleStationId,
  readAppleAlbum,
  readAppleArtist,
  readAppleOffset,
  readApplePlaylist,
  readAppleShelfItem,
  readAppleSong,
  readAppleTimestamp,
} from './appleRecords.ts';
import { shareCalls } from './sharedCall.ts';

const LIBRARY_KINDS: Readonly<Record<FavoriteKind, string>> = {
  track: 'songs',
  album: 'albums',
  artist: 'artists',
  playlist: 'playlists',
};

const FAVORITE_READERS: {
  readonly [K in FavoriteKind]: (raw: unknown) => FavoriteItems[K] | null;
} = {
  track: (raw) => readAppleSong(raw),
  album: (raw) => readAppleAlbum(raw),
  artist: readAppleArtist,
  playlist: (raw) => readApplePlaylist(raw),
};

/** 把本机当前时区偏移写成 Apple 推荐接口要求的 `+HH:MM` / `-HH:MM` 格式 */
function localTimezone(): string {
  const minutes = -new Date().getTimezoneOffset();
  const sign = minutes >= 0 ? '+' : '-';
  const abs = Math.abs(minutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `${sign}${hh}:${mm}`;
}

// 推荐各组的 ID 前缀，与地区和语言无关
/** 专属精选推荐：专辑、歌单与电台混排，每项带来由 */
const TOP_PICKS = '19-';
/** 专属推荐歌单，通常只有几张 */
const MIXES = '6-';
/** 音乐回忆，每年一张歌单 */
const REPLAY = '23-';
/** Apple 画成带来由大卡的几组；只有一张大图的组没有组名，同样画成大卡 */
const CARD_GROUPS = [TOP_PICKS, MIXES, REPLAY];
const RECENTLY_PLAYED = '7-';
/** 最新发行 */
const NEW_RELEASES = '9-';

interface RecommendedGroup {
  readonly id: string;
  readonly title: string | null;
  readonly items: readonly unknown[];
  readonly about?: { readonly label: string; readonly album: MusicAlbum };
}

/** 带来由的卡：专辑、歌单与电台 */
type RecommendedCard = Extract<MusicForYouCard, { readonly reason: string | null }>;

const isCardGroup = ({ id, title }: RecommendedGroup): boolean =>
  title === null || CARD_GROUPS.some((prefix) => id.startsWith(prefix));

export interface ApplePersonal {
  /** 收藏里的专辑、艺人与歌单只含媒体库里有的，Apple 没有读其余收藏的接口；歌曲是全部收藏 */
  favorites(
    platform: MusicPlatform,
    input: AccountFavoriteListRequest,
    signal: AbortSignal,
  ): Promise<AccountFavoriteList>;
  favoriteKeys(platform: MusicPlatform, signal: AbortSignal): Promise<AccountFavoriteKeys>;
  setFavorite(
    platform: MusicPlatform,
    input: AccountFavoriteWrite,
    signal: AbortSignal,
  ): Promise<void>;
  writePlaylist(
    platform: MusicPlatform,
    input: AccountPlaylistWrite,
    signal: AbortSignal,
  ): Promise<AccountPlaylistWritten>;
  personal<K extends MusicPersonalKind>(
    platform: MusicPlatform,
    input: MusicPersonalRequest & { readonly kind: K },
    signal: AbortSignal,
  ): Promise<MusicPersonalResults[K]>;
}

/** 适配 Apple Music 的收藏、云端媒体库与登录态个人推荐 */
export function createApplePersonal(account: AppleAccount): ApplePersonal {
  // 首页的几类推荐同时取，出自同一份答复
  const recommendations = shareCalls((timezone, signal) =>
    account.call('recommendations', { timezone }, signal),
  );
  const loadRecommendations = (signal: AbortSignal) => recommendations(localTimezone(), signal);

  async function favorites(
    platform: MusicPlatform,
    input: AccountFavoriteListRequest,
    signal: AbortSignal,
  ): Promise<AccountFavoriteList> {
    if (platform !== APPLE_PLATFORM) throw new MusicError('unsupported');
    const offset = readAppleOffset(input.cursor);
    if (offset === null) throw new MusicError('invalid-request');
    const kind = input.kind;
    const page = { kind: LIBRARY_KINDS[kind], ...(offset > 0 ? { offset } : {}) };
    const raw = input.library
      ? await account.call(
          'library',
          { ...page, sort: kind === 'artist' ? 'name' : '-dateAdded' },
          signal,
        )
      : await account.call('favorites', page, signal);
    if (!isRecord(raw) || !Array.isArray(raw.items)) throw new MusicError('invalid-upstream');

    const read = FAVORITE_READERS[kind];
    const seen = new Set<string>();
    const items: AccountFavoriteEntry[] = [];
    for (const entry of raw.items) {
      if (items.length >= FAVORITE_PAGE_LIMIT) break;
      const parsed = read(entry);
      if (!parsed || seen.has(parsed.ref.id)) continue;
      seen.add(parsed.ref.id);
      // Apple 不给收藏的时刻，`added` 是加入媒体库的时刻
      const addedAt = input.library && isRecord(entry) ? readAppleTimestamp(entry.added) : null;
      const created = kind === 'playlist' && isRecord(entry) && entry.editable === true;
      items.push({
        kind,
        item: parsed,
        addedAt,
        ...(created ? { created: true as const } : {}),
      });
    }
    const nextCursor = isInteger(raw.nextOffset, 1) ? String(raw.nextOffset) : null;
    const reported = isInteger(raw.total) ? raw.total : 0;
    const total = Math.max(reported, offset + items.length + (nextCursor ? 1 : 0));
    return { items, nextCursor, total };
  }

  /**
   * 自己建的歌单也能收藏，所以不列 `created`，另记在 `editable`。媒体库里既不能编辑、也没有目录 ID 的歌单只有
   * 「喜爱歌曲」一张
   */
  async function favoriteKeys(
    platform: MusicPlatform,
    signal: AbortSignal,
  ): Promise<AccountFavoriteKeys> {
    async function idsOf(kind: FavoriteKind): Promise<string[]> {
      const ids: string[] = [];
      let cursor: string | null = null;
      do {
        const page: AccountFavoriteList = await favorites(platform, { kind, cursor }, signal);
        ids.push(...page.items.map((entry) => entry.item.ref.id));
        cursor = page.nextCursor;
      } while (cursor !== null && ids.length < ACCOUNT_FAVORITE_KEYS_LIMIT);
      return ids;
    }
    async function ownLists() {
      const editable: string[] = [];
      let liked: MusicPlaylist | null = null;
      let cursor: string | null = null;
      do {
        const input = { kind: 'playlist', cursor, library: true } as const;
        const page: AccountFavoriteList = await favorites(platform, input, signal);
        for (const { item, created } of page.items) {
          if (created) editable.push(item.ref.id);
          else if (item.ref.id.startsWith('p.') && 'kind' in item && 'cover' in item)
            liked ??= item;
        }
        cursor = page.nextCursor;
      } while (cursor !== null && editable.length < ACCOUNT_FAVORITE_KEYS_LIMIT);
      return { editable, ...(liked ? { liked } : {}) };
    }
    const [track, album, artist, playlist, own] = await Promise.all([
      idsOf('track'),
      idsOf('album'),
      idsOf('artist'),
      idsOf('playlist'),
      ownLists(),
    ]);
    return { track, album, artist, playlist, ...own };
  }

  async function setFavorite(
    platform: MusicPlatform,
    { kind, id, on }: AccountFavoriteWrite,
    signal: AbortSignal,
  ): Promise<void> {
    if (platform !== APPLE_PLATFORM) throw new MusicError('unsupported');
    if (!(kind === 'playlist' ? isApplePlaylistId(id) : isAppleCatalogId(id)))
      throw new MusicError('invalid-request');
    await account.call('favorite', { kind: LIBRARY_KINDS[kind], id, on }, signal);
  }

  async function writePlaylist(
    platform: MusicPlatform,
    input: AccountPlaylistWrite,
    signal: AbortSignal,
  ): Promise<AccountPlaylistWritten> {
    if (platform !== APPLE_PLATFORM) throw new MusicError('unsupported');
    if (input.op !== 'create' && !/^p\.[A-Za-z0-9]+$/.test(input.id))
      throw new MusicError('invalid-request');
    if ('tracks' in input && !input.tracks.every(isAppleCatalogId))
      throw new MusicError('invalid-request');
    const raw = await account.call('playlist-write', { ...input }, signal);
    if (!isRecord(raw) || !Array.isArray(raw.changed)) throw new MusicError('invalid-upstream');
    if (input.op !== 'create') return { changed: raw.changed };
    if (typeof raw.created !== 'string' || !isApplePlaylistId(raw.created))
      throw new MusicError('invalid-upstream');
    return {
      changed: [],
      created: {
        ref: { platform, id: raw.created },
        title: input.name,
        cover: null,
        trackCount: 0,
        kind: 'playlist',
        description: null,
        playCount: null,
        updateNote: null,
      },
    };
  }

  /**
   * 官方客户端的最近播放。Apple 给两份，一份是专辑与歌单，一份是单曲，各自新的在前，都不带播放时刻。
   * 两份之间的先后无从得知，轮流排成一份
   */
  async function personalRecent(signal: AbortSignal): Promise<MusicRecentItem[]> {
    const page = async <T>(
      kind: 'recent' | 'recently-played',
      read: (entry: unknown) => T | null,
    ): Promise<T[]> => {
      const raw = await account.call('personal', { kind }, signal);
      if (!isRecord(raw) || !Array.isArray(raw.items)) throw new MusicError('invalid-upstream');
      return raw.items.flatMap((entry: unknown) => read(entry) ?? []);
    };
    const [objects, tracks] = await Promise.all([
      page('recent', (entry): MusicRecentItem | null => {
        const found = readAppleShelfItem(entry);
        return found && found.kind !== 'station' ? { ...found, playedAt: null } : null;
      }),
      page('recently-played', (entry) => {
        const track = readAppleSong(entry);
        return track && { kind: 'track' as const, track, playedAt: null };
      }),
    ]);
    const items = Array.from({ length: Math.max(objects.length, tracks.length) }, (_, at) =>
      [objects[at], tracks[at]].flatMap((item) => item ?? []),
    ).flat();
    // 反复听的一首在单曲那份里出现几次，只留最前面的
    const first = new Map(tracks.map((item) => [item.track.ref.id, item] as const).reverse());
    return items
      .filter((item) => item.kind !== 'track' || first.get(item.track.ref.id) === item)
      .slice(0, MUSIC_PERSONAL_LIMITS.recent);
  }

  /** 推荐的各组，按 Apple 的次序 */
  async function groupsOf(signal: AbortSignal): Promise<RecommendedGroup[]> {
    const raw = await loadRecommendations(signal);
    if (!Array.isArray(raw)) throw new MusicError('invalid-upstream');
    return raw.flatMap((group: unknown): RecommendedGroup[] => {
      if (!isRecord(group) || typeof group.id !== 'string' || !Array.isArray(group.items))
        return [];
      const album = readAppleAlbum(group.about);
      const label = clipText(group.label, 200);
      const about = album && label ? { about: { label, album } } : {};
      return [{ id: group.id, title: clipText(group.title, 200), items: group.items, ...about }];
    });
  }

  /**
   * 大卡的各组合成一串卡，次序照平台，同一对象只出一张。来由照平台给的写，没有时写组名；
   * 有主要艺人的歌单只写艺人，组名在这几张上全都一样
   */
  function cardsOf(groups: readonly RecommendedGroup[]): RecommendedCard[] {
    const cards = new Map<string, RecommendedCard>();
    for (const { title, items } of groups) {
      for (const item of items) {
        const found = readAppleShelfItem(item);
        if (!found || !isRecord(item)) continue;
        const { id } = shelfRef(found);
        if (cards.has(id)) continue;
        const artists = found.kind === 'playlist' ? clipText(item.artistNames) : null;
        const reason = clipText(item.reason, 200) ?? (artists ? null : title);
        const poster = found.kind === 'album' ? applePoster(item) : {};
        cards.set(id, { ...found, reason, ...poster, ...(artists ? { artists } : {}) });
      }
    }
    return [...cards.values()].slice(0, MUSIC_PERSONAL_LIMITS['for-you']);
  }

  async function personalForYou(signal: AbortSignal): Promise<MusicForYouCard[]> {
    return cardsOf((await groupsOf(signal)).filter(isCardGroup));
  }

  /** 推荐的各组照 Apple 的标题与次序。最近播放不列，首页另有一行；没有组名的大图组以来由作标题 */
  function shelvesOf(all: readonly RecommendedGroup[]): MusicShelf[] {
    return all
      .filter(({ id }) => !id.startsWith(RECENTLY_PLAYED))
      .flatMap((group): MusicShelf[] => {
        const { id, title, items, about } = group;
        const found = new Map<string, MusicShelfItem>();
        for (const raw of items) {
          const item = readAppleShelfItem(raw);
          if (item && !found.has(shelfRef(item).id)) found.set(shelfRef(item).id, item);
        }
        const cards = isCardGroup(group) ? cardsOf([group]) : [];
        const name = title ?? cards[0]?.reason;
        return name && found.size
          ? [
              {
                id,
                title: name,
                items: [...found.values()].slice(0, MUSIC_SHELF_ITEMS),
                ...(about ? { about } : {}),
                ...(cards.length ? { cards } : {}),
              },
            ]
          : [];
      })
      .slice(0, MUSIC_PERSONAL_LIMITS.shelves);
  }

  /** 推荐里符合 `wanted` 的各组中的专辑，按平台的次序，同一张只留一份 */
  async function recommendedAlbums(
    wanted: (group: string) => boolean,
    signal: AbortSignal,
  ): Promise<MusicAlbum[]> {
    const found = new Map<string, MusicAlbum>();
    for (const { id, items } of await groupsOf(signal)) {
      if (!wanted(id)) continue;
      for (const item of items) {
        const album = readAppleAlbum(item);
        if (album && !found.has(album.ref.id)) found.set(album.ref.id, album);
      }
    }
    return [...found.values()];
  }

  async function personalAlbumPicks(signal: AbortSignal): Promise<MusicAlbum[]> {
    const albums = await recommendedAlbums(
      (group) => !group.startsWith(NEW_RELEASES) && !group.startsWith(RECENTLY_PLAYED),
      signal,
    );
    return albums.slice(0, MUSIC_PERSONAL_LIMITS['album-picks']);
  }

  async function personalArtistNew(signal: AbortSignal): Promise<MusicAlbum[]> {
    const albums = await recommendedAlbums((group) => group.startsWith(NEW_RELEASES), signal);
    return albums
      .sort((left, right) => (right.releaseDate ?? '').localeCompare(left.releaseDate ?? ''))
      .slice(0, MUSIC_PERSONAL_LIMITS['artist-new']);
  }

  /** 以种子歌曲开的电台里最先播放的一批，其中可能有种子本身 */
  async function personalSimilar(signal: AbortSignal, seed?: string): Promise<MusicTrack[]> {
    if (!seed || !isAppleCatalogId(seed)) throw new MusicError('invalid-request');
    return tracksOf('similar', seed, signal);
  }

  /** 一个电台接下来的一批曲目 */
  async function personalRadio(signal: AbortSignal, station?: string): Promise<MusicTrack[]> {
    if (!station || !isAppleStationId(station)) throw new MusicError('invalid-request');
    return tracksOf('station', station, signal);
  }

  async function tracksOf(
    kind: 'similar' | 'station',
    id: string,
    signal: AbortSignal,
  ): Promise<MusicTrack[]> {
    const raw = await account.call(kind, { id }, signal);
    if (!Array.isArray(raw)) throw new MusicError('invalid-upstream');
    const found = new Map<string, MusicTrack>();
    for (const item of raw) {
      const track = readAppleSong(item);
      if (track && !found.has(track.ref.id)) found.set(track.ref.id, track);
    }
    return [...found.values()].slice(0, MUSIC_PERSONAL_LIMITS.similar);
  }

  const PERSONAL_LOADERS: {
    readonly [K in MusicPersonalKind]: (
      signal: AbortSignal,
      seed?: string,
    ) => Promise<MusicPersonalResults[K]>;
  } = {
    'for-you': personalForYou,
    'album-picks': personalAlbumPicks,
    style: () => Promise.reject(new MusicError('unsupported')),
    radar: () => Promise.reject(new MusicError('unsupported')),
    'artist-new': personalArtistNew,
    shelves: async (signal) => shelvesOf(await groupsOf(signal)),
    recent: personalRecent,
    radio: personalRadio,
    similar: personalSimilar,
  };

  function personal<K extends MusicPersonalKind>(
    platform: MusicPlatform,
    input: MusicPersonalRequest & { readonly kind: K },
    signal: AbortSignal,
  ): Promise<MusicPersonalResults[K]> {
    if (platform !== APPLE_PLATFORM) return Promise.reject(new MusicError('unsupported'));
    return PERSONAL_LOADERS[input.kind](signal, input.seed);
  }

  return { favorites, favoriteKeys, setFavorite, writePlaylist, personal };
}
