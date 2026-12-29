// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { bindService } from '../../../../src/kit/serviceKey.ts';
import { serviceMap, ServicesContext } from '../../../../src/kit/useService.ts';
import { AlbumLines } from '../../../../src/library/song/SongAlbum.tsx';
import { objectOpenerKey } from '../../../../src/nav/objectOpener.ts';
import { playbackKey } from '../../../../src/playback/playbackContract.ts';
import { stubObjectOpener } from '../../../fixtures/objectOpenerStub.ts';
import { startPlayingTrack } from '../../../fixtures/playingTrack.ts';

it('单曲页的专辑曲目行能用键盘聚焦，回车从那一行起播，放不了的行不起播', async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const { playback } = await startPlayingTrack();
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const onPlay = vi.fn<(index: number) => void>();
  act(() =>
    root.render(
      <ServicesContext
        value={serviceMap([
          bindService(objectOpenerKey, stubObjectOpener()),
          bindService(playbackKey, playback),
        ])}
      >
        <AlbumLines
          title="专辑"
          to={{ kind: 'artist', name: '艺人' }}
          current="a"
          lines={['a', 'b', 'c'].map((key) => ({
            key,
            number: '1',
            song: { handle: key, title: key },
            duration: '1:00',
            dimmed: key === 'c',
          }))}
          onPlay={onPlay}
          onMenu={() => {}}
          onDragStart={() => {}}
        />
      </ServicesContext>,
    ),
  );
  const rows = host.querySelectorAll<HTMLLIElement>('li');
  for (const row of rows) {
    expect(row.tabIndex).toBe(0);
    act(
      () => void row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })),
    );
  }
  expect(onPlay.mock.calls).toEqual([[0], [1]]);
  act(() => root.unmount());
  host.remove();
});
