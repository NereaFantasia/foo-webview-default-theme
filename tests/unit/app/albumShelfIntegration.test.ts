import { createStore } from 'jotai/vanilla';
import { describe, expect, it } from 'vitest';
import { albumShelfSource } from '../../../src/app/albumShelfIntegration.ts';
import { startDragOut } from '../../../src/host/dragOut.ts';
import { shelfQueryAtom } from '../../../src/immersive/jewel-case/albumShelf.ts';
import { setShelfSort } from '../../../src/immersive/jewel-case/arrangement.ts';
import { startAlbumServices } from '../../../src/library/albumServices.ts';
import { startTrackActions } from '../../../src/track/trackActions.ts';
import { albumsAnswer, albumTracksAnswer } from '../../fixtures/albumLibrary.ts';
import { createMemoryConfigWriter } from '../../fixtures/dataWriter.ts';
import { albumRow } from '../../fixtures/libraryRows.ts';
import { makeTrack } from '../../fixtures/tracks.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

const ALBUMS = [
  albumRow('Kind of Blue', 'Miles Davis', { year: '1959' }),
  albumRow('Abbey Road', 'The Beatles', { year: '1969' }),
  albumRow('Blue', 'Joni Mitchell', { year: '1971' }),
];

// 替身不取曲目、不取统计，不开菜单
const NO_LIST = {
  tracks: { want: () => () => {} },
  stats: { probe: () => Promise.resolve(), fetch: () => Promise.resolve() },
  menu: { prepare: () => Promise.resolve() },
};

async function shelfOf() {
  const host = installFakeHost();
  host.answer('library.getAlbums', albumsAnswer(ALBUMS));
  const store = createStore();
  const trackActions = startTrackActions(store, { record: () => {} }, host.fb);
  const services = startAlbumServices(
    store,
    startDragOut(host.fb),
    trackActions,
    host.fb,
    createMemoryConfigWriter(host.fb),
  );
  await services.browse.ready;
  const shelf = albumShelfSource(store, services, NO_LIST, trackActions, host.fb);
  const names = () => store.get(shelf.albums).albums.map((album) => album.name);
  return { host, store, shelf, names, dispose: () => services.dispose() };
}

describe('albumShelfSource', () => {
  it('架上按搜索词筛：多个词都要落在专辑名、专辑艺人或年份里，不分大小写', async () => {
    const { store, names, dispose } = await shelfOf();
    store.set(shelfQueryAtom, 'BLUE');
    expect(names()).toEqual(['Blue', 'Kind of Blue']);
    store.set(shelfQueryAtom, 'blue 1959');
    expect(names()).toEqual(['Kind of Blue']);
    store.set(shelfQueryAtom, 'nothing');
    expect(names()).toEqual([]);
    dispose();
  });

  // 队列的 CD 展开时用：架上正搜着别的也要能找到，也不为一张专辑读整库
  it('由曲目找到所在的专辑并只取这一张的曲目，不受搜索词影响；不在库里的专辑没有', async () => {
    const { host, store, shelf, dispose } = await shelfOf();
    host.answer('library.getAlbumTracks', albumTracksAnswer);
    store.set(shelfQueryAtom, 'nothing');
    const albumOf = store.get(shelf.albumOf);
    const track = (album: string) =>
      makeTrack({ album, albumArtist: 'Miles Davis', artist: 'Miles Davis' });
    const album = albumOf(track('Kind of Blue'));
    expect(album?.name).toBe('Kind of Blue');
    if (!album) return;
    const tracks = await shelf.readAlbum(album);
    expect(tracks.map(({ title }) => title)).toEqual(['Kind of Blue 1', 'Kind of Blue 2']);
    expect(albumOf(track('Milestones'))).toBeNull();
    dispose();
  });

  it('缺省按专辑艺人从 A 起；按年份时新的在前，方向随字段固定', async () => {
    const { store, names, dispose } = await shelfOf();
    expect(names()).toEqual(['Blue', 'Kind of Blue', 'Abbey Road']);
    setShelfSort(store, 'year');
    expect(names()).toEqual(['Blue', 'Abbey Road', 'Kind of Blue']);
    setShelfSort(store, 'name');
    expect(names()).toEqual(['Abbey Road', 'Blue', 'Kind of Blue']);
    dispose();
  });

  it('存着按添加时间排、foo_playcount 却不可用时，架上按专辑艺人排', async () => {
    const { store, shelf, names, dispose } = await shelfOf();
    setShelfSort(store, 'added');
    expect(store.get(shelf.statsAvailable)).not.toBe(true);
    expect(names()).toEqual(['Blue', 'Kind of Blue', 'Abbey Road']);
    dispose();
  });

  // 时间轴的刻度按排序字段分节：清单带着实际用的排序字段与各张的节，与架上的次序逐张对应
  it('清单带着各张在时间轴上的节：按专辑艺人是首字母，按年份是年份', async () => {
    const { store, shelf, dispose } = await shelfOf();
    expect(store.get(shelf.albums)).toMatchObject({
      sort: 'albumArtist',
      sections: ['J', 'M', 'T'],
    });
    setShelfSort(store, 'year');
    expect(store.get(shelf.albums)).toMatchObject({
      sort: 'year',
      sections: ['1971', '1969', '1959'],
    });
    dispose();
  });

  // 统计不可用时架上实际按专辑艺人排，轴上写的排序名与节也跟着实际的走
  it('存着按添加时间排、foo_playcount 不可用时，节按专辑艺人的首字母', async () => {
    const { store, shelf, dispose } = await shelfOf();
    setShelfSort(store, 'added');
    expect(store.get(shelf.albums)).toMatchObject({
      sort: 'albumArtist',
      sections: ['J', 'M', 'T'],
    });
    dispose();
  });
});
