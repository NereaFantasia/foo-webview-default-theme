import { expect, test, type Page } from '@playwright/test';
import { onlineLog, openOnlineHarness } from '../fixtures/onlinePage.ts';
import { collectPageErrors } from '../fixtures/pageHost.ts';

// 本地收藏的收藏键：在在线结果试验页里跑，音乐客户端替身把收藏存在页面里，操作记进日志

test.use({ screenshot: 'off' });

const rows = (page: Page) => page.locator('[data-online-results] [data-online-track]');
const favoriteLog = async (page: Page, kind: 'favorite-add' | 'favorite-remove') =>
  (await onlineLog(page)).filter(
    (entry): entry is object =>
      typeof entry === 'object' && entry !== null && Reflect.get(entry, 'kind') === kind,
  );

test('在线曲目表：点心形收藏、再点取消；右键菜单按状态写收藏或取消收藏', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = collectPageErrors(page);
  await openOnlineHarness(page, { category: 'tracks' });
  const row = rows(page).first();
  const heart = row.locator('[data-online-favorite]');
  await row.hover();
  await expect(heart).not.toHaveAttribute('data-favorite', /.*/);

  await heart.click();
  await expect(heart).toHaveAttribute('data-favorite', 'true');
  await expect
    .poll(async () => (await favoriteLog(page, 'favorite-add')).at(-1))
    .toMatchObject({ detail: { kind: 'track', ids: ['1000'] } });

  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name: '取消收藏', exact: true }).click();
  await expect(heart).not.toHaveAttribute('data-favorite', /.*/);
  await expect
    .poll(async () => (await favoriteLog(page, 'favorite-remove')).at(-1))
    .toMatchObject({ detail: { kind: 'track', ids: ['1000'] } });

  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name: '收藏', exact: true }).click();
  await expect(heart).toHaveAttribute('data-favorite', 'true');
  expect(errors).toEqual([]);
});

test('多选两首右键：写「收藏所选」，只收还没收的；都收了写「取消收藏所选」', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openOnlineHarness(page, { category: 'tracks' });
  await rows(page).first().locator('[data-online-favorite]').click({ force: true });
  await expect(rows(page).first().locator('[data-online-favorite]')).toHaveAttribute(
    'data-favorite',
    'true',
  );
  await rows(page).first().click();
  await rows(page)
    .nth(1)
    .click({ modifiers: ['Control'] });
  await rows(page).nth(1).click({ button: 'right' });
  await page.getByRole('menuitem', { name: '收藏所选', exact: true }).click();
  await expect(rows(page).nth(1).locator('[data-online-favorite]')).toHaveAttribute(
    'data-favorite',
    'true',
  );
  await rows(page).first().click();
  await rows(page)
    .nth(1)
    .click({ modifiers: ['Control'] });
  await rows(page).nth(1).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: '取消收藏所选', exact: true })).toBeVisible();
});

test('专辑页头的心形收藏专辑，署名行每位艺人名字后有加号，点了变勾', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openOnlineHarness(page, { list: 'album:5000' });
  const header = page.locator('[data-page="onlineList"]');
  const heart = header.locator('[data-detail-favorite]');
  await expect(heart).toBeVisible();
  await expect(heart).not.toHaveAttribute('data-favorite', /.*/);
  await heart.click();
  await expect(heart).toHaveAttribute('data-favorite', 'true');
  await expect
    .poll(async () => (await favoriteLog(page, 'favorite-add')).at(-1))
    .toMatchObject({ detail: { kind: 'album', ids: ['5000'] } });

  const follow = header.locator('[data-detail-follow]').first();
  await expect(follow).not.toHaveAttribute('data-followed', /.*/);
  await follow.click();
  await expect(follow).toHaveAttribute('data-followed', 'true');
  await expect
    .poll(async () => (await favoriteLog(page, 'favorite-add')).at(-1))
    .toMatchObject({ detail: { kind: 'artist' } });
});

test('艺人页头的关注键带字：点一下变「已关注」，再点取消', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openOnlineHarness(page, { list: 'artist:3000' });
  const follow = page.locator('[data-artist-follow]');
  await expect(follow).toHaveText('关注');
  await follow.click();
  await expect(follow).toHaveText('已关注');
  await expect
    .poll(async () => (await favoriteLog(page, 'favorite-add')).at(-1))
    .toMatchObject({ detail: { kind: 'artist', ids: ['3000'] } });
  await follow.click();
  await expect(follow).toHaveText('关注');
  await expect
    .poll(async () => (await favoriteLog(page, 'favorite-remove')).at(-1))
    .toMatchObject({ detail: { kind: 'artist', ids: ['3000'] } });
});

test('收藏页的专辑可以调封面大小，写的是专辑页的同一个偏好；歌曲与艺人两类没有这个键', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1280, height: 800 });
  const errors = collectPageErrors(page);
  const albums = Array.from({ length: 12 }, (_, index) => `album:${2000 + index}`).join(',');
  const host = await openOnlineHarness(page, { view: 'favorites', favorites: albums });
  const view = page.locator('[data-view-panel]');
  await expect(page.getByRole('tab', { name: '歌曲' })).toBeVisible();
  await expect(view).toHaveCount(0);

  await page.getByRole('tab', { name: '专辑' }).click();
  const tiles = page.getByRole('list', { name: '专辑' }).locator('[data-online-tile]');
  await expect(tiles).toHaveCount(12);
  const width = () => tiles.first().evaluate((tile) => tile.getBoundingClientRect().width);
  const before = await width();

  await view.click();
  await page.getByRole('slider', { name: '封面大小' }).press('End');
  await expect.poll(width).toBeGreaterThan(before);
  await expect.poll(() => host.config.get('defaultTheme.browser.tileSize')).toBe(256);

  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: '艺人' }).click();
  await expect(view).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('收藏到对话框：勾选歌单、新建一张，按「完成」才写进账号；查找时已勾的保留', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = collectPageErrors(page);
  const written = async () =>
    (await onlineLog(page)).flatMap((entry) =>
      typeof entry === 'object' && entry && Reflect.get(entry, 'kind') === 'account-playlist'
        ? [Reflect.get(entry, 'detail')]
        : [],
    );
  await openOnlineHarness(page, { category: 'tracks', account: 'signed-in', playlists: '' });
  await rows(page).nth(1).click({ button: 'right' });
  await page.getByRole('menuitem', { name: '收藏到…', exact: true }).click();
  const dialog = page.locator('[data-favorite-to]');
  const place = (name: string) => dialog.locator(`[data-favorite-place="${name}"]`);
  const done = dialog.getByRole('button', { name: '完成', exact: true });
  await expect(done).toBeDisabled();
  await place('工作专注').click();
  await expect(place('工作专注')).toHaveAttribute('aria-checked', 'true');

  await dialog.getByRole('searchbox').fill('日');
  await expect(place('工作专注')).toHaveCount(0);
  await place('日语').click();
  await expect(dialog.getByRole('status')).toHaveText('已选 2 个歌单');
  await dialog.getByRole('searchbox').fill('');

  await dialog.locator('[data-favorite-new]').click();
  await dialog.getByRole('textbox', { name: '歌单名称' }).fill('夜航');
  await page.keyboard.press('Enter');
  await expect(place('夜航')).toHaveAttribute('aria-checked', 'true');
  expect(await written()).toEqual([]);
  await done.click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(written).toEqual([
    { op: 'create', name: '夜航' },
    { op: 'add', id: '4102', tracks: ['1001'] },
    { op: 'add', id: '4000', tracks: ['1001'] },
    { op: 'add', id: '4001', tracks: ['1001'] },
  ]);
  expect(errors).toEqual([]);
});

test('自建歌单里右键一首：从歌单中移除后，这一行随即去掉；别人的歌单没有这一项', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const track = page.locator('[data-page="onlineList"] [data-detail-track-title]');
  const remove = page.getByRole('menuitem', { name: '从歌单中移除', exact: true });
  await openOnlineHarness(page, { list: 'playlist:4000', account: 'signed-in', playlists: '' });
  const title = await track.first().innerText();
  await track.first().click({ button: 'right' });
  await remove.click();
  await expect(track.first()).not.toHaveText(title);

  // 替身已经装在这个页面上，换地址即可
  await page.goto('/?list=playlist:4005&account=signed-in&playlists=');
  await track.first().click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: '收藏到…', exact: true })).toBeVisible();
  await expect(remove).toHaveCount(0);
});
