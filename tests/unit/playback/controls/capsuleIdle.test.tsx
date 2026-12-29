// @vitest-environment jsdom
import { Provider } from 'jotai/react';
import { createStore } from 'jotai/vanilla';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  capsuleIdleAtom,
  capsuleInUse,
  registerCapsuleRoot,
  usePublishCapsuleIdle,
} from '../../../../src/playback/controls/capsuleIdle.ts';
import { PLAYER_SURFACE_ATTR } from '../../../../src/playback/controls/playerFocus.ts';

interface ActEnvironment {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
}

function Publisher({ idle }: { readonly idle: boolean }) {
  usePublishCapsuleIdle(idle);
  return null;
}

describe('悬浮胶囊随视频画面闲置收起', () => {
  let root: Root;
  let store: ReturnType<typeof createStore>;

  beforeEach(() => {
    (globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT = true;
    root = createRoot(document.createElement('div'));
    store = createStore();
  });
  afterEach(() => {
    act(() => root.unmount());
    document.body.replaceChildren();
  });

  const render = (idle: boolean) =>
    act(() =>
      root.render(
        <Provider store={store}>
          <Publisher idle={idle} />
        </Provider>,
      ),
    );

  it('视频页闲置时胶囊收起，唤出或离开视频页时还原', () => {
    render(true);
    expect(store.get(capsuleIdleAtom)).toBe(true);
    render(false);
    expect(store.get(capsuleIdleAtom)).toBe(false);
    render(true);
    act(() => root.unmount());
    expect(store.get(capsuleIdleAtom)).toBe(false);
    root = createRoot(document.createElement('div'));
  });

  it('焦点在胶囊或它弹出的浮层里、胶囊的菜单开着时算在用；注销后不再算', () => {
    const capsule = document.createElement('div');
    const key = document.createElement('button');
    const surface = document.createElement('div');
    surface.setAttribute(PLAYER_SURFACE_ATTR, 'volume');
    const inSurface = document.createElement('button');
    surface.append(inSurface);
    capsule.append(key);
    document.body.append(capsule, surface);
    const unregister = registerCapsuleRoot(capsule);
    expect(capsuleInUse()).toBe(false);
    key.focus();
    expect(capsuleInUse()).toBe(true);
    inSurface.focus();
    expect(capsuleInUse()).toBe(true);
    inSurface.blur();
    key.setAttribute('aria-expanded', 'true');
    expect(capsuleInUse()).toBe(true);
    unregister();
    expect(capsuleInUse()).toBe(false);
  });
});
