// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { useLibrarySplit } from '../../../../src/nav/split-view/useLibrarySplit.ts';
import { startSceneEnv } from '../../../fixtures/sceneEnv.ts';

/** 从不上报：第一帧画出来时 `ResizeObserver` 还没回调 */
class SilentResizeObserver implements ResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

function Page({ onRender }: { readonly onRender: (compact: boolean) => void }) {
  const split = useLibrarySplit('albums');
  onRender(split.compact);
  return <section ref={split.measure} style={{ paddingLeft: 24, paddingRight: 24 }} />;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test.each([
  { page: 1200, compact: false, name: '宽窗：左栏第一帧就在，列表不先按整宽排一遍' },
  { page: 900, compact: true, name: '去掉内边距后不够宽：第一帧就用抽屉' },
])('$name', async ({ page, compact }) => {
  vi.stubGlobal('ResizeObserver', SilentResizeObserver);
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(page);
  const env = await startSceneEnv();
  let last: boolean | null = null;
  env.mount(<Page onRender={(value) => (last = value)} />);
  expect(last).toBe(compact);
});
