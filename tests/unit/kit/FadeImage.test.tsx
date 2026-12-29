// @vitest-environment jsdom
import { Avatar } from '@fluentui/react-components';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished } from 'vitest';
import { FadeImage, fadeImageSlot } from '../../../src/kit/FadeImage.tsx';

function setup() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  return {
    show: (node: ReactNode) => act(() => root.render(node)),
    image() {
      const image = host.querySelector('img');
      if (!image) throw new Error('没有画出图');
      return image;
    },
    load: () => act(() => void host.querySelector('img')?.dispatchEvent(new Event('load'))),
  };
}

/** jsdom 不加载图片，`complete` 一直为假，与正在下载时相同 */
const hidden = (image: HTMLImageElement) => image.hasAttribute('data-loading');

it('没到齐时藏着，到齐才显示；加载过的地址重新挂上时同样等到齐，但不再淡入', () => {
  const page = setup();
  page.show(<FadeImage src="https://example.test/a.jpg" alt="" />);
  expect(hidden(page.image())).toBe(true);
  expect(page.image().hasAttribute('data-instant')).toBe(false);
  page.load();
  expect(hidden(page.image())).toBe(false);

  page.show(<span />);
  page.show(<FadeImage src="https://example.test/a.jpg" alt="" />);
  expect(hidden(page.image())).toBe(true);
  expect(page.image().hasAttribute('data-instant')).toBe(true);
  page.load();
  expect(hidden(page.image())).toBe(false);
});

it('缺省换地址时旧图当场撤掉；同一张图换尺寸时沿用节点，旧图留着', () => {
  const page = setup();
  page.show(<FadeImage src="https://example.test/b.jpg" alt="" />);
  const first = page.image();
  page.load();
  page.show(<FadeImage src="https://example.test/c.jpg" alt="" />);
  expect(page.image()).not.toBe(first);
  expect(hidden(page.image())).toBe(true);

  page.show(<span />);
  page.show(<FadeImage steady src="https://example.test/d-64.jpg" alt="" />);
  const small = page.image();
  page.load();
  page.show(<FadeImage steady src="https://example.test/d-300.jpg" alt="" />);
  expect(page.image()).toBe(small);
  expect(hidden(small)).toBe(false);
});

it('Fluent 头像的图同样到齐才显示', () => {
  const page = setup();
  page.show(<Avatar name="听众" image={fadeImageSlot('https://example.test/avatar.jpg')} />);
  expect(hidden(page.image())).toBe(true);
  page.load();
  expect(hidden(page.image())).toBe(false);
});
