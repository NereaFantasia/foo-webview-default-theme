// @vitest-environment jsdom
import { Provider } from 'jotai/react';
import { atom, createStore } from 'jotai/vanilla';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { coverThumbsKey, type CoverThumbs } from '../../../src/covers/coverThumbs.ts';
import { translateAtom } from '../../../src/i18n/locale.ts';
import { ServicesContext, serviceMap } from '../../../src/kit/useService.ts';
import { backendStateKey } from '../../../src/server/backendConnection.ts';
import type { BackendHealth } from '../../../src/server/backendProtocol.ts';
import type { StoreUsage } from '../../../src/server/storeUsage.ts';
import { CoverCacheCard, SpectrogramCacheCard } from '../../../src/settings/CacheUsageCards.tsx';
import {
  spectrogramCacheKey,
  startSpectrogramCache,
} from '../../../src/track/info/spectrogramCache.ts';

interface ActEnvironment {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
}

const MIB = 1024 * 1024;

function mount(
  options: { connected?: boolean; clear?: () => Promise<void>; spectra?: boolean } = {},
) {
  const store = createStore();
  let usage: StoreUsage = { count: 120, bytes: 2.5 * MIB };
  const thumbs: CoverThumbs = {
    local: (url) => Promise.resolve(url),
    keep: vi.fn(),
    forget: vi.fn(),
    subscribe: () => () => {},
    usage: vi.fn(() => Promise.resolve(usage)),
    clear: vi.fn(
      options.clear ??
        (() => {
          usage = { count: 0, bytes: 0 };
          return Promise.resolve();
        }),
    ),
    dispose: vi.fn(),
  };
  let bytes = 3 * MIB;
  const spectra = startSpectrogramCache({
    get: async () => null,
    put: async () => {},
    usage: async () => ({ count: bytes ? 1 : 0, bytes }),
    clear: async () => {
      bytes = 0;
    },
  });
  const backend = {
    failed: atom(false),
    port: atom<number | null>(options.connected === false ? null : 4321),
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
              { key: coverThumbsKey, value: thumbs },
              { key: spectrogramCacheKey, value: spectra },
              { key: backendStateKey, value: backend },
            ]),
          },
          createElement(options.spectra ? SpectrogramCacheCard : CoverCacheCard),
        ),
      ),
    );
  });
  return {
    t: store.get(translateAtom),
    thumbs,
    text: () => container.textContent ?? '',
    button: () => container.querySelector('button'),
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe('缓存设置卡', () => {
  let environment: ActEnvironment;

  beforeEach(() => {
    environment = globalThis as ActEnvironment;
    environment.IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterEach(() => {
    delete environment.IS_REACT_ACT_ENVIRONMENT;
  });

  it('声谱图单独统计，清理后重新显示占用且保留封面', async () => {
    const view = mount({ spectra: true });
    await vi.waitFor(() => expect(view.text()).toContain('3 MiB'));
    expect(view.text()).toContain(view.t('settings.spectrogramCache'));
    await act(async () => view.button()?.click());
    await vi.waitFor(() => expect(view.text()).toContain('0 MiB'));
    expect(await view.thumbs.usage()).toMatchObject({ bytes: 2.5 * MIB });
    view.unmount();
  });

  it('说明行写张数与大小；清理后重读占用', async () => {
    const view = mount();
    await vi.waitFor(() =>
      expect(view.text()).toContain(
        view.t('settings.coverCacheUsage', { count: 120, size: '2.5' }),
      ),
    );
    await act(async () => view.button()?.click());
    await vi.waitFor(() =>
      expect(view.text()).toContain(view.t('settings.coverCacheUsage', { count: 0, size: '0' })),
    );
    expect(view.thumbs.clear).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it('清理失败时写明，清理键可以再点', async () => {
    const view = mount({ clear: () => Promise.reject(new Error('busy')) });
    await vi.waitFor(() => expect(view.button()?.disabled).toBe(false));
    await act(async () => view.button()?.click());
    await vi.waitFor(() => expect(view.text()).toContain(view.t('settings.cacheClearFailed')));
    expect(view.button()?.disabled).toBe(false);
    view.unmount();
  });

  it('本地服务没连上时写明不可用，不读占用，清理键禁用', () => {
    const view = mount({ connected: false });
    expect(view.text()).toContain(view.t('settings.cacheUnavailable'));
    expect(view.thumbs.usage).not.toHaveBeenCalled();
    expect(view.button()?.disabled).toBe(true);
    view.unmount();
  });
});
