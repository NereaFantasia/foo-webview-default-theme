// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useSuppressibleTip } from '../../../src/kit/useSuppressibleTip.ts';

interface ActEnvironment {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
}

// 修过的 bug：右侧卡开成浮层期间悬停过的几个入口键，提示状态停在「显示」，浮层一收起就叠着冒出来
describe('useSuppressibleTip', () => {
  let environment: ActEnvironment;
  let root: Root;
  let tip: ReturnType<typeof useSuppressibleTip>;

  function Harness({ suppressed }: { readonly suppressed: boolean }) {
    tip = useSuppressibleTip(suppressed);
    return null;
  }
  const render = (suppressed: boolean) =>
    act(() => root.render(createElement(Harness, { suppressed })));
  const report = (visible: boolean) => act(() => tip.onVisibleChange(undefined, { visible }));

  beforeEach(() => {
    environment = globalThis as ActEnvironment;
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    root = createRoot(document.createElement('div'));
  });

  afterEach(() => {
    act(() => root.unmount());
    delete environment.IS_REACT_ACT_ENVIRONMENT;
  });

  it('不压制时照 Fluent 报来的显隐显示', () => {
    render(false);
    report(true);
    expect(tip.visible).toBe(true);
    report(false);
    expect(tip.visible).toBe(false);
  });

  it('显示中被压制，压制解除后不再冒出来', () => {
    render(false);
    report(true);
    render(true);
    expect(tip.visible).toBe(false);
    // 压制期间指针离开，Fluent 认为提示本来就是隐藏的，不再报告
    render(false);
    expect(tip.visible).toBe(false);
  });

  it('指针在压制期间移入、随即解除压制：延迟过后报来的显示要认', () => {
    render(true);
    const { onVisibleChange } = tip;
    render(false);
    act(() => onVisibleChange(undefined, { visible: true }));
    expect(tip.visible).toBe(true);
  });

  it('压制期间报来的显示不认，压制解除后也不显示', () => {
    render(true);
    report(true);
    expect(tip.visible).toBe(false);
    render(false);
    expect(tip.visible).toBe(false);
  });
});
