// @vitest-environment jsdom
import { act, useState } from 'react';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { createChoreography } from '../../../../src/immersive/jewel-case/choreography.ts';
import { STAIRCASE } from '../../../../src/immersive/jewel-case/stairs.ts';
import { useCaseCovers } from '../../../../src/immersive/jewel-case/useCaseCovers.ts';
import { queueCoverKey, queueCoverUrlsAtom } from '../../../../src/playback/queue/queueCovers.ts';
import { flush } from '../../../fixtures/playingTrack.ts';
import { startSceneEnv } from '../../../fixtures/sceneEnv.ts';
import { startSceneQueue } from '../../../fixtures/sceneQueue.ts';

const path = (index: number) => `file://E:/Music/Album${index}/01.flac`;
const entries = Array.from({ length: 40 }, (_, i) => ({
  cover: { path: path(i), share: '' },
}));

async function mount() {
  const env = await startSceneEnv();
  await startSceneQueue(env);
  // 确认缺图也会发布到封面池，不依赖图片解码
  env.host.answer('artwork.getFb2kUrlByPath', (params) => ({
    success: true,
    available: false,
    type: 'front',
    path: String(params['path']),
    dataUrl: '',
  }));
  const scene = createChoreography(STAIRCASE);
  scene.setCount(entries.length);
  const show = (index: number) => {
    scene.goTo(index);
    scene.begin(1 / 60, new Map());
  };
  const initial = { selected: 0, dragging: false };
  let change: (next: typeof initial) => void = () => {};
  function Shelf() {
    const [state, setState] = useState(initial);
    change = setState;
    useCaseCovers({ entries, reach: 1, size: 512, scene, ...state });
    return null;
  }
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
  onTestFinished(() => void vi.useRealTimers());
  env.mount(<Shelf />);
  await flush();
  return {
    show,
    select: (selected: number, dragging = true) => act(() => change({ selected, dragging })),
    loaded: (index: number) =>
      env.store.get(queueCoverUrlsAtom).has(queueCoverKey(path(index), 512)),
    async advance(ms: number) {
      vi.advanceTimersByTime(ms);
      await flush();
    },
  };
}

describe('时间轴拖动期间取封面', () => {
  it('快拖折返再松手，只为最后停下的那张和相邻专辑补图', async () => {
    const shelf = await mount();
    shelf.select(25);
    await shelf.advance(80);
    shelf.select(10);
    await shelf.advance(80);
    expect(shelf.loaded(25)).toBe(false);
    expect(shelf.loaded(10)).toBe(false);
    shelf.select(10, false);
    await shelf.advance(0);
    expect(shelf.loaded(10)).toBe(true);
    expect(shelf.loaded(9)).toBe(true);
    expect(shelf.loaded(11)).toBe(true);
    await shelf.advance(400);
    expect(shelf.loaded(25)).toBe(false);
  });

  it('按住停留时，画面接近落点就补图，随后逐张拖动无需等待', async () => {
    const shelf = await mount();
    shelf.select(20);
    await shelf.advance(160);
    expect(shelf.loaded(20)).toBe(false);
    shelf.show(20);
    await shelf.advance(32);
    expect(shelf.loaded(20)).toBe(true);
    shelf.select(21);
    await shelf.advance(0);
    expect(shelf.loaded(22)).toBe(true);
  });

  it('停留时即使画面尚未追上也会补图，非拖动的远跳立即取图', async () => {
    const shelf = await mount();
    shelf.select(20);
    await shelf.advance(300);
    expect(shelf.loaded(20)).toBe(true);
    shelf.select(30, false);
    await shelf.advance(0);
    expect(shelf.loaded(30)).toBe(true);
  });
});
