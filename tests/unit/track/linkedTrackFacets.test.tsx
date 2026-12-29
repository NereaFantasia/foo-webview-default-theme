// @vitest-environment jsdom
import { createStore, Provider } from 'jotai';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { facetIndexOf } from '../../../src/track/filter-pane/linkedFacets.ts';
import { TrackFacets } from '../../../src/track/TrackFacets.tsx';
import { startTrackFilter } from '../../../src/track/trackFilterState.ts';

interface ActEnvironment {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
}
const env: typeof globalThis & ActEnvironment = globalThis;
beforeEach(() => {
  env.IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  env.IS_REACT_ACT_ENVIRONMENT = false;
});

const track = (handle: string, genre: string, artist: string) => ({
  handle,
  genre,
  date: '1998',
  artist,
  artists: [artist],
  album: '',
  albumArtists: [],
  absolutePath: '',
});
const INDEX = facetIndexOf([
  track('a', 'Jazz', 'Miles Davis'),
  track('b', 'Jazz', 'Bill Evans'),
  track('c', 'Rock', 'Queen'),
]);

function mount(base: ReadonlySet<string> | null = null) {
  const store = createStore();
  const service = startTrackFilter(store);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() =>
    root.render(
      <Provider store={store}>
        <TrackFacets service={service} index={INDEX} base={base} />
      </Provider>,
    ),
  );
  const column = (id: string) => container.querySelector(`[data-facet-column="${id}"]`);
  const boxes = (id: string) => [...(column(id)?.querySelectorAll('input[type=checkbox]') ?? [])];
  const names = (id: string) =>
    boxes(id).map((box) => box.closest('.fui-Checkbox')?.textContent ?? '');
  return {
    names,
    facets: () => store.get(service.state).facets,
    click: (id: string, name: string) =>
      act(() => {
        const box = boxes(id)[names(id).indexOf(name)];
        if (!(box instanceof HTMLInputElement)) throw new Error(`没有这一项：${name}`);
        box.click();
      }),
    /** 栏头写着已选几项的键，清掉整栏 */
    clearColumn: (id: string) => act(() => column(id)?.querySelector('button')?.click()),
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

it('左边的勾选收窄右边的取值；换掉左边的，右边对不上的勾选随之去掉', () => {
  const view = mount();
  view.click('genre', 'Jazz');
  expect(view.names('genre')).toEqual(['Jazz', 'Rock']);
  expect(view.names('artist')).toEqual(['Bill Evans', 'Miles Davis']);
  view.click('artist', 'Bill Evans');
  view.click('genre', 'Rock');
  expect([...view.facets().artist]).toEqual(['Bill Evans']);
  view.click('genre', 'Jazz');
  expect([...view.facets().genre]).toEqual(['Rock']);
  expect(view.facets().artist.size).toBe(0);
  view.unmount();
});

it('清掉整栏时几项一起去掉；其余条件筛掉的曲目不出取值', () => {
  const view = mount(new Set(['a', 'c']));
  expect(view.names('artist')).toEqual(['Miles Davis', 'Queen']);
  view.click('genre', 'Jazz');
  view.click('genre', 'Rock');
  view.clearColumn('genre');
  expect(view.facets().genre.size).toBe(0);
  view.unmount();
});
