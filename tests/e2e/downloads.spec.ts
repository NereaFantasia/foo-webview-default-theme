import { expect, test, type Page } from '@playwright/test';
import type { MusicTrack } from '../../src/server/musicObjects.ts';
import { DOWNLOAD_PREFS_STORAGE_KEY } from '../../src/track/download/prefs.ts';
import { DOWNLOADS_STORAGE_KEY } from '../../src/track/download/records.ts';
import { libraryAnswers, SAMPLE_ALBUMS } from '../fixtures/albumLibrary.ts';
import { albumTrackRow } from '../fixtures/libraryRows.ts';
import { musicTrack } from '../fixtures/music.ts';
import { openPlayer } from '../fixtures/playerPage.ts';

test.use({ screenshot: 'off' });

const [ALBUM] = SAMPLE_ALBUMS;
const FILE = 'E:\\Music\\下载\\1.flac';
const DONE = { ...albumTrackRow(ALBUM!.name, ALBUM!.albumArtist, '本地曲名'), absolutePath: FILE };

const record = (track: MusicTrack, status: string, more = {}) => ({
  id: '',
  track,
  status,
  at: 0,
  ...more,
});

/**
 * 一首已下完并在媒体库里，一首失败；`held` 时再加一首排着队的，队列是全部暂停的。
 * `gone` 时下完的那首文件不见了
 */
async function open(page: Page, { held = false, gone = false } = {}) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const items = [
    record(musicTrack('1'), 'done', { path: FILE, bytes: 1000, quality: 'flac' }),
    record(musicTrack('2', { title: '没下成' }), 'failed', { reason: 'membership-required' }),
    ...(held ? [record(musicTrack('3', { title: '排着队' }), 'waiting')] : []),
  ];
  await page.addInitScript(
    (entries) => {
      if (location.protocol === 'about:') return;
      for (const [key, value] of entries) localStorage.setItem(key, value);
    },
    [
      [DOWNLOAD_PREFS_STORAGE_KEY, JSON.stringify({ enabled: true, root: 'E:\\Music\\下载' })],
      [DOWNLOADS_STORAGE_KEY, JSON.stringify({ items, paused: held })],
    ] as const,
  );
  const answers = libraryAnswers(SAMPLE_ALBUMS);
  const player = await openPlayer(page, {
    answers,
    configure: (host) => {
      if (gone)
        host.answer('file.exists', {
          success: true,
          exists: false,
          isFile: false,
          isDirectory: false,
        });
      host.answer('library.search', ({ query }) => {
        const tracks = query === 'online_source PRESENT' ? [DONE] : [];
        return {
          success: true,
          tracks: tracks.map((track, index) => ({ ...track, index })),
          total: tracks.length,
          offset: 0,
          limit: 1,
          hasMore: false,
        };
      });
    },
  });
  await page
    .getByRole('navigation', { name: '侧边栏' })
    .getByRole('button', { name: '下载' })
    .click();
  return { ...player, view: page.locator('[data-page="downloads"]').last() };
}

test('下完的曲目按媒体库里的文件显示：标题去单曲页，专辑去本地专辑页，后退回到「已完成」', async ({
  page,
}) => {
  const { view, errors } = await open(page);
  await view.getByRole('tab', { name: /已完成/ }).click();
  await view.getByText('本地曲名', { exact: true }).click();
  await expect(page.locator('[data-page="song"]').last()).toBeVisible();
  await page.getByRole('button', { name: /^后退/ }).first().click();
  await expect(view.getByRole('tab', { name: /已完成/ })).toHaveAttribute('aria-selected', 'true');
  await view.getByText(ALBUM!.name, { exact: true }).click();
  await expect(page.locator('[data-page="album"]').last()).toBeVisible();
  expect(errors).toEqual([]);
});

test('下完的文件不见了：页内提示写明首数，可以重新下载或移除记录', async ({ page }) => {
  const { view, errors } = await open(page, { gone: true });
  await view.getByRole('tab', { name: /已完成/ }).click();
  const notice = view.getByText('1 首已下载曲目的文件不存在');
  await expect(notice).toBeVisible();
  const row = view.getByRole('option');
  await expect(row.getByText('文件不存在')).toBeVisible();
  await expect(row.getByRole('button', { name: '重新下载' })).toBeVisible();
  const bar = view.getByRole('group').filter({ hasText: '1 首已下载曲目的文件不存在' });
  await expect(bar.getByRole('button', { name: '重新下载' })).toBeVisible();
  await bar.getByRole('button', { name: '移除记录' }).click();
  await expect(notice).toHaveCount(0);
  await expect(row).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('未完成的行不放播放键；队列停着时行上给继续下载', async ({ page }) => {
  const { view, errors } = await open(page, { held: true });
  const row = view.getByRole('option').filter({ hasText: '排着队' });
  await expect(row.getByRole('button', { name: '播放' })).toHaveCount(0);
  await row.getByRole('button', { name: '继续下载' }).click();
  await expect(row.getByRole('button', { name: '继续下载' })).toHaveCount(0);
  await expect(row.getByRole('button', { name: '取消下载' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('右键菜单：下完的是本地曲目菜单，没下完的是在线曲目菜单，都带下载记录的命令', async ({
  page,
}) => {
  const { view, host } = await open(page);
  const failed = view.getByRole('option').filter({ hasText: '没下成' });
  // 在线音乐没连上时播不了，页内要说明
  await failed.dblclick();
  await expect(view.getByText('播放失败', { exact: true })).toBeVisible();
  await failed.click({ button: 'right' });
  for (const name of ['转到单曲', '重试', '移除记录'])
    await expect(page.getByRole('menuitem', { name, exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: '下载', exact: true })).toHaveCount(0);
  await page.getByRole('menuitem', { name: '移除记录', exact: true }).click();
  await expect(failed).toHaveCount(0);

  await view.getByRole('tab', { name: /已完成/ }).click();
  const done = view.getByRole('option').filter({ hasText: '本地曲名' });
  await done.click({ button: 'right' });
  for (const name of ['属性', '发送到', '打开所在文件夹', '移除记录'])
    await expect(page.getByRole('menuitem', { name, exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: '重新下载', exact: true })).toHaveCount(0);
  await page.getByRole('menuitem', { name: '转到网易云', exact: true }).click();
  for (const name of ['单曲', '专辑', '艺人'])
    await expect(page.getByRole('menuitem', { name, exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  // 行中央是链接，双击落在行首的封面上
  await done.dblclick({ position: { x: 24, y: 24 } });
  await expect.poll(() => host.callsTo('playlist.playTrack').length).toBe(1);
  // 名字去本地页面，平台名去平台上的单曲页
  await done.getByText('网易云', { exact: true }).click();
  await expect(page.locator('[data-page="song"]').last()).toBeVisible();
});
