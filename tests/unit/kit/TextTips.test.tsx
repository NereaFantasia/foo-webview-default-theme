// @vitest-environment jsdom
import { act, createElement, type ReactElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TextTips } from '../../../src/kit/TextTips.tsx';
import { Tooltip, watchTooltipPress } from '../../../src/kit/Tooltip.tsx';

/** jsdom 没有 PointerEvent */
class FakePointerEvent extends MouseEvent {
  readonly pointerType: string;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, { bubbles: true, ...init });
    this.pointerType = init.pointerType ?? 'mouse';
  }
}

interface ActEnvironment {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
}

const span = (id: string, tip: string, ...children: ReactNode[]) =>
  createElement('span', { id, 'data-tip': tip }, ...children);

describe('TextTips', () => {
  let environment: ActEnvironment;
  let host: HTMLDivElement;
  let root: Root;
  let unwatch: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('PointerEvent', FakePointerEvent);
    environment = globalThis as ActEnvironment;
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    unwatch = watchTooltipPress(document);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    unwatch();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    delete environment.IS_REACT_ACT_ENVIRONMENT;
  });

  const mount = (content: ReactElement) =>
    act(() =>
      root.render(createElement('div', null, content, createElement(TextTips, { key: 'tips' }))),
    );
  const at = (id: string) => {
    const element = document.getElementById(id);
    if (!element) throw new Error(`没有 ${id}`);
    return element;
  };
  const fire = (id: string, type: string, init?: PointerEventInit) =>
    act(() => void at(id).dispatchEvent(new FakePointerEvent(type, init)));
  const wait = (ms = 2000) =>
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  const tips = () =>
    [...document.querySelectorAll('[role="tooltip"]')].map((node) => node.textContent);
  /** jsdom 不排版：按截断的样子给出宽度 */
  const truncate = (id: string) => {
    const element = at(id);
    element.style.overflow = 'hidden';
    element.style.display = 'block';
    Object.defineProperty(element, 'clientWidth', { value: 40 });
    Object.defineProperty(element, 'scrollWidth', { value: 90 });
  };

  it('画面上已经写全的不出；分隔符不同不算没写全', () => {
    mount(span('row', '8 首\u200330 分钟', '8 首', createElement('i', { key: 'i' }), '30 分钟'));
    fire('row', 'pointerover');
    wait();
    expect(tips()).toEqual([]);
  });

  it('文字被截断时，停够时间才出全文；离开就收', () => {
    mount(span('row', 'Teardrop', 'Teardrop'));
    truncate('row');
    fire('row', 'pointerover');
    wait(700);
    expect(tips()).toEqual([]);
    wait(300);
    expect(tips()).toEqual(['Teardrop']);
    fire('row', 'pointerout');
    expect(tips()).toEqual([]);
  });

  it('限定行数的文字按高度判断：截掉一行才出，多出几像素不算', () => {
    mount(span('row', 'Teardrop', 'Teardrop'));
    const element = at('row');
    element.style.overflow = 'hidden';
    element.style.display = 'block';
    Object.defineProperty(element, 'clientWidth', { value: 40 });
    Object.defineProperty(element, 'clientHeight', { value: 40 });
    Object.defineProperty(element, 'scrollHeight', { configurable: true, value: 43 });
    fire('row', 'pointerover');
    wait();
    expect(tips()).toEqual([]);
    Object.defineProperty(element, 'scrollHeight', { value: 60 });
    fire('row', 'pointerover');
    wait();
    expect(tips()).toEqual(['Teardrop']);
  });

  it('有画面上没写的内容就出；按下就收，停在原处不再出', () => {
    mount(span('row', 'E:\\Music\\Alpha', 'Alpha'));
    fire('row', 'pointerover');
    wait();
    expect(tips()).toEqual(['E:\\Music\\Alpha']);
    fire('row', 'pointerdown');
    wait();
    expect(tips()).toEqual([]);
  });

  it('按下打开的浮层盖到指针下，指针没动过时不出里面的提示', () => {
    mount(span('row', 'E:\\Music\\Alpha', 'Alpha'));
    act(() => void document.dispatchEvent(new FakePointerEvent('pointerdown', { clientX: 40 })));
    fire('row', 'pointerover', { clientX: 40 });
    wait();
    expect(tips()).toEqual([]);
    act(() => void document.dispatchEvent(new FakePointerEvent('pointermove', { clientX: 60 })));
    fire('row', 'pointerover', { clientX: 60 });
    wait();
    expect(tips()).toEqual(['E:\\Music\\Alpha']);
  });

  it('里层的不值得出时，出外层的', () => {
    mount(span('row', 'Teardrop\n暂无版权', span('title', 'Teardrop', 'Teardrop')));
    fire('title', 'pointerover');
    wait();
    expect(tips()).toEqual(['Teardrop\n暂无版权']);
  });

  it('行里的键有自己的提示时只出键的', () => {
    const key = createElement(
      Tooltip,
      { content: '播放', relationship: 'label' },
      createElement('button', { id: 'key', type: 'button' }),
    );
    mount(span('row', 'E:\\Music\\Alpha', 'Alpha', key));
    fire('row', 'pointerover');
    wait(400);
    fire('key', 'pointerover');
    // 键的提示先到时间，渲染出来以后才轮到行的
    wait(820);
    wait();
    expect(tips()).toEqual(['播放']);
  });

  it('里层范围里的元素只由里层出一条', () => {
    mount(createElement('section', { id: 'inner' }, span('row', 'E:\\Music\\Alpha', 'Alpha')));
    const inner = document.createElement('div');
    document.body.append(inner);
    const other = createRoot(inner);
    act(() => other.render(createElement(TextTips, { scope: at('inner') })));
    fire('row', 'pointerover');
    wait();
    expect(tips()).toEqual(['E:\\Music\\Alpha']);
    act(() => other.unmount());
    inner.remove();
  });
});
