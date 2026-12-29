// @vitest-environment jsdom
import { FluentProvider, webLightTheme } from '@fluentui/react-components';
import { MotionBehaviourProvider } from '@fluentui/react-motion';
import { createStore, Provider } from 'jotai';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { ProgressBar } from '../../../src/kit/ProgressBar.tsx';
import { chooseMotion } from '../../../src/motion/reducedMotion.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, 'animate');
});

it('减弱动效时，进度未知的进度条照常显示', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  // jsdom 没有 Web Animations：与浏览器一样，无限循环的动画不能推到终点
  vi.stubGlobal(
    'Animation',
    class {
      persist() {}
    },
  );
  Reflect.set(Element.prototype, 'animate', (_: unknown, options: KeyframeAnimationOptions) => ({
    persist() {},
    cancel() {},
    finish() {
      if (options.iterations === Infinity) throw new DOMException('', 'InvalidStateError');
    },
  }));
  const store = createStore();
  chooseMotion(store, 'reduce', null);
  const host = document.createElement('div');
  const root = createRoot(host);
  act(() =>
    root.render(
      <Provider store={store}>
        <FluentProvider theme={webLightTheme}>
          <MotionBehaviourProvider value="skip">
            <ProgressBar aria-label="载入" />
          </MotionBehaviourProvider>
        </FluentProvider>
      </Provider>,
    ),
  );
  expect(host.querySelector('[role="progressbar"]')).not.toBeNull();
  act(() => root.unmount());
});
