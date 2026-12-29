import { createStore } from 'jotai/vanilla';
import { describe, expect, it } from 'vitest';
import { personKind } from '../../../../src/library/search/personKind.ts';
import { historyAtom, startNavHistory } from '../../../../src/nav/navHistory.ts';
import { startObjectOpener, type ObjectOpener } from '../../../../src/nav/objectOpener.ts';
import { searchSubject } from '../../../../src/nav/places.ts';
import { READY_KINDS } from '../../../fixtures/objectKinds.ts';
import { trackRow } from '../../../fixtures/libraryRows.ts';
import { installFakeHost } from '../../../fixtures/unitHost.ts';

function setup(artists: readonly string[]) {
  const store = createStore();
  const history = startNavHistory(store, { id: 'songs' });
  const host = installFakeHost();
  const track = { ...trackRow('Album', 'Song'), artists: [...artists] };
  host.answer('library.query', { success: true, total: 1, tracks: [track] });
  const person = personKind({ history, open: (ref) => objects.open(ref) }, host.fb);
  const objects: ObjectOpener = startObjectOpener(store, {
    history,
    kinds: { ...READY_KINDS, person },
  });
  return {
    objects,
    place: () => store.get(historyAtom).place,
  };
}

const NAME = 'Maurits"禅"Cornelis';

describe('制作名单里只有名字的人', () => {
  it('媒体库里有这位艺人时去艺人页，名字带双引号也认得', async () => {
    const { objects, place } = setup(['Someone', NAME]);
    await expect(objects.open({ kind: 'person', name: NAME, online: false })).resolves.toBe('done');
    expect(place()).toEqual({ id: 'artists', subject: NAME });
  });

  it('只是名字相近时不当作同一位，改为在媒体库里搜', async () => {
    const { objects, place } = setup([`${NAME} Trio`]);
    await objects.open({ kind: 'person', name: NAME, online: false });
    expect(place()).toEqual({ id: 'search', subject: NAME });
  });

  it('在线曲目的在在线音乐里搜，不看媒体库', async () => {
    const { objects, place } = setup([NAME]);
    await objects.open({ kind: 'person', name: NAME, online: true });
    expect(place()).toEqual({
      id: 'search',
      subject: searchSubject({ text: NAME, category: 'all', scope: 'online' }),
    });
  });

  it('名字里没有可搜的字时不可点', () => {
    const { objects } = setup([]);
    expect(objects.availability({ kind: 'person', name: '"', online: false })).not.toBe('ready');
  });
});
