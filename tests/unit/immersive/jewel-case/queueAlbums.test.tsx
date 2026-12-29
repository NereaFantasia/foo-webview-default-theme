// @vitest-environment jsdom
import type { LibraryTrack } from 'foo-webview-sdk';
import { atom } from 'jotai/vanilla';
import { act, useState } from 'react';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { trackAlbumKeyOf, albumKeyOf, type Album } from '../../../../src/host/libraryContract.ts';
import {
  albumShelfKey,
  type AlbumShelfSource,
} from '../../../../src/immersive/jewel-case/albumShelf.ts';
import { QueueWindow } from '../../../../src/immersive/jewel-case/QueueWindow.tsx';
import {
  useQueueEntries,
  type QueueEntries,
} from '../../../../src/immersive/jewel-case/useQueueEntries.ts';
import type { CoverflowItem } from '../../../../src/immersive/scene/coverflowItems.ts';
import { bindService } from '../../../../src/kit/serviceKey.ts';
import { startMusicClient } from '../../../../src/playback/musicClient.ts';
import { onlineListsKey, startOnlineLists } from '../../../../src/playback/onlineLists.ts';
import { onlineTracksKey, startOnlineTracks } from '../../../../src/playback/onlineTracks.ts';
import type { MusicListResult } from '../../../../src/server/musicProtocol.ts';
import { albumRow, albumTrackRow } from '../../../fixtures/libraryRows.ts';
import { musicAlbum, musicTrack } from '../../../fixtures/music.ts';
import { startSceneEnv } from '../../../fixtures/sceneEnv.ts';
import { startSceneQueue } from '../../../fixtures/sceneQueue.ts';
import { makeTrack } from '../../../fixtures/tracks.ts';

// 队列的 CD 展开后与封底上列出哪些曲目：整张专辑读到之前是队列里连着的几首，读到后是整张

const BLUE = ['All I Want', 'My Old Man', 'Little Green'].map((title, at) =>
  albumTrackRow('Blue', 'Joni Mitchell', title, { trackNumber: at + 1, duration: 200 }),
);
const HEJIRA = ['Coyote', 'Amelia'].map((title, at) =>
  albumTrackRow('Hejira', 'Joni Mitchell', title, { trackNumber: at + 1 }),
);
const SHELF = [
  { album: albumRow('Blue', 'Joni Mitchell'), tracks: BLUE },
  { album: albumRow('Hejira', 'Joni Mitchell'), tracks: HEJIRA },
];

const current = (track: CoverflowItem['track']): CoverflowItem => ({
  kind: 'current',
  key: 'now',
  track,
});
const upNext = (track: LibraryTrack, row: number): CoverflowItem => ({
  kind: 'upNext',
  key: `row-${row}`,
  track,
  guid: 'list',
  row,
});
const at = (tracks: readonly LibraryTrack[], index: number) => {
  const track = tracks[index];
  if (!track) throw new Error(`没有第 ${index} 首`);
  return track;
};

/** 挂上队列的条目，选中 `items` 的第 `selected` 项并等它停稳；`lists` 答在线专辑 */
async function mount(items: readonly CoverflowItem[], selected = 0) {
  const env = await startSceneEnv();
  await startSceneQueue(env);
  const read = vi.fn((album: Album) => {
    const found = SHELF.find((entry) => albumKeyOf(entry.album) === albumKeyOf(album));
    return found ? Promise.resolve(found.tracks) : Promise.reject(new Error('没有这张'));
  });
  const shelf: Pick<AlbumShelfSource, 'albumOf' | 'readAlbum'> = {
    albumOf: atom(() => (track) => {
      const key = trackAlbumKeyOf(track);
      return SHELF.find((entry) => albumKeyOf(entry.album) === key)?.album ?? null;
    }),
    readAlbum: read,
  };
  const albumPage: MusicListResult = {
    owner: musicAlbum('9'),
    items: ['1', '2', '3'].map((id) => musicTrack(id, { album: ONLINE_ALBUM })),
    nextCursor: null,
    total: 3,
    discardedCount: 0,
  };
  const client = startMusicClient({
    request: async (path) => ({
      protocol: 1,
      success: true,
      data: path === '/music/list' ? albumPage : null,
    }),
  });
  const lists = startOnlineLists(env.store, client);
  const requested: string[] = [];
  const onlineTracks = startOnlineTracks(env.store, {
    tracks: async ({ ids }) => {
      requested.push(...ids);
      return ids.map((id) => musicTrack(id, { album: null }));
    },
  });
  onlineTracks.remember([musicTrack('2', { album: ONLINE_ALBUM })]);
  onTestFinished(() => {
    lists.dispose();
    client.dispose();
    onlineTracks.dispose();
  });
  env.bind(
    bindService(albumShelfKey, shelf as AlbumShelfSource),
    bindService(onlineListsKey, lists),
    bindService(onlineTracksKey, onlineTracks),
  );
  let shown: QueueEntries = { entries: [], extras: new Map() };
  let select: (index: number) => void = () => {};
  function Probe() {
    const [index, setIndex] = useState(selected);
    select = setIndex;
    shown = useQueueEntries(items);
    return <QueueWindow items={items} selected={index} reach={2} />;
  }
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  env.mount(<Probe />);
  const settle = () => act(() => vi.advanceTimersByTimeAsync(1000));
  return {
    read,
    requested,
    label: (index: number) => shown.entries[index]?.label,
    settle,
    select: (index: number) => act(() => select(index)),
    rows: (index: number) => shown.entries[index]?.page.rows ?? [],
    titles: (index: number) => shown.entries[index]?.page.rows.map((row) => row.title),
    printed: (index: number) => shown.entries[index]?.album.tracks.map((row) => row.title),
    extras: () => shown.extras,
  };
}

const ONLINE_ALBUM = { ref: { platform: 'wy', id: '9' }, title: 'Modal Soul' } as const;

describe('队列的 CD 列出整张专辑', () => {
  it('进入长队列只取附近的在线资料，跳到队尾补齐新位置，折返沿用已有标题', async () => {
    const items = Array.from({ length: 1000 }, (_, index): CoverflowItem => {
      const key = String(1000 + index);
      const path = `http://127.0.0.1:8123/music/stream/wy/${key}.mp3?q=320k`;
      const track = makeTrack({ path, album: '', title: '' });
      return index === 0 ? current(track) : { kind: 'queued', key, entry: key, track };
    });
    const page = await mount(items);
    await page.settle();
    expect(page.requested.slice().sort()).toEqual(['1000', '1001', '1002']);
    expect(page.label(0)).toBe('曲目 1000');
    page.select(999);
    await page.settle();
    expect(page.requested.slice(3).sort()).toEqual(['1997', '1998', '1999']);
    expect(page.label(999)).toBe('曲目 1999');
    page.select(1);
    await page.settle();
    expect(page.requested.slice(6)).toEqual(['1003']);
    expect(page.label(1)).toBe('曲目 1001');
  });

  it('本地专辑：先列队列里的那一首，读到后曲目表与封底都是整张，按专辑的顺序', async () => {
    const page = await mount([current(at(BLUE, 1))]);
    expect(page.titles(0)).toEqual(['My Old Man']);
    await page.settle();
    expect(page.titles(0)).toEqual(['All I Want', 'My Old Man', 'Little Green']);
    expect(page.printed(0)).toEqual(['All I Want', 'My Old Man', 'Little Green']);
    expect(page.rows(0).map((row) => row.current)).toEqual([false, true, false]);
  });

  // 点队列里的那一首要从来源列表接着播，点其余的按句柄播，靠行的键区分
  it('在队列里的行沿用盒子的键，不在队列里的行按键能找到要播的曲目', async () => {
    const page = await mount([current(at(BLUE, 0)), upNext(at(BLUE, 2), 5)]);
    await page.settle();
    const [first, second, third] = page.rows(0).map((row) => row.key);
    expect([first, third]).toEqual(['now', 'row-5']);
    expect([...page.extras().keys()]).toEqual([second]);
    expect(page.extras().get(second ?? '')?.track.handle).toBe(at(BLUE, 1).handle);
  });

  it('正在播放的那一首在别的盒子上时，同一张专辑的曲目表仍标出它', async () => {
    const page = await mount(
      [current(at(BLUE, 0)), upNext(at(HEJIRA, 0), 1), upNext(at(BLUE, 2), 2)],
      2,
    );
    await page.settle();
    expect(page.rows(2).map((row) => row.current)).toEqual([true, false, false]);
    expect(page.rows(2).map((row) => row.key)[0]).toBe('now');
  });

  it('曲目在媒体库的那张专辑里找不到时，照旧列队列里的几首', async () => {
    const outside = makeTrack({
      path: 'file://D:/Elsewhere/Blue.flac',
      title: 'Blue (Live)',
      album: 'Blue',
      albumArtist: 'Joni Mitchell',
    });
    const page = await mount([current(outside)]);
    await page.settle();
    expect(page.titles(0)).toEqual(['Blue (Live)']);
    expect(page.extras().size).toBe(0);
  });

  // 同名专辑的一首放在媒体库外面，与库里的几首在队列里连着
  it('连着的几首里有的不在媒体库的那张专辑里时，整张之后接上它们', async () => {
    const outside = makeTrack({
      path: 'file://D:/Elsewhere/Blue.flac',
      title: 'Blue (Live)',
      album: 'Blue',
      albumArtist: 'Joni Mitchell',
    });
    const page = await mount([current(outside), upNext(at(BLUE, 0), 1)]);
    await page.settle();
    expect(page.titles(0)).toEqual(['All I Want', 'My Old Man', 'Little Green', 'Blue (Live)']);
  });

  it('滚动经过的盒子不读，只读停下来的那一张；离开后仍列整张', async () => {
    const items = [current(at(BLUE, 0)), upNext(at(HEJIRA, 0), 1), upNext(at(HEJIRA, 1), 2)];
    const page = await mount(items);
    await page.select(1);
    await page.settle();
    expect(page.read.mock.calls.map(([album]) => album.name)).toEqual(['Hejira']);
    await page.select(0);
    await page.settle();
    expect(page.titles(0)).toHaveLength(3);
    expect(page.titles(1)).toEqual(['Coyote', 'Amelia']);
  });

  it('在线专辑：列出平台给的整张，不在队列里的行用同一端口与音质的占位地址', async () => {
    const address = (id: string) => `http://127.0.0.1:8123/music/stream/wy/${id}.mp3?q=320k`;
    const track = makeTrack({
      path: address('2'),
      handle: address('2'),
      title: '曲目 2',
      album: 'Modal Soul',
      albumArtist: '',
      albumArtists: [],
    });
    const page = await mount([current(track)]);
    expect(page.titles(0)).toEqual(['曲目 2']);
    await page.settle();
    expect(page.titles(0)).toEqual(['曲目 1', '曲目 2', '曲目 3']);
    expect(page.rows(0).map((row) => row.current)).toEqual([false, true, false]);
    expect([...page.extras().values()].map((item) => item.track.handle)).toEqual([
      address('1'),
      address('3'),
    ]);
    expect(page.rows(0).map((row) => row.length)).toEqual(['4:00', '2:55', '4:00']);
  });
});
