import {
  MUSIC_CATEGORIES_LIMIT,
  MUSIC_CATEGORY_BANNERS,
  MUSIC_CATEGORY_GROUPS,
  type MusicCategory,
  type MusicCategoryGroup,
  type MusicCategoryPage,
} from '../../src/server/musicCategory.ts';
import {
  bannerRef,
  MUSIC_DISCOVER_LIMITS,
  type MusicBanner,
  type MusicBannerTarget,
  type MusicDiscoverKind,
  type MusicDiscoverResults,
} from '../../src/server/musicDiscover.ts';
import { MusicError } from '../../src/server/musicError.ts';
import { isRecord, type MusicRef } from '../../src/server/musicObjects.ts';
import { MUSIC_SHELF_ITEMS, shelfRef } from '../../src/server/musicPersonal.ts';
import type { AppleHost } from './appleHost.ts';
import {
  appleArtwork,
  appleRef,
  clipText,
  isAppleCatalogId,
  readAppleAlbum,
  readAppleMusicVideo,
  readApplePlaylist,
  readAppleShelfItem,
  readAppleSong,
} from './appleRecords.ts';
import { shareCalls } from './sharedCall.ts';

/** 横幅画成 16:9 */
const BANNER_SIZE = '1080x608';
/** 类别的配图在搜索下拉里宽约 200 */
const CATEGORY_SIZE = '480x270';

/** 编辑页的一组；`kind` 是编辑给这一组定的对象种类，混排的组为 null */
interface Group {
  readonly title: string | null;
  readonly kind: string | null;
  readonly items: readonly unknown[];
}

interface Page {
  readonly banners: readonly unknown[];
  readonly groups: readonly Group[];
}

function readPage(raw: unknown): Page {
  if (!isRecord(raw) || !Array.isArray(raw.banners) || !Array.isArray(raw.groups))
    throw new MusicError('invalid-upstream');
  return {
    banners: raw.banners,
    groups: raw.groups.flatMap((group: unknown): Group[] => {
      if (!isRecord(group) || !Array.isArray(group.items)) return [];
      const kinds: unknown[] = Array.isArray(group.kinds) ? group.kinds : [];
      const [kind] = kinds;
      return [
        {
          title: clipText(group.title, 200),
          kind: kinds.length === 1 && typeof kind === 'string' ? kind : null,
          items: group.items,
        },
      ];
    }),
  };
}

/** 读得出的各项，同一对象只留一份，最多 `limit` 项 */
function readAll<T>(
  items: readonly unknown[],
  read: (item: unknown) => T | null,
  refOf: (item: T) => MusicRef,
  limit: number,
): T[] {
  const found = new Map<string, T>();
  for (const raw of items) {
    if (found.size >= limit) break;
    const item = read(raw);
    if (item && !found.has(refOf(item).id)) found.set(refOf(item).id, item);
  }
  return [...found.values()];
}

function readBanner(raw: unknown): MusicBanner | null {
  if (!isRecord(raw)) return null;
  const image = appleArtwork(raw.image, BANNER_SIZE);
  const label = clipText(raw.label, 64);
  const album = readAppleAlbum(raw.item);
  const playlist = album ? null : readApplePlaylist(raw.item);
  const target: MusicBannerTarget | null = album
    ? { kind: 'album', album }
    : playlist && { kind: 'playlist', playlist };
  return image && label && target ? { label, image, target } : null;
}

function readCategory(raw: unknown): MusicCategory | null {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !isAppleCatalogId(raw.id)) return null;
  const title = clipText(raw.name, 200);
  return title
    ? { ref: appleRef(raw.id), title, image: appleArtwork(raw.image, CATEGORY_SIZE) }
    : null;
}

/** 有歌曲的组只留歌曲，其余的组留专辑、歌单与电台。没有标题、两类都没有的组（只含 MV 或艺人）答 null */
function readCategoryGroup({ title, items }: Group, id: string): MusicCategoryGroup | null {
  if (!title) return null;
  const tracks = readAll(
    items,
    (item) => readAppleSong(item),
    (track) => track.ref,
    MUSIC_SHELF_ITEMS,
  );
  if (tracks.length) return { id, title, kind: 'tracks', tracks };
  const objects = readAll(items, readAppleShelfItem, shelfRef, MUSIC_SHELF_ITEMS);
  return objects.length ? { id, title, kind: 'objects', items: objects } : null;
}

/** 从第一组歌曲起的各组。Apple 在它前面放当周的主题策划，后面依次是新专辑、更新的歌单与其他策划 */
function afterNewSongs(groups: readonly Group[]): readonly Group[] {
  const at = groups.findIndex((group) => group.kind === 'songs');
  return at < 0 ? [] : groups.slice(at);
}

/** 从「新发现」页取的公共推荐。各地区与各语言的标题不同，按各组的对象种类与先后认 */
export function createAppleBrowse(host: AppleHost) {
  const load = shareCalls((storefront, signal) =>
    host.call('browse', { storefront }, signal).then(readPage),
  );
  const from =
    <T>(pick: (page: Page) => T) =>
    async (storefront: string, signal: AbortSignal) =>
      pick(await load(storefront, signal));

  return {
    banners: from(({ banners }) =>
      readAll(banners, readBanner, bannerRef, MUSIC_DISCOVER_LIMITS.banners),
    ),
    'new-tracks': from(({ groups }) =>
      readAll(
        afterNewSongs(groups)[0]?.items ?? [],
        (item) => readAppleSong(item),
        (track) => track.ref,
        MUSIC_DISCOVER_LIMITS['new-tracks'],
      ),
    ),
    // 新歌之后、更新的歌单之前的几组专辑：本周新发行、新近发布
    'new-albums': from(({ groups }) => {
      const rest = afterNewSongs(groups);
      const end = rest.findIndex((group) => group.kind === 'playlists');
      return readAll(
        rest
          .slice(0, end < 0 ? rest.length : end)
          .flatMap((group) => (group.kind === 'albums' ? group.items : [])),
        (item) => readAppleAlbum(item),
        (album) => album.ref,
        MUSIC_DISCOVER_LIMITS['new-albums'],
      );
    }),
    playlists: from(({ groups }) =>
      readAll(
        afterNewSongs(groups).find((group) => group.kind === 'playlists')?.items ?? [],
        (item) => readApplePlaylist(item),
        (playlist) => playlist.ref,
        MUSIC_DISCOVER_LIMITS.playlists,
      ),
    ),
    videos: from(({ groups }) =>
      readAll(
        groups.find((group) => group.kind === 'music-videos')?.items ?? [],
        readAppleMusicVideo,
        (track) => track.ref,
        MUSIC_DISCOVER_LIMITS.videos,
      ),
    ),
  } satisfies {
    readonly [K in Exclude<MusicDiscoverKind, 'charts'>]: (
      storefront: string,
      signal: AbortSignal,
    ) => Promise<MusicDiscoverResults[K]>;
  };
}

/** 搜索页的「类别浏览」与各类别的页面 */
export function createAppleCategories(host: AppleHost) {
  return {
    async categories(storefront: string, signal: AbortSignal): Promise<MusicCategory[]> {
      const raw = await host.call('categories', { storefront }, signal);
      if (!Array.isArray(raw)) throw new MusicError('invalid-upstream');
      return readAll(raw, readCategory, (item) => item.ref, MUSIC_CATEGORIES_LIMIT);
    },
    async category(
      storefront: string,
      id: string,
      signal: AbortSignal,
    ): Promise<MusicCategoryPage> {
      if (!isAppleCatalogId(id)) throw new MusicError('invalid-request');
      const page = readPage(await host.call('category', { storefront, id }, signal));
      return {
        banners: readAll(page.banners, readBanner, bannerRef, MUSIC_CATEGORY_BANNERS),
        groups: page.groups
          .flatMap((group, index) => readCategoryGroup(group, String(index)) ?? [])
          .slice(0, MUSIC_CATEGORY_GROUPS),
      };
    },
  };
}
