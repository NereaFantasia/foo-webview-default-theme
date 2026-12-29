import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it } from 'vitest';
import type { PrefStorage } from '../../../../src/kit/localPref.ts';
import { mainHistoryAtom, startNavHistory } from '../../../../src/nav/navHistory.ts';
import type { OpenResult } from '../../../../src/nav/objectOpener.ts';
import { startCardRecall } from '../../../../src/shell/right-card/cardRecall.ts';
import { startRightCard } from '../../../../src/shell/right-card/rightCard.ts';

const memory = (): PrefStorage => {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
  };
};

function setup(initial?: Parameters<typeof startNavHistory>[3], storage = memory()) {
  const store = createStore();
  const main = startNavHistory(store, { id: 'albums' }, undefined, initial);
  const card = startRightCard(store, { wide: atom(true) }, storage);
  const recall = startCardRecall(store, card, main);
  const openSong = (result: OpenResult = 'done') =>
    recall.openAside(async () => {
      if (result === 'done') main.navigate({ id: 'song', subject: 'a' });
      return result;
    });
  return { store, main, card, recall, storage, openSong, form: () => store.get(card.view).form };
}

describe('从右侧卡打开的页面', () => {
  it('打开后收起右侧卡，后退还原，前进再收起；别的页不受影响', async () => {
    const { store, main, card, recall, openSong, form } = setup();
    card.toggle('info');
    await openSong();
    expect(form()).toBe('none');
    main.back();
    expect(form()).toBe('docked');
    expect(store.get(card.view).prefs.page).toBe('info');
    expect(store.get(recall.forwardsMain)).toBe(true);
    main.forward();
    expect(form()).toBe('none');
    main.navigate({ id: 'songs' });
    expect(form()).toBe('none');
    expect(store.get(recall.forwardsMain)).toBe(false);
  });

  it('在打开的页面里又开了右侧卡：回到那一页时照离开时的样子', async () => {
    const { main, card, openSong, form } = setup();
    card.toggle('info');
    await openSong();
    card.toggle('lyrics');
    main.back();
    main.forward();
    expect(form()).toBe('docked');
  });

  it('页面没打开时右侧卡不动', async () => {
    const { card, openSong, form } = setup();
    card.toggle('info');
    await openSong('failed');
    expect(form()).toBe('docked');
  });

  it('刷新后仍能还原', async () => {
    const before = setup();
    before.card.toggle('info');
    await before.openSong();
    const saved = before.main.exportStack();
    const after = setup(saved, before.storage);
    expect(after.store.get(mainHistoryAtom).place.id).toBe('song');
    expect(after.form()).toBe('none');
    after.main.back();
    expect(after.form()).toBe('docked');
  });
});
