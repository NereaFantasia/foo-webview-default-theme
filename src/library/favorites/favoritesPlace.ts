import { defineLocalPref, recordOf, storedRecord } from '../../kit/localPref.ts';
import type { Store } from '../../kit/store.ts';
import { historyAtom, type NavHistoryService } from '../../nav/navHistory.ts';
import {
  FAVORITE_SOURCES,
  FAVORITE_TABS,
  favoritesSubject,
  readFavoritesSubject,
  type FavoriteSource,
  type FavoriteTab,
} from '../../nav/places.ts';

/** 收藏页上次停在哪里：看的来源，与每个来源各自的分类 */
export interface FavoritesView {
  readonly source: FavoriteSource;
  readonly tabs: Readonly<Partial<Record<FavoriteSource, FavoriteTab>>>;
}

/** 还没有打开过某个来源或页签时为 null */
export const FAVORITES_VIEW_PREF = defineLocalPref<FavoritesView | null>({
  key: 'default-theme.favorites-view.v1',
  fallback: null,
  parse(raw) {
    const saved = storedRecord(raw);
    const source = FAVORITE_SOURCES.find((item) => item === saved.source);
    if (!source) return undefined;
    const tabs = recordOf(saved.tabs);
    return {
      source,
      tabs: Object.fromEntries(
        FAVORITE_SOURCES.flatMap((item) => {
          const tab = FAVORITE_TABS.find((name) => name === tabs[item]);
          return tab ? [[item, tab]] : [];
        }),
      ),
    };
  },
  format: (view) => JSON.stringify(view),
});

/** 某个来源上次看的分类，没有记录时是 `first` */
export const lastTabOf = (
  view: FavoritesView | null,
  source: FavoriteSource,
  first: FavoriteTab = 'tracks',
): FavoriteTab => view?.tabs[source] ?? first;

/**
 * 去收藏页没有指明主体时，回到上次的来源与页签。记忆跟着当前地点更新，不在跳转前先写：历史离开一条记录时
 * 会按 `current` 改写它，提前写会把上一个页签的记录改成新页签的。答停止函数
 */
export function startFavoritesPlace(
  store: Store,
  history: Pick<NavHistoryService, 'registerSubject'>,
): () => void {
  FAVORITES_VIEW_PREF.load(store);
  const follow = () => {
    const { place } = store.get(historyAtom);
    const seen = place.id === 'favorites' ? readFavoritesSubject(place.subject) : null;
    if (!seen) return;
    const view = store.get(FAVORITES_VIEW_PREF.atom);
    if (view?.source === seen.source && view.tabs[seen.source] === seen.tab) return;
    FAVORITES_VIEW_PREF.set(store, {
      source: seen.source,
      tabs: { ...view?.tabs, [seen.source]: seen.tab },
    });
  };
  const offSubject = history.registerSubject('favorites', {
    current() {
      const { place } = store.get(historyAtom);
      if (place.id === 'favorites') return place.subject ?? null;
      const view = store.get(FAVORITES_VIEW_PREF.atom);
      return view && favoritesSubject({ source: view.source, tab: lastTabOf(view, view.source) });
    },
    exists: () => true,
  });
  const offHistory = store.sub(historyAtom, follow);
  follow();
  return () => {
    offHistory();
    offSubject();
  };
}
