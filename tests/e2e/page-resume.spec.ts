import { expect, test } from '@playwright/test';
import { LAST_PAGE_KEY } from '../../src/app/pageResume.ts';
import { START_PLACE_STORAGE_KEY } from '../../src/nav/startPlace.ts';
import { libraryLists } from '../fixtures/hostAnswers.ts';
import { trackRow } from '../fixtures/libraryRows.ts';
import { coldStart } from '../fixtures/pageHost.ts';
import { openSongs } from '../fixtures/songsPage.ts';
import { wholeLibrary } from '../fixtures/wholeLibrary.ts';

// 刷新（重新载入页面）回到刷新前的页面：地点、前进后退与页面快照都照旧；冷启动落在启动落点，
// 选了「上次的页面」时落在上次停留的页面

test('刷新回到歌曲页：筛选与焦点行照旧，后退仍回到进歌曲页之前的专辑', async ({ page }) => {
  const songs = await openSongs(page);
  await songs.box.fill('massive');
  await expect(songs.subtitle).toContainText('2 首');
  await songs.row('Teardrop').click();
  await expect(songs.row('Teardrop')).toHaveAttribute('data-row-focus', 'true');

  await page.reload();
  await expect(songs.view.getByRole('heading', { level: 1, name: '歌曲' })).toBeVisible();
  await expect(songs.box).toHaveValue('massive');
  await expect(songs.subtitle).toContainText('2 首');
  await expect(songs.row('Teardrop')).toHaveAttribute('data-row-focus', 'true');

  await page.getByRole('button', { name: /^后退/ }).click();
  await expect(page.locator('[data-page="albums"]')).toBeVisible();
  expect(songs.errors).toEqual([]);
});

test('刷新后歌曲表滚回原处', async ({ page }) => {
  const tracks = Array.from({ length: 200 }, (_, index) =>
    trackRow('Album', `Track ${String(index + 1).padStart(4, '0')}`, { index }),
  );
  const songs = await openSongs(page, {
    configure(host) {
      host.answer('library.search', wholeLibrary(tracks));
      host.answer('library.query', {
        success: true,
        tracks: tracks.map(({ handle, index }) => ({ handle, index })),
        total: tracks.length,
      });
      host.answerAll({ library: libraryLists(() => tracks).answers });
    },
  });
  const scroller = songs.grid.locator('> div[tabindex="-1"]');
  await scroller.evaluate((element) => {
    element.scrollTop = 1500;
  });
  await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBe(1500);

  await page.reload();
  await expect(songs.grid.locator('[role="gridcell"][data-column-id="title"]').first()).toHaveText(
    /\S/,
  );
  await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBe(1500);
  expect(songs.errors).toEqual([]);
});

test('启动时打开「上次的页面」：重新打开窗口回到歌曲页，筛选照旧，不带后退记录', async ({
  page,
}) => {
  await page.addInitScript((key) => {
    if (location.protocol !== 'about:') localStorage.setItem(key, 'last');
  }, START_PLACE_STORAGE_KEY);
  const songs = await openSongs(page);
  await songs.box.fill('massive');
  await expect(songs.subtitle).toContainText('2 首');
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), LAST_PAGE_KEY))
    .toContain('massive');

  await coldStart(page);
  await expect(songs.view.getByRole('heading', { level: 1, name: '歌曲' })).toBeVisible();
  await expect(songs.box).toHaveValue('massive');
  await expect(songs.subtitle).toContainText('2 首');
  await expect(page.getByRole('button', { name: /^后退/ })).toBeDisabled();
  expect(songs.errors).toEqual([]);
});
