// @vitest-environment jsdom
import { atom, createStore, Provider } from 'jotai';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { createTranslate } from '../../../../src/i18n/translate.ts';
import { zhCN } from '../../../../src/i18n/zhCN.ts';
import { installPrefStorage } from '../../../../src/kit/localPref.ts';
import { SongContext } from '../../../../src/library/song/songContext.ts';
import type { SongDeps } from '../../../../src/library/song/songSession.ts';
import { SongSpectrogram } from '../../../../src/library/song/SongSpectrogram.tsx';
import type { Spectrogram } from '../../../../src/track/info/spectrogram.ts';
import { startSpectrogramCache } from '../../../../src/track/info/spectrogramCache.ts';
import { NO_SOUND, type TrackSound } from '../../../../src/track/info/trackSound.ts';
import { makeTrack } from '../../../fixtures/tracks.ts';

interface ActEnvironment {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
}

const DATA: Spectrogram = {
  columns: 2,
  rows: 2,
  levels: new Uint8ClampedArray([0, 0, 0, 255]),
  nyquist: 20000,
  duration: 200,
  filled: 2,
  complete: true,
};

const READY: TrackSound = { ...NO_SOUND, loudness: -9, ceiling: 15000 };

function mount(
  measure: SongDeps['spectrogram'],
  handle: string,
  before: TrackSound = READY,
  cache?: SongDeps['spectrogramCache'],
) {
  (globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  // jsdom 没有 matchMedia 与 Element.animate：对话框的出入场动画立即播完
  vi.stubGlobal('matchMedia', (media: string) => ({
    media,
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    value: () => ({
      finished: Promise.resolve(),
      playState: 'finished',
      cancel() {},
      pause() {},
      play() {},
      persist() {},
      updatePlaybackRate() {},
      addEventListener() {},
      removeEventListener() {},
    }),
  });
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const played: number[] = [];
  const track = { ...makeTrack(), handle, duration: 200 };
  const store = createStore();
  const sound = atom(before);
  const deps: SongDeps = {
    active: atom(true),
    sound: () => ({ sound: atom(NO_SOUND), dispose() {} }),
    readings: () => Promise.resolve(null),
    spectrogram: measure,
    ...(cache ? { spectrogramCache: cache } : {}),
    lyrics: () => ({
      state: atom({ status: 'missing' as const, key: '', reason: 'local' as const }),
      dispose() {},
    }),
    online: {
      facts: () => Promise.resolve(null),
      about: () => Promise.resolve(null),
      videoFormat: () => Promise.resolve(null),
      plays: () => Promise.resolve(0),
      want() {},
      offline: atom(false),
      address: () => atom(null),
    },
  };
  const render = (modified?: number) =>
    act(() =>
      root.render(
        <Provider store={store}>
          <SongContext value={deps}>
            <SongSpectrogram
              modified={modified}
              track={track}
              title="Teardrop"
              playing={false}
              sound={sound}
              t={createTranslate(zhCN, {})}
              onPlayFrom={(seconds) => played.push(seconds)}
            />
          </SongContext>
        </Provider>,
      ),
    );
  render();
  const close = () => act(() => root.unmount());
  onTestFinished(() => {
    close();
    container.remove();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(Element.prototype, 'animate');
  });
  const ready = () => act(async () => store.set(sound, READY));
  return { container, played, ready, close, render };
}

const query = (selector: string) => {
  const element = document.querySelector<HTMLElement>(selector);
  if (!element) throw new Error(`没有 ${selector}`);
  return element;
};

it('读数算完后才算声谱图；单击打开大图，写出鼠标所在处的读数，单击图从那一刻播放', async () => {
  const measure = vi.fn<SongDeps['spectrogram']>(async (_track, _signal, report) => {
    report(DATA);
    return true;
  });
  const { container, played, ready } = mount(measure, 'a', { ...NO_SOUND, pending: true });
  expect(measure).not.toHaveBeenCalled();
  await ready();
  expect(measure).toHaveBeenCalledOnce();
  expect(container.textContent).toBe('声谱图0–20 kHz');

  await act(async () => query('[data-spectrogram-preview]').click());
  const readings = query('[data-spectrogram-readings]');
  expect(readings.textContent).toBe('');
  expect(document.querySelector('[role="tab"]')).toBeNull();
  const field = query('[data-spectrogram-field]');
  field.getBoundingClientRect = () => new DOMRect(100, 50, 400, 200);
  const at = { bubbles: true, clientX: 400, clientY: 100 };
  act(() => void field.dispatchEvent(new MouseEvent('pointermove', at)));
  expect(readings.textContent).toBe('2:3015.0 kHz0 dB');
  act(() => void field.dispatchEvent(new MouseEvent('click', at)));
  expect(played).toEqual([150]);
});

it('文件属性暂时消失和恢复时大图保持打开，修改时间变化后显示新频谱', async () => {
  let modified = 1000;
  const cache = startSpectrogramCache(
    {
      get: async () => null,
      put: async () => {},
      usage: async () => ({ count: 0, bytes: 0 }),
      clear: async () => {},
    },
    { file: { getInfo: async () => ({ success: true, exists: true, size: 123, modified }) } },
  );
  const view = mount(
    async (_track, _signal, report) => {
      report({ ...DATA, nyquist: modified === 1000 ? 20000 : 48000 });
      return true;
    },
    'refresh',
    READY,
    cache,
  );
  await view.ready();
  await act(async () => query('[data-spectrogram-preview]').click());
  const field = query('[data-spectrogram-field]');
  await view.render(modified);
  await view.render();
  await view.render(modified);
  expect(query('[data-spectrogram-field]')).toBe(field);
  expect(view.container.textContent).toContain('20 kHz');
  modified = 2000;
  await act(async () => {
    await view.render(modified);
  });
  await vi.waitFor(() => expect(view.container.textContent).toContain('48 kHz'));
  expect(query('[data-spectrogram-field]')).toBe(field);
});

it('指针在大图上时才画出频谱上限，移开后消失', async () => {
  const { ready } = mount(async (_track, _signal, report) => {
    report(DATA);
    return true;
  }, 'f');
  await ready();
  await act(async () => query('[data-spectrogram-preview]').click());
  const mark = () => document.querySelector<HTMLElement>('[data-spectrogram-ceiling]');
  expect(mark()).toBeNull();
  const field = query('[data-spectrogram-field]');
  field.getBoundingClientRect = () => new DOMRect(0, 0, 400, 200);
  act(() => void field.dispatchEvent(new MouseEvent('pointermove', { bubbles: true })));
  expect(mark()?.textContent).toBe('频谱上限 15 kHz');
  expect(mark()?.style.top).toBe('25%');
  act(() => void field.dispatchEvent(new MouseEvent('pointerout', { bubbles: true })));
  expect(mark()).toBeNull();
});

it('采样率高于 48 kHz 时可只看 0–24 kHz，读数与频谱上限跟着换', async () => {
  const { ready } = mount(async (_track, _signal, report) => {
    report({ ...DATA, nyquist: 96000 });
    return true;
  }, 'g');
  await ready();
  await act(async () => query('[data-spectrogram-preview]').click());
  const field = query('[data-spectrogram-field]');
  field.getBoundingClientRect = () => new DOMRect(0, 0, 400, 200);
  const at = { bubbles: true, clientX: 300, clientY: 100 };
  const hover = () => act(() => void field.dispatchEvent(new MouseEvent('pointermove', at)));
  const mark = () => query('[data-spectrogram-ceiling]').style.top;
  hover();
  expect(query('[data-spectrogram-readings]').textContent).toContain('48.0 kHz');
  expect(mark()).toBe('84.375%');

  const [, tab] = document.querySelectorAll<HTMLElement>('[role="tab"]');
  expect(tab?.textContent).toContain('0–24 kHz');
  await act(async () => tab?.click());
  hover();
  expect(query('[data-spectrogram-readings]').textContent).toContain('12.0 kHz');
  expect(mark()).toBe('37.5%');
});

it('离开后再回到同一首时直接用算过的', async () => {
  const measure = vi.fn<SongDeps['spectrogram']>(async (_track, _signal, report) => {
    report(DATA);
    return true;
  });
  await mount(measure, 'b').ready();
  const again = mount(measure, 'b');
  await again.ready();
  expect(measure).toHaveBeenCalledOnce();
  expect(again.container.textContent).toBe('声谱图0–20 kHz');
});

it('读不出音频时不占位置；页面关闭后停止计算', async () => {
  const failed = mount(async () => false, 'c');
  await failed.ready();
  expect(failed.container.textContent).toBe('');

  let aborted = false;
  const endless = mount(
    (_track, signal) =>
      new Promise((resolve) => {
        signal.addEventListener('abort', () => {
          aborted = true;
          resolve(false);
        });
      }),
    'd',
  );
  await endless.ready();
  expect(aborted).toBe(false);
  endless.close();
  expect(aborted).toBe(true);
});

it('配色缺省跟随封面，换一套后下次打开仍是它', async () => {
  const storage = new Map<string, string>();
  installPrefStorage({
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => void storage.set(key, value),
  });
  onTestFinished(() => installPrefStorage(null));
  const { ready } = mount(async () => true, 'e');
  await ready();
  await act(async () => query('[data-spectrogram-preview]').click());
  expect(query('[role="combobox"]').textContent).toBe('跟随封面');
  await act(async () => query('[role="combobox"]').click());
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (one) => one.textContent === 'Magma',
  );
  await act(async () => option?.click());
  expect(query('[role="combobox"]').textContent).toBe('Magma');
  expect([...storage.values()]).toEqual(['magma']);
});
