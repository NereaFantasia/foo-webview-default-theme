// @vitest-environment jsdom
import { getDefaultStore } from 'jotai/vanilla';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { bindService } from '../../../../src/kit/serviceKey.ts';
import { serviceMap, ServicesContext } from '../../../../src/kit/useService.ts';
import { objectOpenerKey } from '../../../../src/nav/objectOpener.ts';
import { onlineListsKey, startOnlineLists } from '../../../../src/playback/onlineLists.ts';
import { InfoStaff } from '../../../../src/track/info/InfoStaff.tsx';
import { stubObjectOpener } from '../../../fixtures/objectOpenerStub.ts';

/** 元素一被观察就当作进了视口 */
class SeenAtOnce {
  constructor(private readonly report: (entries: { isIntersecting: boolean }[]) => void) {}
  observe(): void {
    this.report([{ isIntersecting: true }]);
  }
  disconnect(): void {}
}

afterEach(() => void vi.unstubAllGlobals());

it('名单里有艺人页而没给头像的人用艺人页的照片，其余的人不取艺人资料', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('IntersectionObserver', SeenAtOnce);
  const ref = (id: string) => ({ platform: 'am' as const, id });
  const list = vi.fn(async () => ({
    owner: { ref: ref('1'), name: 'jixwang', avatar: 'https://example.com/jix.jpg' },
    items: [],
    nextCursor: null,
    total: 0,
    discardedCount: 0,
  }));
  const lists = startOnlineLists(getDefaultStore(), {
    list: list as never,
    savedList: async () => null,
  });
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <ServicesContext
        value={serviceMap([
          bindService(objectOpenerKey, stubObjectOpener()),
          bindService(onlineListsKey, lists),
        ])}
      >
        <InfoStaff
          online
          people={[
            { ref: ref('1'), name: 'jixwang', roles: ['声乐'] },
            { ref: null, name: '王鑫', roles: ['录音'] },
            { ref: ref('2'), name: '电台', roles: ['制作'], avatar: 'https://example.com/r.jpg' },
          ]}
        />
      </ServicesContext>,
    ),
  );
  expect([...host.querySelectorAll('img')].map((image) => image.getAttribute('src'))).toEqual([
    'https://example.com/jix.jpg',
    'https://example.com/r.jpg',
  ]);
  expect(list).toHaveBeenCalledTimes(1);
  act(() => root.unmount());
  lists.dispose();
});
