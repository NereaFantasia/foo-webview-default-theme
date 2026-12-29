// @vitest-environment jsdom
import { atom, createStore, Provider } from 'jotai';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { LibraryTrack } from 'foo-webview-sdk';
import { createTranslate } from '../../../../src/i18n/translate.ts';
import { zhCN } from '../../../../src/i18n/zhCN.ts';
import { bindService } from '../../../../src/kit/serviceKey.ts';
import { serviceMap, ServicesContext } from '../../../../src/kit/useService.ts';
import { SongCompare } from '../../../../src/library/song/SongCompare.tsx';
import { SongContext } from '../../../../src/library/song/songContext.ts';
import { bareTrack, type SongDeps } from '../../../../src/library/song/songSession.ts';
import { objectOpenerKey, type ObjectOpener } from '../../../../src/nav/objectOpener.ts';
import { NO_SOUND, type TrackReadings } from '../../../../src/track/info/trackSound.ts';

interface ActEnvironment {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
}

const READINGS: TrackReadings = {
  ...NO_SOUND,
  ceiling: 16040,
  dynamicRange: 9.6,
  loudness: -9.84,
  truePeak: 0.4,
  clips: 0,
};

const row = (handle: string, album: string): LibraryTrack => ({
  ...bareTrack({ handle, path: `file://${handle}`, absolutePath: handle, title: 'Teardrop' }),
  album,
  codec: 'FLAC',
  duration: 200,
  sampleRate: 44100,
});

function mount(deps: Pick<SongDeps, 'readings' | 'spectrogram'>, versions: LibraryTrack[]) {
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
  const context: SongDeps = {
    active: atom(true),
    sound: () => ({ sound: atom(NO_SOUND), dispose() {} }),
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
    ...deps,
  };
  const opener: ObjectOpener = {
    availability: () => 'ready',
    revision: atom(0),
    isHere: () => false,
    open: () => Promise.resolve('done'),
    pending: atom(null),
    notice: atom(null),
    dismissNotice() {},
    dispose() {},
  };
  const services = serviceMap([bindService(objectOpenerKey, opener)]);
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  act(() =>
    root.render(
      <Provider store={createStore()}>
        <ServicesContext value={services}>
          <SongContext value={context}>
            <SongCompare
              track={row('page', 'Mezzanine')}
              versions={versions}
              t={createTranslate(zhCN, {})}
              onPlayFrom={() => {}}
              onClose={() => {}}
            />
          </SongContext>
        </ServicesContext>
      </Provider>,
    ),
  );
  const close = () => act(() => root.unmount());
  onTestFinished(() => {
    close();
    container.remove();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(Element.prototype, 'animate');
  });
  return { close };
}

const cells = () =>
  [...document.querySelectorAll('[data-compare-row]')].map((line) =>
    [...line.querySelectorAll('td')].slice(2).map((cell) => cell.textContent),
  );

it('页面上的这一首排第一行，逐首取读数；没有的项与读不出的曲目写「—」，不影响后面几首', async () => {
  const asked: string[] = [];
  await act(async () => {
    mount(
      {
        readings: async ({ handle }) => {
          asked.push(handle);
          if (handle === 'broken') throw new Error('读不出');
          return READINGS;
        },
        spectrogram: async ({ handle }) => handle !== 'broken',
      },
      [row('broken', 'Bootleg'), row('live', 'Live')],
    );
  });
  await vi.waitFor(() => expect(asked).toEqual(['page', 'broken', 'live']));
  const full = ['16', '—', '10', '−9.8', '0.4', '0'];
  await vi.waitFor(() => expect(cells()).toEqual([full, Array(6).fill('—'), full]));
  const broken = document.querySelector('[data-compare-row="broken"]');
  expect(broken?.textContent).toContain('无法读取这首曲目的音频');
});

it('版本太多时只对比前几个并写明；关闭后不再取后面的', async () => {
  const asked: string[] = [];
  const view = mount(
    {
      readings: ({ handle }) => {
        asked.push(handle);
        return new Promise(() => {});
      },
      spectrogram: async () => true,
    },
    Array.from({ length: 12 }, (_, index) => row(`v${index}`, `专辑 ${index}`)),
  );
  expect(cells()).toHaveLength(8);
  expect(document.body.textContent).toContain('只对比前 8 个版本');
  view.close();
  await act(async () => {});
  expect(asked).toEqual(['page']);
});
