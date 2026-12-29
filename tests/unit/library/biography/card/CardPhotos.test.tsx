import { Provider } from 'jotai/react';
import { atom, createStore } from 'jotai/vanilla';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import {
  startExternalLinkGate,
  type ExternalLinkGate,
} from '../../../../../src/kit/external-link/externalLinkGate.ts';
import { ExternalLinkProvider } from '../../../../../src/kit/external-link/ExternalLinkProvider.tsx';
import type { BiographyPhotosState } from '../../../../../src/library/biography/biographyPhotos.ts';
import { CardPhotos } from '../../../../../src/library/biography/card/CardPhotos.tsx';
import { startCommandRegistry } from '../../../../../src/nav/commandRegistry.ts';
import { CommandsContext } from '../../../../../src/nav/useCommand.ts';
import { startPlayingTrack } from '../../../../fixtures/playingTrack.ts';

const AVATAR = 'https://p1.music.126.net/avatar.jpg';

function render(
  state: Partial<BiographyPhotosState>,
  props: {
    readonly avatar?: string | null;
    readonly searching?: boolean;
    readonly preferred?: string;
  } = {},
  links?: ExternalLinkGate,
): string {
  const service = {
    state: atom<BiographyPhotosState>({
      artist: 'Nujabes',
      photos: [],
      loading: false,
      failed: false,
      truncated: false,
      ...state,
    }),
    refresh() {},
    dispose() {},
  };
  const card = <CardPhotos service={service} name="Nujabes" top={0} {...props} />;
  return renderToStaticMarkup(
    <Provider store={createStore()}>
      {links ? (
        <CommandsContext value={startCommandRegistry(null)}>
          <ExternalLinkProvider service={links}>{card}</ExternalLinkProvider>
        </CommandsContext>
      ) : (
        card
      )}
    </Provider>,
  );
}

test('没有照片时用平台头像，不能打开大图，也不报本地照片读取失败', () => {
  const html = render({ failed: true }, { avatar: AVATAR, searching: true });
  expect(html).toContain('p1.music.126.net/avatar.jpg');
  expect(html).not.toContain('<button');
  expect(html).not.toContain('role="status"');
});

test('还在找的时候占住照片的位置，找完一张也没有才换成首字母', () => {
  expect(render({}, { searching: true })).not.toContain('data-biography-monogram');
  expect(render({ loading: true })).not.toContain('data-biography-monogram');
  expect(render({})).toContain('data-biography-monogram');
});

test('一张照片也没有而且读取失败时写明，给重试', () => {
  expect(render({ failed: true })).toMatch(/role="status".*<button/s);
  expect(render({ failed: true }, { searching: true })).not.toContain('role="status"');
});

test('设了头像的艺人先显示那一张，那张不在了就回到第一张', async () => {
  // 有照片时大图一并挂上，它要外部链接与命令服务
  const env = await startPlayingTrack();
  const links = startExternalLinkGate(env.store, env.host.fb);
  const photos = ['first', 'chosen'].map((key) => ({
    key,
    album: '',
    url: `https://example.com/${key}.jpg`,
  }));
  expect(render({ photos }, { preferred: 'chosen' }, links)).toContain('chosen.jpg');
  expect(render({ photos }, { preferred: 'gone' }, links)).toContain('first.jpg');
  links.dispose();
});
