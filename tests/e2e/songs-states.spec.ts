import { expect, test } from '@playwright/test';
import { hostFailure } from '../fixtures/hostAnswers.ts';
import { openSongs } from '../fixtures/songsPage.ts';
import { wholeLibrary } from '../fixtures/wholeLibrary.ts';

test('空媒体库读完显示空态与 0 首，不停留在骨架或读取中', async ({ page }) => {
  const songs = await openSongs(page, {
    waitForRows: false,
    configure(host) {
      host.answer('library.search', wholeLibrary([]));
      host.answer('library.query', { success: true, tracks: [], total: 0 });
    },
  });
  await expect(songs.view.locator('[data-songs-empty="empty"]')).toBeVisible();
  await expect(songs.subtitle).toHaveText('0 首');
  await expect(songs.grid).not.toHaveAttribute('aria-busy', 'true');
  await expect(songs.view.locator('[data-songs-play]')).toBeDisabled();
  expect(songs.errors).toEqual([]);
});

test('首次查询失败结束加载，重试恢复行与统计', async ({ page }) => {
  const songs = await openSongs(page, {
    waitForRows: false,
    configure: (host) => host.answer('library.query', hostFailure('OPERATION_FAILED')),
  });
  const notice = songs.view.locator('[data-songs-notice="rows"]');
  await expect(notice).toBeVisible();
  await expect(songs.subtitle).toHaveText('读取歌曲失败');
  await expect(songs.grid).not.toHaveAttribute('aria-busy', 'true');
  songs.host.answer('library.query', { success: true, tracks: [], total: 0 });
  await notice.getByRole('button', { name: '重试' }).click();
  await expect(notice).toHaveCount(0);
  await expect(songs.subtitle).toHaveText('0 首');
  expect(songs.errors).toEqual([]);
});

test('无匹配可以清空筛选回到整库，期间不允许起播', async ({ page }) => {
  const songs = await openSongs(page);
  await songs.box.fill('nothing-matches-this');
  const empty = songs.view.locator('[data-songs-empty="noMatch"]');
  await expect(empty).toContainText('nothing-matches-this');
  await expect(songs.view.locator('[data-songs-play]')).toBeDisabled();
  await empty.getByRole('button', { name: '清除全部筛选' }).click();
  await expect(songs.box).toHaveValue('');
  await expect(songs.subtitle).toHaveText(/^8 首/);
  expect(songs.errors).toEqual([]);
});

test('表格打字定位标题，回车从焦点行起播；多选不提供移除与撤销', async ({ page }) => {
  const songs = await openSongs(page);
  await songs.grid.focus();
  await page.keyboard.type('tear');
  await expect(songs.row('Teardrop')).toHaveAttribute('data-row-focus', 'true');
  await page.keyboard.press('Enter');
  await expect.poll(() => songs.host.callsTo('playlist.playTrack')).toHaveLength(1);
  expect(songs.host.callsTo('playlist.playTrack')[0]).toMatchObject({ index: 3 });
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await page.keyboard.press('Control+z');
  expect(songs.host.callsTo('playlist.removeTracks')).toEqual([]);
  expect(songs.host.callsTo('playlist.undo')).toEqual([]);
  expect(songs.errors).toEqual([]);
});

test('去详情页再后退，过滤词、条件与焦点恢复，前进仍到同一专辑', async ({ page }) => {
  const songs = await openSongs(page);
  await songs.box.fill('massive');
  await expect(songs.subtitle).toHaveText(/^2 首/);
  await songs.view.locator('[data-filter-toggle]').click();
  await songs.view
    .locator('[data-facet-column="genre"]')
    .getByRole('option', { name: /^Trip-Hop/ })
    .click();
  await songs.view.locator('[data-filter-toggle]').click();
  await songs.row('Teardrop').click();
  await songs.row('Teardrop').getByRole('button', { name: 'Mezzanine' }).click();
  await expect(page.locator('[data-page="album"]')).toBeVisible();
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(songs.box).toHaveValue('massive');
  await expect(songs.view.locator('[data-query-condition="genre:Trip-Hop"]')).toBeVisible();
  await expect(songs.row('Teardrop')).toHaveAttribute('data-row-focus', 'true');
  await expect(songs.subtitle).toHaveText(/^2 首/);
  await page.keyboard.press('Alt+ArrowRight');
  await expect(page.locator('[data-page="album"]')).toBeVisible();
  expect(songs.errors).toEqual([]);
});

test('后退、前进回来恢复多选：键盘后退描出焦点环，点后退键只有选中底色；从侧边栏进入与刷新都不带选中', async ({
  page,
}) => {
  const songs = await openSongs(page);
  const selected = songs.grid.locator('[role="row"][aria-selected="true"]');
  const sidebar = page.getByRole('navigation', { name: '侧边栏' });
  const leave = async () => {
    await sidebar.getByRole('button', { name: '专辑', exact: true }).click();
    // 连离场中的那一层也等它移走，回来时歌曲页是重新挂上的
    await expect(page.locator('[data-page="songs"]')).toHaveCount(0);
  };
  await songs.row('Angel').click();
  await songs.row('Teardrop').click({ modifiers: ['Control'] });
  await expect(selected).toHaveCount(2);

  await leave();
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(songs.row('Angel')).toHaveAttribute('aria-selected', 'true');
  await expect(songs.row('Teardrop')).toHaveAttribute('aria-selected', 'true');
  await expect(selected).toHaveCount(2);
  await expect(songs.row('Teardrop')).toHaveAttribute('data-row-focus', 'true');
  await expect(songs.grid).toBeFocused();
  await expect(songs.grid).toHaveAttribute('data-fui-focus-visible');

  await leave();
  await page.getByRole('button', { name: /^后退/ }).click();
  await expect(selected).toHaveCount(2);
  await expect(songs.grid).not.toHaveAttribute('data-fui-focus-visible');

  // 去别处再从侧边栏进入：停在歌曲页时点「歌曲」不新增记录
  await leave();
  await sidebar.getByRole('button', { name: '歌曲', exact: true }).click();
  await expect(songs.row('Angel')).toBeVisible();
  await expect(selected).toHaveCount(0);

  await songs.row('Angel').click();
  await songs.row('Teardrop').click({ modifiers: ['Control'] });
  await expect(selected).toHaveCount(2);
  await page.reload();
  await expect(songs.row('Teardrop')).toHaveAttribute('data-row-focus', 'true');
  await expect(selected).toHaveCount(0);
  expect(songs.errors).toEqual([]);
});

test('曲目菜单命令失败在歌曲页可见并能关闭：入队走菜单命令的横幅，单选「播放」与双击同一条、走起播的横幅', async ({
  page,
}) => {
  const songs = await openSongs(page);
  songs.host.answer('queue.insertNext', hostFailure('OPERATION_FAILED'));
  await songs.row('Angel').click({ button: 'right' });
  await page.locator('[data-track-menu] [data-action="play-next"]').click();
  const notice = songs.view.locator('[data-songs-notice="menu"]');
  await expect(notice).toBeVisible();
  await notice.getByRole('button').click();
  await expect(notice).toHaveCount(0);

  songs.host.answer('playlist.clear', hostFailure('OPERATION_FAILED'));
  await songs.row('Angel').click({ button: 'right' });
  await page.locator('[data-track-menu] [data-action="play"]').click();
  const playNotice = songs.view.locator('[data-songs-notice="command"]');
  await expect(playNotice).toBeVisible();
  await playNotice.getByRole('button').click();
  await expect(playNotice).toHaveCount(0);
  expect(songs.errors).toEqual([]);
});

test('右键单选「播放」与回车、双击同一条：沿整个结果从这一行往下播；多选「播放所选」只播选中的', async ({
  page,
}) => {
  const songs = await openSongs(page);
  await songs.row('Teardrop').click({ button: 'right' });
  await page.locator('[data-track-menu] [data-action="play"]').click();
  await expect.poll(() => songs.host.callsTo('playlist.playTrack')).toHaveLength(1);
  expect(songs.host.callsTo('playlist.playTrack')[0]).toMatchObject({ index: 3 });
  // 整个结果留在宿主建的列表里整份加入，不传路径
  expect(songs.host.callsTo('library.addListToPlaylist')).toHaveLength(1);
  expect(songs.host.callsTo('library.addListToPlaylist')[0]?.['indices']).toBeUndefined();
  expect(songs.host.callsTo('library.addToPlaylist')).toEqual([]);

  await songs.row('Angel').click();
  await songs.row('Teardrop').click({ modifiers: ['Control'] });
  await songs.row('Teardrop').click({ button: 'right' });
  const play = page.locator('[data-track-menu] [data-action="play"]');
  await expect(play).toContainText('播放所选');
  await play.click();
  await expect.poll(() => songs.host.callsTo('playlist.playTrack')).toHaveLength(2);
  expect(songs.host.callsTo('playlist.playTrack')[1]).toMatchObject({ index: 0 });
  expect(songs.host.callsTo('library.addToPlaylist').at(-1)?.['paths']).toHaveLength(2);
  expect(songs.errors).toEqual([]);
});

test('查询有误时保留上次结果，页头播放与整批操作等待有效查询', async ({ page }) => {
  const songs = await openSongs(page);
  await songs.view.locator('[data-query-scope]').click();
  await page.locator('[data-query-mode="advanced"]').click();
  await songs.box.fill('%bitrate GREATER 900 AND');
  await expect(songs.view.locator('[data-songs-invalid]')).toBeVisible();
  await expect(songs.view.locator('[data-songs-play]')).toBeDisabled();
  await expect(songs.view.locator('[data-songs-shuffle]')).toBeDisabled();
  await songs.view.locator('[data-songs-more]').click();
  // 发送到新列表要有结果；创建自动播放列表的对话框自己数命中数，查询有误时也能进去改
  await expect(page.locator('[data-action="autoplaylist"]')).not.toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await expect(page.locator('[data-action="send-to-new"]')).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await page.locator('[data-action="autoplaylist"]').click();
  await expect(page.locator('[data-autoplaylist-dialog]')).toBeVisible();
  await expect(page.locator('[data-autoplaylist-create]')).toBeDisabled();
  await page.keyboard.press('Escape');
  expect(await songs.titles()).toHaveLength(8);
  expect(songs.host.callsTo('playlist.convertToAutoplaylist')).toEqual([]);
  expect(songs.host.callsTo('playlist.createAutoplaylist')).toEqual([]);
  expect(songs.errors).toEqual([]);
});

for (const colorScheme of ['dark', 'light'] as const) {
  test(`${colorScheme} 档的 1280、900、390 窗口：表格保留列，条件溢出可从菜单去掉`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1280, height: 800 });
    const songs = await openSongs(page);
    for (const width of [1280, 900, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(songs.grid.getByRole('columnheader', { name: '年份', exact: true })).toHaveCount(
        1,
      );
      await expect(songs.grid.getByRole('columnheader', { name: '艺人', exact: true })).toHaveCount(
        1,
      );
      // 播放在标题行右端，与标题同一行；窄档搜索框收成命令栏里的搜索键
      const heading = await songs.view.getByRole('heading', { name: '歌曲' }).boundingBox();
      const play = await songs.view.locator('[data-songs-play]').boundingBox();
      expect(
        heading &&
          play &&
          play.x >= heading.x + heading.width &&
          play.y < heading.y + heading.height,
        JSON.stringify({ width, heading, play }),
      ).toBeTruthy();
      if (width === 390) {
        await expect(songs.view.locator('[data-command-search-open]')).toBeVisible();
        await expect(songs.box).toHaveCount(0);
      } else {
        const filter = await songs.box.boundingBox();
        expect(
          filter && filter.x >= 0 && filter.x + filter.width <= width,
          JSON.stringify({ width, filter }),
        ).toBeTruthy();
      }
      await expect(songs.subtitle).toHaveText(width === 390 ? '8 首' : /^8 首\d+ 分钟$/);
      await expect(songs.subtitle).toHaveAttribute('data-tip', /^8 首\u2003\d+ 分钟$/);
    }
    await songs.view.locator('[data-filter-toggle]').click();
    const chips = page.locator('[data-preset-chips]');
    await page.locator('[data-filter-rating]').getByRole('radio').nth(3).check({ force: true });
    for (const preset of ['lossless', 'hiRes']) {
      await chips.locator(`[data-preset="${preset}"]`).click();
    }
    await chips.locator('[data-preset-more]').click();
    for (const preset of ['long', 'missingTags']) {
      const item = page.getByRole('menu').locator(`[data-preset="${preset}"]`);
      await item.click();
      await expect(item).toHaveAttribute('aria-checked', 'true');
      await expect(chips.locator(`[data-preset="${preset}"]`)).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    }
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await page.getByRole('dialog', { name: '筛选' }).getByRole('button', { name: '关闭' }).click();
    const more = songs.view.locator('[data-query-condition-overflow]');
    await expect(more).toBeVisible();
    await expect
      .poll(() => songs.view.locator('[data-query-condition]:visible').count())
      .toBeLessThanOrEqual(3);
    await more.click();
    await page.getByRole('menuitem', { name: '移除「缺少标签」' }).click();
    await songs.view.getByRole('button', { name: '清除条件', exact: true }).click();
    await expect(songs.view.locator('[data-query-conditions]')).toHaveCount(0);
    expect(songs.errors).toEqual([]);
  });
}
