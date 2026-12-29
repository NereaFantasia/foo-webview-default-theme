import { Provider } from 'jotai/react';
import { atom, createStore } from 'jotai/vanilla';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { artistsEn } from '../../../../../src/i18n/artistsEn.ts';
import { biographyEn } from '../../../../../src/i18n/biographyEn.ts';
import {
  durationFigure,
  LibrarySection,
} from '../../../../../src/library/biography/card/LibrarySection.tsx';
import type {
  BiographyLibraryState,
  BiographyLibrarySummary,
} from '../../../../../src/library/biography/local/biographyLibrary.ts';

function render(summary: Partial<BiographyLibrarySummary> | null, failed = false): string {
  const state = atom<BiographyLibraryState>({
    artist: 'D-Fencer',
    summary: summary && {
      tracks: 0,
      duration: 0,
      albums: 0,
      appearances: 0,
      collaborators: [],
      ...summary,
    },
    loading: false,
    failed,
    truncated: false,
  });
  return renderToStaticMarkup(
    <Provider store={createStore()}>
      <LibrarySection
        artist="D-Fencer"
        service={{ state, ready: Promise.resolve(), refresh() {}, dispose() {} }}
      />
    </Provider>,
  );
}

test('媒体库里没有这位艺人时不画这一节；读取失败时仍画出来，给重试', () => {
  expect(render(null)).not.toContain('data-info-section="library"');
  expect(render({ tracks: 0 })).not.toContain('data-info-section="library"');
  expect(render(null, true)).toMatch(/data-info-section="library".*<button/s);
});

test('没有自己的专辑或没有参与的专辑时，对应的一项不写 0', () => {
  const guest = render({ tracks: 1, duration: 420, appearances: 2 });
  expect(guest).not.toContain(artistsEn['artists.own']);
  expect(guest).toContain(biographyEn['biography.appearances']);
  const owner = render({ tracks: 1, duration: 420, albums: 1 });
  expect(owner).toContain(artistsEn['artists.own']);
  expect(owner).not.toContain(biographyEn['biography.appearances']);
});

test('时长满一小时写小时，不满写分钟，数值与单位分开', () => {
  expect(durationFigure(420, 'zh-CN')).toEqual({ value: '7', unit: '分钟' });
  expect(durationFigure(3500, 'en-US')).toEqual({ value: '58', unit: 'min' });
  expect(durationFigure(3_600 * 1234.56, 'en-US')).toEqual({ value: '1,234.6', unit: 'hr' });
});
