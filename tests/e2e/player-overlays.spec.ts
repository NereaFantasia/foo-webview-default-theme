import { expect, test, type Locator } from '@playwright/test';
import { libraryAnswers } from '../fixtures/albumLibrary.ts';
import { albumRow, albumTrackRow, trackRow } from '../fixtures/libraryRows.ts';
import { collectPageErrors, installPageHost } from '../fixtures/pageHost.ts';
import { makeRow } from '../fixtures/fakePlaylists.ts';
import { openPlaylist } from '../fixtures/playlistPage.ts';
import { choosePlayerBar, PLAYING_TRACK } from '../fixtures/playerPage.ts';
import { openSongs } from '../fixtures/songsPage.ts';
import { openHome } from '../fixtures/homePage.ts';
import { wholeLibrary } from '../fixtures/wholeLibrary.ts';

test.use({ screenshot: 'off' });

async function box(target: Locator) {
  const value = await target.boundingBox();
  if (!value) throw new Error('布局元素不存在');
  return { ...value, bottom: value.y + value.height };
}

test('首页聚焦胶囊遮挡区内的按钮时自动滚到可操作位置', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1280, height: 720 });
  await choosePlayerBar(page, 'capsule');
  const home = await openHome(page, {
    configure(host) {
      host.answer('playback.getCurrentTrack', { success: true, found: true, track: PLAYING_TRACK });
      host.answer('playback.getState', {
        success: true,
        state: 'playing',
        canSeek: true,
        canPause: true,
      });
    },
  });
  const capsule = page.locator('[data-player-capsule]');
  await expect(capsule).toBeVisible();
  // 概览卡在页尾，一开始就在视口下面，能滚到胶囊后面
  const target = home.view.locator('[data-home-section="overview"] [data-home-item]').nth(1);
  await target.evaluate((element) => {
    const scroll = element.closest<HTMLElement>('[data-page="home"]');
    if (!scroll) throw new Error('首页滚动容器不存在');
    scroll.scrollTop +=
      element.getBoundingClientRect().bottom - scroll.getBoundingClientRect().bottom + 40;
  });
  const obstacle = await box(capsule);
  expect((await box(target)).bottom).toBeGreaterThan(obstacle.y);
  await target.focus();
  await expect(target).toBeFocused();
  // 滚动位置落在整像素上，上面几行的高度带小数，元素底边可能比胶囊顶边多出不到一像素
  await expect.poll(async () => (await box(target)).bottom).toBeLessThan(obstacle.y + 1);
  expect(home.errors).toEqual([]);
});

test('封面墙在胶囊出现后更新键盘定位的底部遮挡范围', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1280, height: 720 });
  await choosePlayerBar(page, 'capsule');
  const albums = Array.from({ length: 90 }, (_, index) =>
    albumRow(`Album ${String(index).padStart(3, '0')}`, 'Artist'),
  );
  const errors = collectPageErrors(page);
  const host = await installPageHost(page, { answers: libraryAnswers(albums) });
  await page.goto('/');
  const wall = page.locator('[data-album-wall]');
  await expect(wall.locator('[data-album-tile]').first()).toBeVisible();
  await wall.press('Home');
  host.answer('playback.getCurrentTrack', { success: true, found: true, track: PLAYING_TRACK });
  await host.waitForListener('playback:trackChanged');
  await host.emit('playback:trackChanged', PLAYING_TRACK);
  const capsule = page.locator('[data-player-capsule]');
  await expect(capsule).toBeVisible();
  await expect(wall).toHaveCSS('padding-bottom', '104px');
  await wall.press('End');
  const last = wall.locator('[data-album-tile]').filter({ hasText: 'Album 089' });
  await expect(last).toBeVisible();
  await expect
    .poll(async () => (await box(last)).bottom)
    .toBeLessThanOrEqual((await box(capsule)).y);
  expect(errors).toEqual([]);
});

for (const scenario of [
  { width: 1280, scheme: 'dark' },
  { width: 390, scheme: 'light' },
] as const) {
  test(`AM 专辑详情页首让位、滚动穿过导航、采样背景固定：${scenario.width}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scenario.scheme, reducedMotion: 'reduce' });
    await page.setViewportSize({ width: scenario.width, height: 720 });
    await choosePlayerBar(page, 'titlebar');
    const errors = collectPageErrors(page);
    const album = albumRow('Overlay Album', 'Artist');
    const tracks = Array.from({ length: 100 }, (_, index) =>
      albumTrackRow(album.name, album.albumArtist, `Song ${index}`, { trackNumber: index + 1 }),
    );
    const host = await installPageHost(page, { answers: libraryAnswers([album]) });
    host.answer('library.getAlbumTracks', {
      success: true,
      album: album.name,
      albumArtist: album.albumArtist,
      tracks,
      items: tracks,
      total: tracks.length,
    });
    await page.goto('/');
    await page
      .locator('[data-album-tile]')
      .filter({ hasText: album.name })
      .click({ button: 'right' });
    await page.locator('[data-album-menu] [data-action="open-detail"]').click();
    const view = page.locator('[data-page="album"]');
    await expect(view.getByRole('heading', { level: 1 })).toHaveText(album.name);
    // 进场位移播完再量，免得先后两次取框正好跨过它的收尾
    await view.evaluate((element) =>
      Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)),
    );
    const scroller = view.locator('[data-detail-scroller]');
    const intro = view.locator('[data-detail-intro]');
    const glow = view.locator(':scope > [data-cover-glow]');
    const navigation = page.locator('[data-nav-row]');
    const navBox = await box(navigation);
    const initialIntro = await box(intro);
    const initialGlow = await box(glow);
    expect((await box(scroller)).y).toBeCloseTo((await box(view)).y, 0);
    expect(initialGlow.y).toBeCloseTo(navBox.y, 0);
    expect(initialIntro.y).toBeGreaterThan(navBox.bottom);

    await scroller.evaluate((element) => {
      element.scrollTop = 160;
    });
    await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBe(160);
    expect((await box(intro)).y).toBeCloseTo(initialIntro.y - 160, 0);
    expect((await box(intro)).y).toBeLessThan(navBox.bottom);
    expect(await box(navigation)).toEqual(navBox);
    // 光从封面背后透出来，随页头滚走
    expect((await box(glow)).y).toBeCloseTo(initialGlow.y - 160, 0);
    const middleIsPage = await navigation.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.bottom - 12);
      return hit !== null && !element.contains(hit);
    });
    expect(middleIsPage).toBe(true);
    await scroller.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await scroller.evaluate((element) => {
      element.scrollTop = 0;
    });
    await expect.poll(async () => (await box(intro)).y).toBeCloseTo(initialIntro.y, 0);
    expect(errors).toEqual([]);
  });
}

for (const width of [1280, 900]) {
  test(`歌曲固定工具栏不随曲目滚动升降：${width}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height: 720 });
    await choosePlayerBar(page, 'titlebar');
    const tracks = Array.from({ length: 160 }, (_, index) =>
      trackRow('Album', `Track ${index}`, { index }),
    );
    const songs = await openSongs(page, {
      configure(host) {
        host.answer('library.search', wholeLibrary(tracks));
        host.answer('library.query', {
          success: true,
          tracks: tracks.map(({ handle, index }) => ({ handle, index })),
          total: tracks.length,
        });
      },
    });
    const scroller = songs.grid.locator('> div[tabindex="-1"]');
    const original = await box(songs.box);
    const navigation = page.locator('[data-nav-row]');
    const navBox = await box(navigation);
    expect(original.y).toBeGreaterThanOrEqual(navBox.bottom);
    await scroller.evaluate((element) => {
      element.scrollTop = 400;
    });
    await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBe(400);
    expect(await box(songs.box)).toEqual(original);
    expect(await box(navigation)).toEqual(navBox);
    await songs.box.focus();
    await expect(songs.box).toBeFocused();
    expect(await box(songs.box)).toEqual(original);
    expect(songs.errors).toEqual([]);
  });
}

for (const width of [1280, 900]) {
  test(`胶囊下方绘制播放列表，末行能滚出遮挡：${width}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1280, height: 720 });
    await choosePlayerBar(page, 'capsule');
    const tracks = Array.from({ length: 120 }, (_, index) => makeRow('Mix', index));
    const playlist = await openPlaylist(page, 'Mix', tracks);
    await page.setViewportSize({ width, height: 720 });
    playlist.host.answer('playback.getCurrentTrack', {
      success: true,
      found: true,
      track: PLAYING_TRACK,
    });
    await playlist.host.waitForListener('playback:trackChanged');
    await playlist.host.emit('playback:trackChanged', PLAYING_TRACK);
    const capsule = page.locator('[data-player-capsule]');
    await expect(capsule).toBeVisible();
    const scroller = playlist.grid.locator('> div[tabindex="-1"]');
    const viewport = scroller.locator('[role="rowgroup"] > [role="none"]');
    // 滚动区连同它下面的横向滚动条一直延伸到页面底边，尾部空间在滚动区自己的 padding-bottom 里：
    // 胶囊高（矩形 72、药丸 64）加离底 16，再加表格的 16
    const horizontal = playlist.grid.locator('[data-table-horizontal]');
    expect((await box(playlist.view)).bottom - (await box(horizontal)).bottom).toBeLessThanOrEqual(
      1,
    );
    expect(await scroller.evaluate((element) => getComputedStyle(element).paddingBottom)).toBe(
      width === 1280 ? '104px' : '96px',
    );
    const capsuleBox = await box(capsule);
    expect((await box(viewport)).bottom).toBeGreaterThanOrEqual(capsuleBox.bottom);
    expect(
      await playlist.grid.locator('[role="row"][aria-selected]').evaluateAll(
        (rows, y) =>
          rows.some((element) => {
            const rect = element.getBoundingClientRect();
            return rect.top <= y && rect.bottom > y;
          }),
        capsuleBox.y + capsuleBox.height / 2,
      ),
    ).toBe(true);
    await playlist.grid.press('End');
    const last = playlist.row('Mix 120');
    await expect(last).toHaveAttribute('data-row-focus', 'true');
    await expect.poll(async () => (await box(last)).bottom).toBeLessThanOrEqual(capsuleBox.y);
    expect(playlist.errors).toEqual([]);
  });
}
