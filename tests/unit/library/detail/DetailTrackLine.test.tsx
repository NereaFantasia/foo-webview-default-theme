// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bindService } from '../../../../src/kit/serviceKey.ts';
import { serviceMap, ServicesContext } from '../../../../src/kit/useService.ts';
import {
  DetailTrackLine,
  type DetailTrackLineProps,
} from '../../../../src/library/detail/DetailTrackLine.tsx';
import { playbackKey } from '../../../../src/playback/playbackContract.ts';
import { startPlayingTrack } from '../../../fixtures/playingTrack.ts';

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

async function show(extra: Partial<DetailTrackLineProps> = {}) {
  const calls = {
    play: vi.fn<() => void>(),
    menu: vi.fn<(at: { readonly x: number; readonly y: number }) => void>(),
    rowClick: vi.fn<() => void>(),
    rowDoubleClick: vi.fn<() => void>(),
  };
  const { playback } = await startPlayingTrack();
  const toggle = vi.spyOn(playback, 'playOrPause').mockResolvedValue();
  const services = serviceMap([bindService(playbackKey, playback)]);
  act(() =>
    root.render(
      <ServicesContext value={services}>
        <div onClick={calls.rowClick} onDoubleClick={calls.rowDoubleClick}>
          <DetailTrackLine
            number="3"
            title="Feather"
            duration="4:07"
            playing="none"
            active={false}
            onPlay={calls.play}
            onMenu={calls.menu}
            {...extra}
          />
        </div>
      </ServicesContext>,
    ),
  );
  const playKey = host.querySelector<HTMLElement>('button:not([data-track-more])');
  return { ...calls, toggle, playKey };
}

const doubleClick = (target: HTMLElement) =>
  act(() => {
    for (const detail of [1, 2])
      target.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
    target.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }));
  });

describe('专辑页曲目行的键', () => {
  it('播放键从这一首起播；连点两下只算一次，也不触发行的双击起播', async () => {
    const { playKey, play, toggle, rowDoubleClick } = await show();
    doubleClick(playKey!);
    expect(play).toHaveBeenCalledTimes(1);
    expect(toggle).not.toHaveBeenCalled();
    expect(rowDoubleClick).not.toHaveBeenCalled();
  });

  it.each(['active', 'paused'] as const)(
    '正在播放的这一首（%s）改为暂停或继续',
    async (playing) => {
      const { playKey, play, toggle } = await show({ playing });
      act(() => playKey!.click());
      expect(toggle).toHaveBeenCalledTimes(1);
      expect(play).not.toHaveBeenCalled();
    },
  );

  it('放不了的曲目没有播放键', async () => {
    expect((await show({ dimmed: true })).playKey).toBeNull();
  });

  it('整张列表都没有专辑时不留专辑那一列，单首没有时留空位', async () => {
    const cells = () => host.querySelector('[data-detail-track-line]')!.childElementCount;
    await show();
    const without = cells();
    await show({ album: null });
    expect(cells()).toBe(without + 1);
  });

  it('⋯ 开这一首的菜单，不改选中，也不起播', async () => {
    const { menu, rowClick, rowDoubleClick } = await show();
    doubleClick(host.querySelector<HTMLElement>('[data-track-more]')!);
    expect(menu).toHaveBeenCalled();
    expect(rowClick).not.toHaveBeenCalled();
    expect(rowDoubleClick).not.toHaveBeenCalled();
  });
});
