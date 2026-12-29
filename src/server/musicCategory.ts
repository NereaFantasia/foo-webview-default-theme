import { bannerRef, readBanner, readList, type MusicBanner } from './musicDiscover.ts';
import {
  isHttpUrl,
  isRecord,
  isText,
  readMusicRef,
  readMusicTrack,
  type MusicRef,
  type MusicTrack,
} from './musicObjects.ts';
import {
  MUSIC_SHELF_ITEMS,
  readShelfItem,
  shelfRef,
  type MusicShelfItem,
} from './musicPersonal.ts';

// 平台搜索页列出的类别与各类别的页面：不登录也能取，按地区编排

/** 类别最多这么多个 */
export const MUSIC_CATEGORIES_LIMIT = 80;
/** 类别页最多带这么多张横幅、这么多组 */
export const MUSIC_CATEGORY_BANNERS = 16;
export const MUSIC_CATEGORY_GROUPS = 40;

/** 搜索页的一个类别，如「国语流行」「减压」 */
export interface MusicCategory {
  readonly ref: MusicRef;
  /** 平台给的名字，原样显示 */
  readonly title: string;
  /** 16:9 的配图，图上没有文字；平台没给时为 null */
  readonly image: string | null;
}

/** 类别页的一组：一组歌曲，或专辑、歌单与电台混排。标题由平台给，原样显示；最多 `MUSIC_SHELF_ITEMS` 项 */
export type MusicCategoryGroup = { readonly id: string; readonly title: string } & (
  | { readonly kind: 'tracks'; readonly tracks: readonly MusicTrack[] }
  | { readonly kind: 'objects'; readonly items: readonly MusicShelfItem[] }
);

export interface MusicCategoryPage {
  readonly banners: readonly MusicBanner[];
  /** 平台的次序，没有空的组 */
  readonly groups: readonly MusicCategoryGroup[];
}

function readCategory(value: unknown): MusicCategory | null {
  if (!isRecord(value) || !isText(value.title, 200)) return null;
  const ref = readMusicRef(value.ref);
  const { title, image } = value;
  return ref && (image === null || isHttpUrl(image)) ? { ref, title, image } : null;
}

export function readMusicCategories(value: unknown): MusicCategory[] | null {
  return readList(value, readCategory, (item) => item.ref, MUSIC_CATEGORIES_LIMIT);
}

function readGroup(value: unknown): MusicCategoryGroup | null {
  if (!isRecord(value) || !isText(value.id, 256) || !isText(value.title, 200)) return null;
  const { id, title } = value;
  if (value.kind === 'tracks') {
    const tracks = readList(value.tracks, readMusicTrack, (track) => track.ref, MUSIC_SHELF_ITEMS);
    return tracks?.length ? { id, title, kind: 'tracks', tracks } : null;
  }
  const items =
    value.kind === 'objects'
      ? readList(value.items, readShelfItem, shelfRef, MUSIC_SHELF_ITEMS)
      : null;
  return items?.length ? { id, title, kind: 'objects', items } : null;
}

export function readMusicCategoryPage(value: unknown): MusicCategoryPage | null {
  if (
    !isRecord(value) ||
    !Array.isArray(value.groups) ||
    value.groups.length > MUSIC_CATEGORY_GROUPS
  )
    return null;
  const banners = readList(value.banners, readBanner, bannerRef, MUSIC_CATEGORY_BANNERS);
  if (!banners) return null;
  const groups: MusicCategoryGroup[] = [];
  for (const raw of value.groups) {
    const group = readGroup(raw);
    if (!group || groups.some((known) => known.id === group.id)) return null;
    groups.push(group);
  }
  return { banners, groups };
}
