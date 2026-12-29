// @vitest-environment jsdom
import type { LibraryTrack } from 'foo-webview-sdk';
import { act } from 'react';
import { expect, test, vi } from 'vitest';
import { AlbumDropdownTracks } from '../../../../../src/library/album-wall/dropdown/AlbumDropdownTracks.tsx';
import { TablePreviewContext } from '../../../../../src/table/tableContext.ts';
import { albumRow, trackRow } from '../../../../fixtures/libraryRows.ts';
import { startSceneEnv } from '../../../../fixtures/sceneEnv.ts';

test('单击、方向键与右键选中的那一首交给信息页预览，双击只多一次起播', async () => {
  const env = await startSceneEnv();
  const tracks: readonly LibraryTrack[] = ['一', '二', '三'].map((title, index) =>
    trackRow('专辑', title, { trackNumber: index + 1 }),
  );
  const previewed: string[] = [];
  const onPlay = vi.fn();
  env.mount(
    <TablePreviewContext value={(track) => previewed.push(track.title ?? '')}>
      <AlbumDropdownTracks
        album={albumRow('专辑', '艺人', { trackCount: 3 })}
        memory={null}
        tracks={tracks}
        failed={false}
        skeleton={false}
        width={400}
        height={400}
        onPlay={onPlay}
        onMenu={() => {}}
      />
    </TablePreviewContext>,
  );
  const rows = document.querySelectorAll<HTMLElement>('[data-dropdown-track]');
  const list = document.querySelector<HTMLElement>('[data-dropdown-tracks]');
  act(() => rows[1]?.click());
  act(() => {
    list?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  });
  act(() => {
    rows[0]?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
  });
  expect(previewed).toEqual(['二', '三', '一']);
  act(() => {
    rows[0]?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  });
  expect(onPlay).toHaveBeenCalledWith(0);
  expect(previewed).toHaveLength(3);
});
