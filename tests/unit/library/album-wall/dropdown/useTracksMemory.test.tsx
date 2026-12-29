// @vitest-environment jsdom
import { act, useState } from 'react';
import { expect, test } from 'vitest';
import { AlbumDropdownTracks } from '../../../../../src/library/album-wall/dropdown/AlbumDropdownTracks.tsx';
import {
  readTracks,
  type TracksMemory,
} from '../../../../../src/library/album-wall/dropdown/useTracksMemory.ts';
import { albumKeyOf } from '../../../../../src/host/libraryContract.ts';
import { albumRow, trackRow } from '../../../../fixtures/libraryRows.ts';
import { startSceneEnv } from '../../../../fixtures/sceneEnv.ts';

const ALBUM = albumRow('专辑', '艺人', { trackCount: 3 });
const KEY = albumKeyOf(ALBUM);
const TRACKS = ['一', '二', '三'].map((title, index) =>
  trackRow('专辑', title, { trackNumber: index + 1 }),
);

function list(memory: TracksMemory, tracks: typeof TRACKS | null = TRACKS) {
  return (
    <AlbumDropdownTracks
      album={ALBUM}
      memory={memory}
      tracks={tracks}
      failed={false}
      skeleton={false}
      width={400}
      height={100}
      onPlay={() => {}}
      onMenu={() => {}}
    />
  );
}

const picked = () =>
  [...document.querySelectorAll('[data-dropdown-track][aria-selected="true"]')].map((row) =>
    row.getAttribute('aria-posinset'),
  );
const listbox = () => document.querySelector<HTMLElement>('[data-dropdown-tracks]');
const click = (index: number, ctrlKey = false) =>
  act(() => {
    const row = document.querySelectorAll('[data-dropdown-track]')[index];
    row?.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey }));
  });

test('离开时记下的选中、滚动位置与焦点，重新挂上时放回去；曲目晚到、滚出视口被卸掉也不丢', async () => {
  const env = await startSceneEnv();
  const memory: TracksMemory = { live: null, restored: null };
  let show: (next: { id: number; tracks: typeof TRACKS | null }) => void = () => {};
  function Host() {
    const [shown, setShown] = useState<{ id: number; tracks: typeof TRACKS | null }>({
      id: 1,
      tracks: TRACKS,
    });
    show = setShown;
    return shown.id > 0 && <div key={shown.id}>{list(memory, shown.tracks)}</div>;
  }
  env.mount(<Host />);
  click(0);
  click(2, true);
  const element = listbox();
  if (!element) throw new Error('没有曲目区');
  element.scrollTop = 40;
  element.focus();
  const view = readTracks(memory, KEY);
  expect(view).toMatchObject({ scrollTop: 40, active: true });

  element.blur();
  memory.restored = view && { key: KEY, view };
  act(() => show({ id: 2, tracks: null }));
  // 曲目还没画出来就又离开：记下的仍是原来那份
  expect(readTracks(memory, KEY)).toBe(view);
  act(() => show({ id: 2, tracks: TRACKS }));
  expect(picked()).toEqual(['1', '3']);
  expect(listbox()?.scrollTop).toBe(40);
  expect(document.activeElement).toBe(listbox());

  click(1);
  act(() => show({ id: 0, tracks: null }));
  act(() => show({ id: 3, tracks: TRACKS }));
  expect(picked()).toEqual(['2']);
});
