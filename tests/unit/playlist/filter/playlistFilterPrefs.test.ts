import { createStore } from 'jotai/vanilla';
import { expect, it } from 'vitest';
import type { PrefStorage } from '../../../../src/kit/localPref.ts';
import { startPlaylistFilterPane } from '../../../../src/playlist/filter/playlistFilterPrefs.ts';

it('筛选栏的开合、次序与折叠存在本机，重建服务读回，坏值回缺省', () => {
  const saved = new Map<string, string>();
  const storage: PrefStorage = {
    getItem: (key) => saved.get(key) ?? null,
    setItem: (key, value) => {
      saved.set(key, value);
    },
  };
  const start = () => {
    const store = createStore();
    const pane = startPlaylistFilterPane(store, storage);
    return {
      pane,
      state: () => [store.get(pane.open), store.get(pane.order), [...store.get(pane.folded)]],
    };
  };
  const fallback = [false, ['decade', 'genre', 'artist'], []];
  const first = start();
  expect(first.state()).toEqual(fallback);
  first.pane.setOpen(true);
  first.pane.setOrder(['artist', 'decade', 'genre']);
  first.pane.toggleFolded('decade');
  expect(start().state()).toEqual([true, ['artist', 'decade', 'genre'], ['decade']]);
  for (const key of saved.keys()) saved.set(key, 'invalid');
  expect(start().state()).toEqual(fallback);
});
