// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { createStore } from 'jotai/vanilla';
import { Provider } from 'jotai/react';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { PageBlurFilters } from '../../../src/shell/PageBlurFilters.tsx';
import { chooseCapsuleBlur } from '../../../src/theme/playerBarStyle.ts';

interface ActEnvironment {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
}

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function render(blur: boolean): HTMLElement {
  (globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT = true;
  const store = createStore();
  chooseCapsuleBlur(store, blur, null);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(createElement(Provider, { store }, createElement(PageBlurFilters))));
  cleanups.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  return host;
}

/** 从 `start` 到 `end`（CSS 像素）占到的设备像素行，上下沿都往外取整，与浏览器处理滤镜区域的办法相同 */
function rows(start: number, end: number, scale: number): Set<number> {
  const first = Math.floor(start * scale);
  return new Set(Array.from({ length: Math.ceil(end * scale) - first }, (_, at) => first + at));
}

/** 照滤镜的定义算出柔化之前各条带、模糊段与它以外的部分各占哪几行 */
function coverage(filter: Element, scale: number) {
  const area = (node: Element) => {
    const start = Number(node.getAttribute('y'));
    return rows(start, start + Number(node.getAttribute('height')), scale);
  };
  const results = new Map<string | null, Set<number>>([['SourceGraphic', rows(-64, 300, scale)]]);
  for (const node of filter.children) {
    if (node.tagName === 'feFlood' || node.tagName === 'feOffset')
      results.set(node.getAttribute('result'), area(node));
    if (node.tagName !== 'feComposite' || node.getAttribute('operator') !== 'out') continue;
    const taken = results.get(node.getAttribute('in2'));
    const left = [...(results.get(node.getAttribute('in')) ?? [])].filter(
      (row) => !taken?.has(row),
    );
    results.set(node.getAttribute('result'), new Set(left));
  }
  const weights = [...filter.querySelectorAll('feGaussianBlur')]
    .map((node) => node.getAttribute('in'))
    .filter((name) => name !== 'SourceGraphic');
  const none = new Set<number>();
  return {
    bands: weights.map((name) => results.get(name) ?? none),
    rest: results.get('rest') ?? none,
    strip: rows(-64, 108, scale),
  };
}

describe('导航行后面的渐进模糊', () => {
  it('中央区样式引用的每一级滤镜都有定义：少一个，页面滚到那一段时就没有模糊', () => {
    const css = readFileSync('src/shell/CentralView.module.css', 'utf8');
    const used = new Set([...css.matchAll(/url\('#([^']+)'\)/g)].map(([, id]) => id));
    const defined = [...render(true).querySelectorAll('filter')].map((filter) => filter.id);
    expect(used.size).toBeGreaterThan(1);
    expect(new Set(defined)).toEqual(used);
  });

  it.each([1, 1.1, 1.25, 1.5, 2])(
    '缩放 %d 倍时每一行的权重之和都是 1：留了空隙或叠在一起，那里的内容会变淡或变亮',
    (scale) => {
      for (const filter of render(true).querySelectorAll('filter')) {
        if (!filter.querySelector('feFlood')) continue;
        const { bands, rest, strip } = coverage(filter, scale);
        for (const row of strip) expect(bands.filter((band) => band.has(row))).toHaveLength(1);
        for (const row of rows(-64, 300, scale)) expect(strip.has(row)).toBe(!rest.has(row));
      }
    },
  );

  it('悬浮栏的背景模糊关掉时没有滤镜', () => {
    expect(render(false).querySelector('filter')).toBeNull();
  });
});
