// @vitest-environment jsdom
import { Provider } from 'jotai/react';
import { createStore } from 'jotai/vanilla';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  seekDecorAtom,
  usePublishSeekDecor,
  type SeekDecor,
} from '../../../../src/playback/seek/seekDecor.ts';

interface ActEnvironment {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
}

const CHAPTERS: SeekDecor = { marks: [60, 120], preview: () => null };

function Publisher({ active, decor }: { readonly active: boolean; readonly decor: SeekDecor }) {
  usePublishSeekDecor(active, decor);
  return null;
}

describe('视频页交给全局进度条的装饰', () => {
  let root: Root;
  let store: ReturnType<typeof createStore>;

  beforeEach(() => {
    (globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT = true;
    root = createRoot(document.createElement('div'));
    store = createStore();
  });
  afterEach(() => {
    act(() => root.unmount());
  });

  function render(active: boolean, decor: SeekDecor) {
    act(() =>
      root.render(
        <Provider store={store}>
          <Publisher active={active} decor={decor} />
        </Provider>,
      ),
    );
  }

  it('视频页在前台时全局进度条带章节，离开前台后还原', () => {
    render(true, CHAPTERS);
    expect(store.get(seekDecorAtom)).toBe(CHAPTERS);
    render(false, CHAPTERS);
    expect(store.get(seekDecorAtom)).toBeNull();
  });

  it('没有章节与预览帧的视频不改全局进度条', () => {
    render(true, {});
    expect(store.get(seekDecorAtom)).toBeNull();
  });

  it('视频页卸下后全局进度条还原', () => {
    render(true, CHAPTERS);
    act(() => root.unmount());
    expect(store.get(seekDecorAtom)).toBeNull();
    root = createRoot(document.createElement('div'));
  });
});
