// @vitest-environment jsdom
import { Provider } from 'jotai/react';
import { atom, createStore } from 'jotai/vanilla';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { translateAtom } from '../../../src/i18n/locale.ts';
import { ServicesContext, serviceMap } from '../../../src/kit/useService.ts';
import {
  listenHistoryKey,
  type ListenHistoryService,
} from '../../../src/playback/listenHistory.ts';
import { backendStateKey } from '../../../src/server/backendConnection.ts';
import type { BackendHealth } from '../../../src/server/backendProtocol.ts';
import type { ListenStats } from '../../../src/server/listenHistoryProtocol.ts';
import { ListenHistoryDataCard } from '../../../src/settings/UserDataCards.tsx';

interface ActEnvironment {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
}

const MIB = 1024 * 1024;

function mount(options: { unsaved?: boolean } = {}) {
  const store = createStore();
  let usage: ListenStats = { count: 42, bytes: 1.5 * MIB, saved: !options.unsaved };
  const history: ListenHistoryService = {
    unsaved: atom(options.unsaved ?? false),
    usage: vi.fn(() => Promise.resolve(usage)),
    count: () => Promise.resolve(0),
    clear: vi.fn(() => {
      usage = { count: 0, bytes: 0, saved: true };
      return Promise.resolve();
    }),
    dispose: vi.fn(),
  };
  const backend = {
    failed: atom(false),
    port: atom<number | null>(4321),
    health: atom<BackendHealth | null>(null),
  };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      createElement(
        Provider,
        { store },
        createElement(
          ServicesContext,
          {
            value: serviceMap([
              { key: listenHistoryKey, value: history },
              { key: backendStateKey, value: backend },
            ]),
          },
          createElement(ListenHistoryDataCard),
        ),
      ),
    );
  });
  const t = store.get(translateAtom);
  const dialogButton = (label: string) =>
    [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')].find(
      (button) => button.textContent === label,
    );
  return {
    t,
    history,
    text: () => container.textContent ?? '',
    clear: () => container.querySelector('button'),
    confirm: () => dialogButton(t('settings.clear')),
    cancel: () => dialogButton(t('common.cancel')),
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe('收听记录设置卡', () => {
  let environment: ActEnvironment;

  beforeEach(() => {
    environment = globalThis as ActEnvironment;
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    // jsdom 没有 matchMedia 与 Web Animations：确认框的进出场立即播完
    vi.stubGlobal('matchMedia', (media: string) => ({
      media,
      matches: false,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    }));
    Object.defineProperty(Element.prototype, 'animate', {
      configurable: true,
      value: () => ({
        finished: Promise.resolve(),
        currentTime: 0,
        playState: 'finished',
        cancel() {},
        pause() {},
        play() {},
        finish() {},
        persist() {},
        commitStyles() {},
        updatePlaybackRate() {},
        addEventListener() {},
        removeEventListener() {},
      }),
    });
  });

  afterEach(() => {
    delete environment.IS_REACT_ACT_ENVIRONMENT;
    vi.unstubAllGlobals();
    Reflect.deleteProperty(Element.prototype, 'animate');
  });

  it('清除前先确认，焦点在取消键；取消不删，确认后删掉并重读占用', async () => {
    const view = mount();
    await vi.waitFor(() =>
      expect(view.text()).toContain(
        view.t('settings.listenHistoryUsage', { count: 42, size: '1.5' }),
      ),
    );
    await act(async () => view.clear()?.click());
    await vi.waitFor(() => expect(document.activeElement).toBe(view.cancel()));
    await act(async () => view.cancel()?.click());
    expect(view.history.clear).not.toHaveBeenCalled();
    await act(async () => view.clear()?.click());
    await vi.waitFor(() => expect(view.confirm()).toBeDefined());
    await act(async () => view.confirm()?.click());
    await vi.waitFor(() =>
      expect(view.text()).toContain(view.t('settings.listenHistoryUsage', { count: 0, size: '0' })),
    );
    expect(view.history.clear).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it('记录没有落盘时说明行写明本次运行的记录会丢失', async () => {
    const view = mount({ unsaved: true });
    await vi.waitFor(() => expect(view.history.usage).toHaveBeenCalled());
    expect(view.text()).toContain(view.t('info.listenHistoryUnsavedDetail'));
    view.unmount();
  });
});
