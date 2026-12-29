import { atom, type Atom } from 'jotai/vanilla';
import { serviceKey } from '../../kit/serviceKey.ts';
import type { Store } from '../../kit/store.ts';
import type { MusicClient } from '../../playback/musicClient.ts';
import { musicSourcesAtom, type MusicStatusService } from '../../playback/musicStatus.ts';
import { PREFERRED_PLATFORM } from '../../playback/preferredPlatform.ts';
import { SEARCH_ONLINE } from '../../playback/searchOnlinePref.ts';
import type { MusicCategory, MusicCategoryPage } from '../../server/musicCategory.ts';
import type { MusicPlatform, MusicRef } from '../../server/musicObjects.ts';
import { statusSource } from '../../server/musicProtocol.ts';
import { createOnlineRead, LOADING, type OnlineRead } from '../home/onlineRead.ts';

/** 留几个类别的页面，后退、前进回来时直接显示 */
const KEPT_PAGES = 6;

export interface MusicCategoriesService {
  /**
   * 搜索下拉列出的类别，取自此刻的搜索来源，它没有类别时取自首选平台；都没有或搜索时不包含在线音乐时为 null
   */
  readonly list: Atom<OnlineRead<readonly MusicCategory[]> | null>;
  /** 取 `list`：没取到过或过了有效期才取 */
  load(): void;
  page(ref: MusicRef): Atom<OnlineRead<MusicCategoryPage>>;
  /** 取一个类别的页面，规则同 `load`；上次失败的先回到读取中 */
  loadPage(ref: MusicRef): void;
  dispose(): void;
}

export interface MusicCategoriesDeps {
  readonly client: Pick<MusicClient, 'categories' | 'category'>;
  readonly status: Pick<MusicStatusService, 'state'>;
  /** 此刻的搜索来源 */
  readonly platform: Atom<MusicPlatform>;
  readonly now?: () => number;
}

/** 平台搜索页的类别与各类别的页面 */
export function startMusicCategories(
  store: Store,
  { client, status, platform, now }: MusicCategoriesDeps,
): MusicCategoriesService {
  const lifetime = new AbortController();
  const context = { signal: lifetime.signal, now };
  const readList = (from: MusicPlatform) =>
    createOnlineRead(store, context, (signal) => client.categories(from, { signal }));
  const readPage = (ref: MusicRef) =>
    createOnlineRead(store, context, (signal) => client.category(ref, { signal }));
  const lists = new Map<MusicPlatform, ReturnType<typeof readList>>();
  const pages = new Map<string, ReturnType<typeof readPage>>();

  const listOf = (from: MusicPlatform) => {
    const found = lists.get(from) ?? readList(from);
    lists.set(from, found);
    return found;
  };
  const pageOf = (ref: MusicRef) => {
    const key = `${ref.platform}:${ref.id}`;
    const found = pages.get(key) ?? readPage(ref);
    pages.delete(key);
    pages.set(key, found);
    for (const old of pages.keys()) {
      if (pages.size <= KEPT_PAGES) break;
      pages.delete(old);
    }
    return found;
  };
  /** 搜索来源与首选平台中能列出类别的第一个，没有时为 null */
  const offered = atom((get) => {
    const read = get(status.state);
    if (!get(SEARCH_ONLINE.atom) || !get(musicSourcesAtom) || read.status !== 'ready') return null;
    for (const from of [get(platform), get(PREFERRED_PLATFORM.atom)]) {
      const source = from && statusSource(read.music, from);
      if (source?.capabilities.categories && !source.unavailable) return from;
    }
    return null;
  });

  return {
    list: atom((get) => {
      const from = get(offered);
      return from && get(listOf(from).state);
    }),
    load() {
      const from = store.get(offered);
      if (from) void listOf(from).load();
    },
    page: (ref) => pageOf(ref).state,
    loadPage(ref) {
      const page = pageOf(ref);
      if (store.get(page.state).status === 'failed') store.set(page.state, LOADING);
      void page.load();
    },
    dispose: () => lifetime.abort(),
  };
}

export const musicCategoriesKey = serviceKey<MusicCategoriesService>('musicCategories');
