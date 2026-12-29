// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CoverGrid, STANDARD_GRID_SHAPE } from '../../../../src/library/cover-tile/CoverGrid.tsx';

interface ActEnvironment {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
}

let host: HTMLDivElement;
let root: Root;
let sheet: HTMLStyleElement;

beforeEach(() => {
  (globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom 没有 ResizeObserver：网格只要它存在，尺寸在 jsdom 里本来就都是 0
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  sheet = document.createElement('style');
  sheet.textContent = '.area { overflow-y: auto; }';
  document.head.append(sheet);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  sheet.remove();
  vi.unstubAllGlobals();
});

const grid = (count: number) => (
  <CoverGrid
    shape={STANDARD_GRID_SHAPE}
    items={Array.from({ length: count }, (_, at) => String(at))}
    keyOf={(item) => item}
    render={(item) => <span>{item}</span>}
  />
);
const tiles = () => host.querySelectorAll('[role="listitem"]');

it('没给滚动区：条目很多时按最近的纵向滚动祖先只画视口附近的图块，条目少或没有这样的祖先时全画', () => {
  act(() => root.render(<div className="area">{grid(300)}</div>));
  expect(tiles().length).toBeLessThan(50);
  expect(tiles()[0]?.getAttribute('aria-setsize')).toBe('300');

  act(() => root.render(<div className="area">{grid(40)}</div>));
  expect(tiles()).toHaveLength(40);

  act(() => root.render(<div>{grid(300)}</div>));
  expect(tiles()).toHaveLength(300);
});
