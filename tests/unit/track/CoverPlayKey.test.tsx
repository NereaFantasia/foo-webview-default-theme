// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bindService } from '../../../src/kit/serviceKey.ts';
import { serviceMap, ServicesContext } from '../../../src/kit/useService.ts';
import { playbackKey } from '../../../src/playback/playbackContract.ts';
import { CoverPlay } from '../../../src/track/CoverPlayKey.tsx';
import type { TrackPlayKeyProps } from '../../../src/track/TrackPlayKey.tsx';
import { startPlayingTrack } from '../../fixtures/playingTrack.ts';

interface ActEnvironment {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function show(playing: TrackPlayKeyProps['playing']) {
  const calls = { play: vi.fn(), row: vi.fn() };
  const { playback } = await startPlayingTrack();
  const toggle = vi.spyOn(playback, 'playOrPause').mockResolvedValue();
  act(() =>
    root.render(
      <ServicesContext value={serviceMap([bindService(playbackKey, playback)])}>
        <div onClick={calls.row} onDoubleClick={calls.row}>
          <CoverPlay playing={playing} onPlay={calls.play}>
            <img alt="" />
          </CoverPlay>
        </div>
      </ServicesContext>,
    ),
  );
  const key = host.querySelector<HTMLElement>('[role="button"]')!;
  const click = (detail: number) =>
    act(() => void key.dispatchEvent(new MouseEvent('click', { bubbles: true, detail })));
  return { ...calls, toggle, click, key };
}

describe('缩略图上的播放键', () => {
  it('单击起播、不传给行；连点两次只起播一次', async () => {
    const { play, row, click, key } = await show('none');
    click(1);
    click(2);
    act(() => void key.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
    expect(play).toHaveBeenCalledTimes(1);
    expect(row).not.toHaveBeenCalled();
  });

  it('正在播放的那一首改为暂停或继续，不重新起播', async () => {
    const { play, toggle, click } = await show('active');
    click(1);
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(play).not.toHaveBeenCalled();
  });
});
