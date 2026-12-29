import type { LibraryTrack } from 'foo-webview-sdk';
import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it, onTestFinished } from 'vitest';
import { albumKeyOf, type AlbumKey } from '../../../../src/host/libraryContract.ts';
import { albumEntriesAtom } from '../../../../src/immersive/jewel-case/albumEntries.ts';
import type { ShelfAlbums } from '../../../../src/immersive/jewel-case/albumShelf.ts';
import { caseShift, caseTableOf } from '../../../../src/immersive/jewel-case/caseTable.ts';
import { startPlayback } from '../../../../src/playback/playback.ts';
import { queueCoverKey } from '../../../../src/playback/queue/queueCovers.ts';
import { albumRow, albumTrackRow } from '../../../fixtures/libraryRows.ts';
import { installFakeHost } from '../../../fixtures/unitHost.ts';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const BLUE = albumRow('Blue', 'Joni Mitchell', { year: '1971-06-22' });
const HEJIRA = albumRow('Hejira', 'Joni Mitchell');
const BLUE_TRACKS: LibraryTrack[] = [
  albumTrackRow('Blue', 'Joni Mitchell', 'All I Want', { trackNumber: 1, duration: 212 }),
  albumTrackRow('Blue', 'Joni Mitchell', 'My Old Man', { trackNumber: 2, duration: 213 }),
];

/** 专辑状态的数据，整库曲目可以通过参数指定，三项数据都可以在用例中替换 */
function shelfOf(tracks: ReadonlyMap<AlbumKey, readonly LibraryTrack[]> = new Map()) {
  const albums = atom<ShelfAlbums>({
    status: 'ready',
    enabled: true,
    albums: [BLUE, HEJIRA],
    sort: 'year',
    sections: ['1971', ''],
  });
  const playing = atom<AlbumKey | null>(null);
  const byAlbum = atom(tracks);
  return { albums, playing, tracks: byAlbum };
}

/** 使宿主报告正在播放 Blue 的第二首，返回已连接播放服务的 store */
async function playingMyOldMan() {
  const host = installFakeHost();
  host.answer('playback.getState', {
    success: true,
    state: 'playing',
    canSeek: true,
    canPause: true,
  });
  host.answer('playback.getCurrentTrack', { success: true, found: true, track: BLUE_TRACKS[1] });
  const store = createStore();
  const playback = startPlayback(store, host.fb);
  onTestFinished(() => playback.dispose());
  await playback.ready;
  await settle();
  return store;
}

describe('专辑架换表与封面更新', () => {
  it('按身份保留展开项，其次按浏览键定位，筛掉浏览项后跟随正在播放的专辑', () => {
    const store = createStore();
    const shelf = shelfOf();
    store.set(shelf.playing, albumKeyOf(HEJIRA));
    const [blue, hejira] = store.get(albumEntriesAtom(shelf));
    if (!blue || !hejira) throw new Error('专辑架缺少条目');
    const before = caseTableOf([blue, hejira], 512);
    const table = caseTableOf([hejira, { ...blue, key: 'new-blue' }], 512);
    expect(caseShift(before, table, 0, 1)).toBe(1);
    expect(caseShift(table, table, 1, 0)).toBe(0);
    expect(table.select(blue.id, hejira.key)).toBe(1);
    expect(table.select(null, 'new-blue')).toBe(1);
    expect(table.select(null, blue.key)).toBe(0);
    expect(before.select(null, 'missing')).toBe(1);
  });

  it('按路径和尺寸取最新封面，区分等待、缺图和旧排序的迟到应答', () => {
    const store = createStore();
    const [blue, hejira] = store.get(albumEntriesAtom(shelfOf()));
    if (!blue?.cover || !hejira) throw new Error('专辑架缺少条目');
    const table = caseTableOf([hejira, blue, { ...blue, cover: null }], 512);
    const urls = new Map<string, string | null>([[queueCoverKey(blue.cover.path, 256), 'small']]);
    expect(table.cover(1, urls)).toBeUndefined();
    expect(table.cover(2, urls)).toBeNull();
    const key = queueCoverKey(blue.cover.path, 512);
    urls.set(key, 'blue');
    expect(table.cover(1, urls)).toBe('blue');
    expect(table.cover(0, urls)).toBeUndefined();
    urls.set(key, null);
    expect(table.cover(1, urls)).toBeNull();
  });
});

describe('albumEntriesAtom', () => {
  // 跟随与恢复跟随都依赖正在播放的标记，该标记以专辑键识别
  it('一张专辑一只盒子，正在播放的那张按专辑键标出', () => {
    const store = createStore();
    const shelf = shelfOf();
    store.set(shelf.playing, albumKeyOf(HEJIRA));
    const entries = store.get(albumEntriesAtom(shelf));
    expect(entries.map((entry) => entry.page.title)).toEqual(['Blue', 'Hejira']);
    expect(entries.map((entry) => entry.current)).toEqual([false, true]);
    expect(new Set(entries.map((entry) => entry.key)).size).toBe(2);
  });

  // 时间轴与按节跳转依赖盒子上的分节标签
  it('盒子带上清单给它的节', () => {
    const store = createStore();
    const entries = store.get(albumEntriesAtom(shelfOf()));
    expect(entries.map((entry) => entry.section)).toEqual(['1971', '']);
  });

  // 整库曲目读取完成之前不列出曲目，读取后补上
  it('曲目取整库曲目里这张专辑的，没读到时封底与曲目表为空', () => {
    const store = createStore();
    const shelf = shelfOf();
    const entriesAtom = albumEntriesAtom(shelf);
    const [before] = store.get(entriesAtom);
    expect(before?.album.tracks).toEqual([]);
    expect(before?.page.rows).toEqual([]);

    store.set(shelf.tracks, new Map([[albumKeyOf(BLUE), BLUE_TRACKS]]));
    const [after] = store.get(entriesAtom);
    expect(after?.album.tracks.map((track) => track.title)).toEqual(['All I Want', 'My Old Man']);
    expect(after?.page.rows.map((row) => row.title)).toEqual(['All I Want', 'My Old Man']);
    expect(after?.page.duration).toBe(425);
  });

  // 封底在艺人之后印刷年份，选中信息依次显示艺人、年份与曲目数。日期标签只取年份，没有日期时两处都省略
  it('年份只取日期标签的前四位，没有日期时封底与选中信息都不写', () => {
    const store = createStore();
    const [blue, hejira] = store.get(albumEntriesAtom(shelfOf()));
    expect(blue?.album.year).toBe('1971');
    expect(blue?.info).toEqual({ title: 'Blue', detail: 'Joni Mitchell - 1971 - 10 tracks' });
    expect(hejira?.album.year).toBeUndefined();
    expect(hejira?.info.detail).toBe('Joni Mitchell - 10 tracks');
  });

  // 点击正在播放的一行会切换暂停，因此需要标出该行
  it('曲目表标出正在播放的那一首', async () => {
    const store = await playingMyOldMan();
    const shelf = shelfOf(new Map([[albumKeyOf(BLUE), BLUE_TRACKS]]));
    const [blue] = store.get(albumEntriesAtom(shelf));
    expect(blue?.page.rows.map((row) => row.current)).toEqual([false, true]);
  });
});
