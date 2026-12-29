// @vitest-environment jsdom
import { atom, createStore } from 'jotai/vanilla';
import { Provider } from 'jotai/react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished } from 'vitest';
import { HomeContext } from '../../../../src/library/home/homeContext.ts';
import { HomeTallCard } from '../../../../src/library/home/HomeTallCard.tsx';

it('有海报时铺海报，取不到时退回封面；换了海报再试', () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
  });
  const show = (poster?: string) =>
    act(() =>
      root.render(
        <Provider store={createStore()}>
          <HomeContext value={{ busy: atom(false) } as never}>
            <HomeTallCard
              item="1"
              name="放松歌单"
              covers={[<i key="cover" data-cover />]}
              poster={poster}
              caption=""
              title=""
              detail=""
              onOpen={() => {}}
              onMenu={() => {}}
            />
          </HomeContext>
        </Provider>,
      ),
    );
  const poster = () => host.querySelector('[data-home-poster]');
  show('https://example.com/a.jpg');
  expect(poster()).not.toBeNull();
  expect(host.querySelector('[data-cover]')).toBeNull();

  act(() => void poster()?.dispatchEvent(new Event('error')));
  expect(poster()).toBeNull();
  expect(host.querySelector('[data-cover]')).not.toBeNull();

  show('https://example.com/b.jpg');
  expect(poster()).not.toBeNull();
});
