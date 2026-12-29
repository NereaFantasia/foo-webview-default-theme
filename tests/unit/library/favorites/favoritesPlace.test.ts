import { createStore } from 'jotai/vanilla';
import { afterEach, describe, expect, it } from 'vitest';
import { installPrefStorage } from '../../../../src/kit/localPref.ts';
import {
  FAVORITES_VIEW_PREF,
  lastTabOf,
  startFavoritesPlace,
} from '../../../../src/library/favorites/favoritesPlace.ts';
import { historyAtom, startNavHistory } from '../../../../src/nav/navHistory.ts';
import { favoritesSubject, readFavoritesSubject } from '../../../../src/nav/places.ts';

const KEY = 'default-theme.favorites-view.v1';

function open(saved: string | null = null) {
  const values = new Map<string, string>();
  if (saved !== null) values.set(KEY, saved);
  installPrefStorage({
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
  });
  const store = createStore();
  const history = startNavHistory(store);
  startFavoritesPlace(store, history);
  const here = () => {
    const { place } = store.get(historyAtom);
    return place.id === 'favorites' ? readFavoritesSubject(place.subject) : place.id;
  };
  return { values, store, history, here };
}

const WY_ALBUMS = { source: 'wy', tab: 'albums' } as const;
const WY_ARTISTS = { source: 'wy', tab: 'artists' } as const;
const AM_PLAYLISTS = { source: 'am', tab: 'playlists' } as const;
const at = (subject: Parameters<typeof favoritesSubject>[0]) =>
  ({ id: 'favorites', subject: favoritesSubject(subject) }) as const;

describe('收藏页的地点', () => {
  afterEach(() => installPrefStorage(null));

  it('不指明主体去收藏页时回到上次的来源与页签，重启后也一样', () => {
    const { values, history, here } = open();
    history.navigate({ id: 'favorites' });
    expect(here()).toBeNull();
    history.navigate(at(WY_ALBUMS));
    history.navigate({ id: 'albums' });
    history.navigate({ id: 'favorites' });
    expect(here()).toEqual(WY_ALBUMS);

    const restarted = open(values.get(KEY) ?? null);
    restarted.history.navigate({ id: 'favorites' });
    expect(restarted.here()).toEqual(WY_ALBUMS);
  });

  it('换页签与来源都进历史，后退回到上一个，离开的那条不会改成新页签', () => {
    const { history, here } = open();
    history.navigate(at(WY_ALBUMS));
    history.navigate(at(WY_ARTISTS));
    history.navigate(at(AM_PLAYLISTS));
    history.back();
    expect(here()).toEqual(WY_ARTISTS);
    history.back();
    expect(here()).toEqual(WY_ALBUMS);
    history.back();
    expect(here()).toBe('home');
    // 后退看到的也算上次的位置
    history.navigate({ id: 'favorites' });
    expect(here()).toEqual(WY_ALBUMS);
  });

  it('每个来源各记各的页签，没看过的来源看第一个', () => {
    const { store, history } = open();
    history.navigate(at(WY_ARTISTS));
    history.navigate(at(AM_PLAYLISTS));
    const view = store.get(FAVORITES_VIEW_PREF.atom);
    expect(lastTabOf(view, 'wy')).toBe('artists');
    expect(lastTabOf(view, 'am')).toBe('playlists');
    expect(lastTabOf(view, 'tx')).toBe('tracks');
    expect(lastTabOf(null, 'am', 'overview')).toBe('overview');
  });

  it('存档损坏、来源认不出时按没有记录处理，认不出的页签单独略去', () => {
    for (const saved of ['', '{', '[]', '{"source":"spotify","tabs":{"wy":"albums"}}']) {
      const { history, here } = open(saved);
      history.navigate({ id: 'favorites' });
      expect(here()).toBeNull();
    }
    const { store } = open('{"source":"wy","tabs":{"wy":"podcasts","am":"albums"}}');
    expect(store.get(FAVORITES_VIEW_PREF.atom)).toEqual({ source: 'wy', tabs: { am: 'albums' } });
  });
});
