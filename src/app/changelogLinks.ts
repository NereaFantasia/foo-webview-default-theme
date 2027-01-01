import type { MiniWindowService } from '../host/miniWindow.ts';
import { serviceKey } from '../kit/serviceKey.ts';
import type { Store } from '../kit/store.ts';
import type { NavHistoryService } from '../nav/navHistory.ts';
import type { PlaceId } from '../nav/places.ts';
import { musicSourcesAtom } from '../playback/musicStatus.ts';
import { SETTINGS_INDEX, type SettingsEntry } from '../settings/settingsIndex.ts';
import {
  SETTINGS_SECTIONS,
  SETTINGS_SUBPAGES,
  type SettingsNavService,
} from '../settings/settingsNav.ts';
import {
  RIGHT_CARD_PAGES,
  shownPageOf,
  type RightCardPage,
  type RightCardService,
} from '../shell/right-card/rightCard.ts';
import type { ThemeLinks } from '../update/ChangelogDialog.tsx';

/** 能直接打开的地点；`nowPlaying` 是沉浸视图。带主体的地点缺少主体时打开它的总览 */
const PLACES = [
  'home',
  'discover',
  'favorites',
  'downloads',
  'recent',
  'artists',
  'albums',
  'songs',
  'genres',
  'folders',
  'playlists',
  'video',
  'nowPlaying',
] as const satisfies readonly PlaceId[];
const ONLINE_PLACES: readonly PlaceId[] = ['discover', 'favorites', 'downloads'];

export type ThemeLink =
  | { readonly kind: 'place'; readonly id: (typeof PLACES)[number] }
  | {
      readonly kind: 'settings';
      readonly page: SettingsEntry['page'];
      readonly entry: SettingsEntry | null;
    }
  | { readonly kind: 'card'; readonly page: RightCardPage }
  | { readonly kind: 'mini' };

/**
 * 更新内容里 `theme:` 开头的目标：
 * - `theme:<地点>`，如 `theme:songs`
 * - `theme:settings/<分区或子页>`，后面可接 `#<设置项标题的文案键>` 定位到这一项
 * - `theme:card/<右侧卡的页>`
 * - `theme:mini` 是迷你播放器
 *
 * 这个版本里没有的目标返回 null
 */
export function readThemeLink(target: string): ThemeLink | null {
  const match = /^theme:([a-zA-Z]+)(?:\/([a-zA-Z]+))?(?:#([a-zA-Z.]+))?$/.exec(target);
  const [, root, part, item] = match ?? [];
  if (root === 'settings') {
    const page = [...SETTINGS_SECTIONS, ...SETTINGS_SUBPAGES].find((known) => known === part);
    if (!page) return null;
    if (item === undefined) return { kind: 'settings', page, entry: null };
    const found = SETTINGS_INDEX.filter((known) => known.title === item);
    // 更新内容里保留旧版本写下的位置，设置项换了分区时打开它现在所在的分区
    const entry = found.find((known) => known.page === page) ?? found[0];
    return entry ? { kind: 'settings', page: entry.page, entry } : null;
  }
  if (item !== undefined) return null;
  if (root === 'card') {
    const page = RIGHT_CARD_PAGES.find((known) => known === part);
    return page ? { kind: 'card', page } : null;
  }
  if (part !== undefined) return null;
  if (root === 'mini') return { kind: 'mini' };
  const id = PLACES.find((known) => known === root);
  return id ? { kind: 'place', id } : null;
}

export interface ThemeLinkDeps {
  readonly history: Pick<NavHistoryService, 'navigate'>;
  readonly settingsNav: Pick<SettingsNavService, 'open'>;
  readonly card: Pick<RightCardService, 'toggle' | 'view'>;
  readonly mini: Pick<MiniWindowService, 'enter'>;
}

/** 目标在这个版本里存在，在线音乐的页面还要有来源，才打得开 */
export function startThemeLinks(store: Store, deps: ThemeLinkDeps): ThemeLinks {
  const reachable = (target: string): ThemeLink | null => {
    const link = readThemeLink(target);
    if (link?.kind !== 'place' || !ONLINE_PLACES.includes(link.id)) return link;
    return store.get(musicSourcesAtom) ? link : null;
  };
  return {
    available: (target) => reachable(target) !== null,
    open(target) {
      const link = reachable(target);
      if (!link) return;
      switch (link.kind) {
        case 'place':
          deps.history.navigate({ id: link.id });
          return;
        case 'settings':
          deps.settingsNav.open(link.page, link.entry?.title);
          return;
        case 'card': {
          // 停在这一页时再点会收起；只是预览着的那次点击会让它停靠
          const view = store.get(deps.card.view);
          if (view.peeking || shownPageOf(view) !== link.page) deps.card.toggle(link.page);
          return;
        }
        case 'mini':
          void deps.mini.enter();
      }
    },
  };
}

export const themeLinksKey = serviceKey<ThemeLinks>('themeLinks');
