// @vitest-environment jsdom
import { act, useRef } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { useArrivalMotion } from '../../../src/motion/useArrivalMotion.ts';
import { startSceneEnv } from '../../fixtures/sceneEnv.ts';

afterEach(() => vi.unstubAllGlobals());

function List() {
  const root = useRef<HTMLDivElement>(null);
  useArrivalMotion(root, '[data-part]');
  return (
    <div style={{ overflowY: 'auto' }} data-scroller>
      <div ref={root} data-list>
        <p data-part="a" />
        <p data-part="b" />
      </div>
    </div>
  );
}

/** 各块与外层的位置由用例给，`layout` 触发一次重排 */
async function mountList(tops: Record<string, number>) {
  let layout = () => {};
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        layout = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  const env = await startSceneEnv();
  const root = env.mount(<List />);
  const moves: string[] = [];
  for (const part of root.querySelectorAll<HTMLElement>('[data-part]')) {
    const name = part.dataset['part'] ?? '';
    Object.defineProperty(part, 'offsetTop', { get: () => tops[name] });
    // jsdom 没有 Element.animate；返回值没有用到
    Object.defineProperty(part, 'animate', {
      value: (frames: Keyframe[]) => moves.push(`${name} ${String(frames[0]?.['transform'])}`),
    });
  }
  const list = root.querySelector('[data-list]');
  if (list) Object.defineProperty(list, 'offsetTop', { get: () => tops['list'] ?? 0 });
  return { root, moves, layout: () => act(() => layout()) };
}

it('后来的内容把已在场的挤开时，从原位置滑过去；滚动过之后不播', async () => {
  const tops: Record<string, number> = { a: 0, b: 100 };
  const { root, moves, layout } = await mountList(tops);
  layout();
  expect(moves).toEqual([]);
  tops['b'] = 340;
  layout();
  expect(moves).toEqual(['b translateY(-240px) scale(0.9999)']);
  const scroller = root.querySelector('[data-scroller]');
  if (scroller) scroller.scrollTop = 20;
  tops['b'] = 500;
  layout();
  expect(moves).toHaveLength(1);
});

it('外层换了定位的参照、各块没有真的挪动时不播', async () => {
  const tops: Record<string, number> = { list: 0, a: 20, b: 120 };
  const { moves, layout } = await mountList(tops);
  layout();
  Object.assign(tops, { list: 380, a: 400, b: 500 });
  layout();
  expect(moves).toEqual([]);
});
