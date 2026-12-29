// @vitest-environment jsdom
import { Provider } from 'jotai/react';
import { createStore } from 'jotai/vanilla';
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEntryReveal } from '../../../../src/immersive/scene/useEntryReveal.ts';

// 进场时稍后挂载的内容：放行的那一刻淡入上移一次，其余时候不播

interface ActEnvironment {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
}
(globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT = true;

const animate = vi.fn<Element['animate']>();
let root: Root;

function Side({ released }: { readonly released: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEntryReveal(box, released);
  return <div ref={box} />;
}
const show = (released: boolean) =>
  act(() =>
    root.render(
      <Provider store={store}>
        <Side released={released} />
      </Provider>,
    ),
  );
let store = createStore();

beforeEach(() => {
  store = createStore();
  root = createRoot(document.createElement('div'));
  animate.mockClear();
  // jsdom 没有 Web Animations
  Element.prototype.animate = animate;
});
afterEach(() => act(() => root.unmount()));

describe('useEntryReveal', () => {
  it('放行时淡入并上移一次，之后重新渲染不再播', () => {
    show(false);
    expect(animate).not.toHaveBeenCalled();
    show(true);
    expect(animate.mock.calls.map(([keyframes]) => keyframes)).toEqual([
      [{ opacity: 0 }, { opacity: 1 }],
      [{ transform: 'translateY(20px) scale(0.9999)' }, { transform: 'scale(0.9999)' }],
    ]);
    show(true);
    expect(animate).toHaveBeenCalledTimes(2);
  });

  it('挂载时已经放行则不播', () => {
    show(true);
    expect(animate).not.toHaveBeenCalled();
  });
});
