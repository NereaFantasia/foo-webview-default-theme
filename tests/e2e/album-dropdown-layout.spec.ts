import { expect, test, type Page } from '@playwright/test';
import type { LibraryTrack } from 'foo-webview-sdk';
import { albumTracksAnswer, libraryAnswers } from '../fixtures/albumLibrary.ts';
import { stringParam } from '../fixtures/hostAnswers.ts';
import { albumRow, albumTrackRow } from '../fixtures/libraryRows.ts';
import { collectPageErrors, installPageHost, type PageHost } from '../fixtures/pageHost.ts';

// 下拉的版式：面板高随头部加曲目区，矮不过封面、高不过视口减 200，放不下时曲目区自己滚动；封面框与取图的
// 档位不随首数变。几何本身是被测行为。
// 四张专辑按名字平铺，1280 宽时一行五块：Long 四十首、Short 两首、Twenty 二十首、Zillion 三百首。

const LONG = 40;
const HUGE = 300;
const ALBUMS = [
  albumRow('Long', 'Box', { trackCount: LONG }),
  albumRow('Short', 'Single', { trackCount: 2 }),
  albumRow('Twenty', 'Deluxe', { trackCount: 20 }),
  albumRow('Zillion', 'Archive', { trackCount: HUGE }),
];

const tile = (page: Page, name: string) =>
  page.locator('[data-album-tile]').filter({ hasText: name });
const cover = (page: Page) => page.locator('[data-album-dropdown] [data-dropdown-cover]').last();
const list = (page: Page) => page.locator('[data-dropdown-tracks]');

let errors: string[] = [];

async function start(page: Page): Promise<PageHost> {
  errors = collectPageErrors(page);
  const host = await installPageHost(page, { answers: libraryAnswers(ALBUMS) });
  host.answer('library.getAlbumTracks', (params) => {
    const album = stringParam(params, 'album');
    const count = ALBUMS.find((row) => row.name === album)?.trackCount ?? 2;
    const albumArtist = stringParam(params, 'albumArtist');
    const tracks: LibraryTrack[] = Array.from({ length: count }, (_, at) =>
      albumTrackRow(album, albumArtist, `${album} ${at + 1}`, { trackNumber: at + 1 }),
    );
    return { ...albumTracksAnswer(params), tracks, items: tracks, total: tracks.length };
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await expect(tile(page, 'Long')).toBeVisible();
  return host;
}

test.afterEach(() => {
  expect(errors).toEqual([]);
});

async function open(page: Page, name: string, count: number) {
  await tile(page, name).click();
  await expect(list(page).last().locator('[data-dropdown-track]')).toHaveCount(count);
  await page.evaluate(() => {
    for (const animation of document.getAnimations()) animation.finish();
  });
}

function panelHeight(page: Page) {
  return page
    .locator('[data-fold-slot]')
    .evaluate((element) =>
      parseFloat(getComputedStyle(element).getPropertyValue('--panel-height')),
    );
}

/** 下拉所在滚动容器的高：面板高的上限是它减 200 */
function viewportOf(page: Page) {
  return page.locator('[data-fold-slot]').evaluate((element) => {
    let node = element.parentElement;
    while (node && !/auto|scroll/.test(getComputedStyle(node).overflowY)) node = node.parentElement;
    return node?.clientHeight ?? 0;
  });
}

/** 封面框的布局尺寸。展开途中整块带着 0.9999 的缩放，按画面量会差一点 */
function boxOf(page: Page) {
  return cover(page).evaluate((element: HTMLElement) => ({
    width: element.offsetWidth,
    height: element.offsetHeight,
  }));
}

test('两首的面板只比封面高出上下内边距；二十首、四十首长到视口高减 200 为止；封面框与取图的档位不随首数变', async ({
  page,
}) => {
  const host = await start(page);
  const sizes = [];
  for (const [name, count] of [
    ['Short', 2],
    ['Twenty', 20],
    ['Long', LONG],
  ] as const) {
    await open(page, name, count);
    sizes.push({ panel: await panelHeight(page), cover: await boxOf(page) });
  }
  // 面板窄于 1100，封面用小一档的 220
  const cover = { width: 220, height: 220 };
  const cap = (await viewportOf(page)) - 200;
  expect(sizes).toEqual([
    { panel: 220 + 2 * 36, cover },
    { panel: cap, cover },
    { panel: cap, cover },
  ]);
  // 图块按边长上限 256 取；其余几发是下拉取的
  const asked = host
    .callsTo('artwork.getFb2kUrlByPath')
    .filter((params) => params['maxSize'] !== 256)
    .map((params) => params['maxSize']);
  expect(new Set(asked).size).toBe(1);
});

test('四十首：曲目区放不下时自己滚动，头部留在上面；一行 44', async ({ page }) => {
  await start(page);
  await open(page, 'Long', LONG);
  const panel = await panelHeight(page);
  const geometry = await list(page).evaluate((element) => {
    const rows = element.querySelectorAll('[data-dropdown-track]');
    const top = (index: number) => Math.round(rows[index]?.getBoundingClientRect().top ?? 0);
    return { client: element.clientHeight, scroll: element.scrollHeight, step: top(1) - top(0) };
  });
  // 上下内边距各 36，头部连同它下面的间距 96
  expect(geometry.client).toBe(panel - 2 * 36 - 96);
  expect(geometry.scroll).toBeGreaterThan(geometry.client);
  expect(geometry.step).toBe(44);
});

test('四十首：键盘选到露不出来的那首，曲目区滚过去；最后一首停在底边渐隐上面，滚到底也是', async ({
  page,
}) => {
  await start(page);
  await open(page, 'Long', LONG);
  await list(page).focus();
  await page.keyboard.press('End');
  const last = list(page).locator('[data-dropdown-track]').last();
  await expect(last).toHaveAttribute('aria-selected', 'true');
  // 曲目区底边渐隐 56 高：最后一首的下沿要在它上面
  const lastAboveFade = () =>
    list(page).evaluate((element) => {
      const box = element.getBoundingClientRect();
      const options = element.querySelectorAll('[data-dropdown-track]');
      const option = options[options.length - 1]?.getBoundingClientRect();
      return {
        scrolled: element.scrollTop > 0,
        inside: !!option && option.top >= box.top - 1 && option.bottom <= box.bottom - 56 + 1,
      };
    });
  expect(await lastAboveFade()).toEqual({ scrolled: true, inside: true });
  await list(page).evaluate((element) => element.scrollTo({ top: 0 }));
  await list(page).evaluate((element) => element.scrollTo({ top: element.scrollHeight }));
  expect(await lastAboveFade()).toEqual({ scrolled: true, inside: true });
});

test('三百首：只画滚动位置附近的行，键盘选到最后一首时滚过去并画出它', async ({ page }) => {
  await start(page);
  await tile(page, 'Zillion').click();
  const rows = list(page).last().locator('[data-dropdown-track]');
  await expect(rows.first()).toHaveAttribute('aria-setsize', String(HUGE));
  // 可见窗口本身是被测行为：露出的几行连同上下多画的行也远少于全部
  expect(await rows.count()).toBeLessThan(80);
  await list(page).last().focus();
  await page.keyboard.press('End');
  const last = list(page).last().locator(`[aria-posinset="${HUGE}"]`);
  await expect(last).toHaveAttribute('aria-selected', 'true');
  await expect(last).toBeInViewport();
  expect(await rows.count()).toBeLessThan(80);
});
