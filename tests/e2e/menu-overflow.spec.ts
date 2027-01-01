import { expect, test, type Locator, type Page } from '@playwright/test';
import { libraryAnswers, SAMPLE_ALBUMS } from '../fixtures/albumLibrary.ts';
import { guidOf, makePlaylist } from '../fixtures/fakePlaylists.ts';
import { openHome } from '../fixtures/homePage.ts';
import { installPageHost } from '../fixtures/pageHost.ts';
import { openPlaylist } from '../fixtures/playlistPage.ts';
import { openSongs } from '../fixtures/songsPage.ts';

test.use({ screenshot: 'off', reducedMotion: 'reduce' });

const tile = (page: Page, name: string) =>
  page.locator('[data-album-tile]').filter({ hasText: name });

/** 弹出层落在标题栏下沿与窗口底边之间：标题栏是宿主的拖动区，压上去的那一段接不到点击 */
async function bounded(menu: Locator, height: number) {
  await expect(menu).toBeVisible();
  const top = await menu
    .page()
    .locator('[data-titlebar]')
    .evaluate((bar) => bar.getBoundingClientRect().bottom);
  await expect
    .poll(async () => (await menu.boundingBox())?.y ?? -1)
    .toBeGreaterThanOrEqual(top - 1);
  const rect = await menu.boundingBox();
  expect(rect!.y + rect!.height).toBeLessThanOrEqual(height + 1);
}

test('矮窗口里右键曲目，对象菜单限在标题栏下沿与窗口底边之间', async ({ page }) => {
  const songs = await openSongs(page);
  await page.setViewportSize({ width: 1000, height: 400 });
  const row = songs.grid.getByRole('row').last();
  await row.scrollIntoViewIfNeeded();
  await row.click({ button: 'right' });
  await bounded(page.locator('[data-context-menu-owner]').first(), 400);
});

/** 弹出层压到标题栏上，压着的部分退出了拖动区：不退出时按下会拖动窗口 */
async function overTitlebar(menu: Locator) {
  await expect(menu.locator('[data-action="enqueue"]')).toBeEnabled();
  const bar = await menu
    .page()
    .locator('[data-titlebar]')
    .evaluate((node) => node.getBoundingClientRect().bottom);
  await expect.poll(async () => (await menu.boundingBox())?.y ?? bar).toBeLessThan(bar);
  expect(
    await menu.evaluate((node) => getComputedStyle(node).getPropertyValue('-webkit-app-region')),
  ).toBe('no-drag');
}

test('矮窗口里右键首页的卡片，菜单照标题栏主菜单可以盖住标题栏', async ({ page }) => {
  const { view, errors } = await openHome(page);
  await page.setViewportSize({ width: 1000, height: 400 });
  const album = view.locator('[data-home-album] [data-tile-face]').first();
  await album.scrollIntoViewIfNeeded();
  await album.click({ button: 'right' });
  await overTitlebar(page.locator('[data-album-menu]').first());
  expect(errors).toEqual([]);
});

test('矮窗口里右键专辑墙的封面，菜单可以盖住标题栏；右键封面下拉里的曲目行，菜单限在标题栏以下', async ({
  page,
}) => {
  await installPageHost(page, { answers: libraryAnswers(SAMPLE_ALBUMS) });
  await page.setViewportSize({ width: 1000, height: 400 });
  await page.goto('/');
  const menu = page.locator('[data-album-menu]').first();
  await tile(page, 'Moanin').click({ button: 'right' });
  await overTitlebar(menu);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  await tile(page, 'Moanin').click();
  const track = page.locator('[data-dropdown-track]').first();
  await track.scrollIntoViewIfNeeded();
  await track.click({ button: 'right' });
  await bounded(menu, 400);
});

test('矮窗口里多选后「发送到」列出几十个播放列表：菜单限在标题栏下沿与窗口底边之间，只滚列表', async ({
  page,
}) => {
  const playlists = Array.from({ length: 60 }, (_, index) =>
    makePlaylist(index, `List ${index + 1}`),
  );
  const songs = await openSongs(page, {
    configure(host) {
      host.answer('playlist.getAll', { success: true, playlists, count: playlists.length });
    },
  });
  await page.setViewportSize({ width: 1000, height: 480 });
  await songs.grid.getByRole('row').nth(1).click();
  await page.keyboard.press('Control+A');
  await songs.view.locator('[data-selection-action="send-to"]').click();
  await expect(page.getByRole('menuitem', { name: 'List 1', exact: true })).toBeVisible();
  const menu = page.locator('[data-menu-viewport]:visible').last().locator('xpath=..');
  await bounded(menu, 480);
  expect(songs.errors).toEqual([]);
});

test('列表超过 20 张：「发送到」只列前 20 张，「更多播放列表…」开对话框，查找后选一张即发送并关掉', async ({
  page,
}) => {
  const playlists = Array.from({ length: 60 }, (_, index) =>
    makePlaylist(index, `List ${index + 1}`),
  );
  const songs = await openSongs(page, {
    configure(host) {
      host.answer('playlist.getAll', { success: true, playlists, count: playlists.length });
    },
  });
  await songs.grid.getByRole('row').nth(1).click();
  await page.keyboard.press('Control+A');
  const sendTo = songs.view.locator('[data-selection-action="send-to"]');
  await sendTo.click();
  await expect(page.getByRole('menuitem', { name: 'List 20', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'List 21', exact: true })).toHaveCount(0);
  await page.getByRole('menuitem', { name: '更多播放列表…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '发送到播放列表' });
  const find = dialog.getByRole('searchbox', { name: '查找播放列表' });
  await expect(find).toBeFocused();
  await find.fill('List 55');
  await expect(dialog.getByRole('listitem')).toHaveCount(1);
  await dialog.getByRole('button', { name: 'List 55', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect
    .poll(() => songs.host.callsTo('library.addToPlaylist').at(-1))
    .toMatchObject({ playlistGuid: guidOf(54) });
  await expect(sendTo).toBeFocused();
  expect(songs.errors).toEqual([]);
});

test('低窗口下排序菜单滚动，键盘到末项只滚动菜单', async ({ page }) => {
  await installPageHost(page, { answers: libraryAnswers(SAMPLE_ALBUMS) });
  await page.setViewportSize({ width: 900, height: 320 });
  await page.goto('/');
  await page.locator('[data-album-tool="sort"]').click();
  const menu = page.locator('[data-scroll-menu]:visible').last();
  await bounded(menu, 320);
  const list = menu.locator('[data-scroll-menu-list]');
  expect(await list.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
  await page.keyboard.press('End');
  await expect(page.getByRole('menuitemradio', { name: '降序', exact: true })).toBeFocused();
  await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await page.keyboard.press('PageUp');
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-album-tool="sort"]')).toBeFocused();
});

test('列头菜单复用同一滚动区，窗口变矮后仍在视口内', async ({ page }) => {
  const env = await openPlaylist(page, 'Mix');
  await page.setViewportSize({ width: 900, height: 360 });
  await env.grid
    .getByRole('columnheader', { name: '标题', exact: true })
    .click({ button: 'right' });
  const menu = page.locator('[data-scroll-menu]:visible').last();
  await bounded(menu, 360);
  await page.setViewportSize({ width: 900, height: 300 });
  await expect
    .poll(async () => {
      const rect = await menu.boundingBox();
      return rect ? rect.y + rect.height : 1000;
    })
    .toBeLessThanOrEqual(301);
  expect(
    await menu
      .locator('[data-scroll-menu-list]')
      .evaluate((element) => element.scrollHeight > element.clientHeight),
  ).toBe(true);
});

test('条件字段下拉使用同一视口高度限制，可滚到末尾字段', async ({ page }) => {
  const songs = await openSongs(page);
  await page.setViewportSize({ width: 900, height: 360 });
  await songs.view.locator('[data-filter-toggle]').click();
  await page.locator('[data-filter-pane] [data-condition-add]').click();
  await page.getByRole('combobox', { name: '字段', exact: true }).click();
  const list = page.getByRole('listbox', { name: '字段', exact: true });
  await bounded(list, 360);
  expect(await list.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
  await list.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect(page.getByRole('option', { name: '最近播放', exact: true })).toBeInViewport();
});
