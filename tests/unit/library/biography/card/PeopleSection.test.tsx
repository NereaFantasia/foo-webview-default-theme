// @vitest-environment jsdom
import { Provider } from 'jotai/react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { startExternalLinkGate } from '../../../../../src/kit/external-link/externalLinkGate.ts';
import { ExternalLinkProvider } from '../../../../../src/kit/external-link/ExternalLinkProvider.tsx';
import { bindService } from '../../../../../src/kit/serviceKey.ts';
import { serviceMap, ServicesContext } from '../../../../../src/kit/useService.ts';
import { PeopleSection } from '../../../../../src/library/biography/card/PeopleSection.tsx';
import { objectOpenerKey } from '../../../../../src/nav/objectOpener.ts';
import { stubObjectOpener } from '../../../../fixtures/objectOpenerStub.ts';
import { startPlayingTrack } from '../../../../fixtures/playingTrack.ts';

it('媒体库里没有的相似艺人：Apple 艺人页在应用内打开，其余地址仍是外链', async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const env = await startPlayingTrack();
  const opener = stubObjectOpener();
  const open = vi.spyOn(opener, 'open');
  const links = startExternalLinkGate(env.store, env.host.fb);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  act(() =>
    root.render(
      <Provider store={env.store}>
        <ServicesContext value={serviceMap([bindService(objectOpenerKey, opener)])}>
          <ExternalLinkProvider service={links}>
            <PeopleSection
              title="相似艺人"
              name="similar"
              people={[
                {
                  name: 'Uyama Hiroto',
                  note: 'Apple Music',
                  url: 'https://music.apple.com/cn/artist/uyama-hiroto/123',
                },
                { name: 'Fat Jon', note: 'Last.fm', url: 'https://www.last.fm/music/Fat+Jon' },
              ]}
            />
          </ExternalLinkProvider>
        </ServicesContext>
      </Provider>,
    ),
  );
  expect(host.querySelector('[aria-label="Fat Jon Last.fm"]')).not.toBeNull();
  expect(host.querySelector('[aria-label="Uyama Hiroto Apple Music"]')).toBeNull();
  const inApp = [...host.querySelectorAll<HTMLElement>('span, button, a')].find(
    (element) => element.textContent === 'Uyama Hiroto' && element.children.length === 0,
  );
  act(() => inApp?.click());
  expect(open.mock.calls[0]?.[0]).toEqual({
    kind: 'onlineList',
    list: { kind: 'artist', ref: { platform: 'am', id: '123' }, title: 'Uyama Hiroto' },
  });
  act(() => root.unmount());
  host.remove();
  links.dispose();
});
