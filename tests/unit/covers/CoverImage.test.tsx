// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CoverImage } from '../../../src/covers/CoverImage.tsx';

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

/** jsdom 不解码图片：给图写上原始尺寸，再发 load */
function load(image: HTMLImageElement, width: number, height: number) {
  for (const [name, value] of [
    ['complete', true],
    ['naturalWidth', width],
    ['naturalHeight', height],
  ] as const)
    Object.defineProperty(image, name, { value, configurable: true });
  act(() => {
    image.dispatchEvent(new Event('load'));
  });
}

function show(src: string, width: number, height: number) {
  act(() => root.render(<CoverImage src={src} alt="" />));
  const image = host.querySelector('img');
  if (!image) throw new Error('没有画出图');
  load(image, width, height);
  return host.firstElementChild;
}

describe('方框里的封面', () => {
  it('16:9 的视频画面整张放进框里，下面垫一层同一张图', () => {
    const frame = show('https://example.test/mv.jpg', 1280, 720);
    expect(frame?.hasAttribute('data-wide')).toBe(true);
    const images = frame?.querySelectorAll('img') ?? [];
    expect(images).toHaveLength(2);
    expect([...images].map((image) => image.getAttribute('src'))).toEqual([
      'https://example.test/mv.jpg',
      'https://example.test/mv.jpg',
    ]);
    expect(images[0]?.getAttribute('aria-hidden')).toBe('true');
  });

  it('方形与接近方形的专辑封面照常铺满，不垫模糊层', () => {
    for (const [src, width, height] of [
      ['https://example.test/square.jpg', 600, 600],
      ['https://example.test/scan.jpg', 600, 630],
    ] as const) {
      const frame = show(src, width, height);
      expect(frame?.hasAttribute('data-wide')).toBe(false);
      expect(frame?.querySelectorAll('img')).toHaveLength(1);
    }
  });

  it('竖长的图同样整张放进框里', () => {
    expect(show('https://example.test/tall.jpg', 720, 1280)?.hasAttribute('data-wide')).toBe(true);
  });

  it('同一地址再挂上时直接按量过的形状画，不先按方形画一帧', () => {
    show('https://example.test/again.jpg', 1920, 1080);
    act(() => root.render(<span />));
    act(() => root.render(<CoverImage src="https://example.test/again.jpg" alt="" />));
    expect(host.firstElementChild?.hasAttribute('data-wide')).toBe(true);
  });
});
