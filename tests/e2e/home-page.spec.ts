import { expect, test, type Locator, type Page } from '@playwright/test';
import { HOME_CHANNELS_KEY } from '../../src/library/home/homeChannels.ts';
import { HOME_SECTIONS_KEY } from '../../src/library/home/homeSections.ts';
import { openHome, statsAnswer } from '../fixtures/homePage.ts';
import type { HeldCalls } from '../fixtures/fakeHost.ts';
import { withoutMusicSources } from '../fixtures/pageHost.ts';
import { hostFailure } from '../fixtures/hostAnswers.ts';
import { pressOn } from '../fixtures/pressOn.ts';

test.use({ screenshot: 'off' });

// 快捷入口里固定的与最近播放的入口，不含全库随机那一格
const entriesOf = (quick: Locator) =>
  quick.locator('[data-home-item]:not([data-home-item="shuffle"])');

const LIBRARY_CHANGED = {
  count: 10,
  handles: [],
  truncated: false,
  fromHook: false,
  timestamp: 2,
};

// 在线的几行要后端答公共推荐；这里的页面没有后端，它们与下载卡都不该出
const ONLINE_SECTIONS = ['ncm-setup', 'for-you', 'because', 'new-tracks', 'charts']
  .map((section) => `[data-home-section="${section}"]`)
  .join(', ');

test('统计部分失败仍显示成功内容，重试恢复后撤下提示', async ({ page }) => {
  let fail = true;
  const { view } = await openHome(page, {
    configure: (host) =>
      host.answer(
        'titleformat.evalBatch',
        statsAnswer((_, index) => (fail && index === 0 ? null : '|2026-09-01 00:00:00||1|')),
      ),
  });
  const notice = view.locator('[data-home-section="statistics"]');
  const quick = view.getByRole('region', { name: '接着听' });
  await expect(notice).toContainText('有 1 首曲目的播放统计未能读取');
  // 八张专辑都听过，一行四格、末两格留给全库随机与管理固定入口，最近播放占六格
  await expect(entriesOf(quick)).toHaveCount(6);
  fail = false;
  await notice.getByRole('button', { name: '重试', exact: true }).click();
  await expect(notice).toHaveCount(0);
  await expect(entriesOf(quick)).toHaveCount(6);
});

test('统计未完成不阻塞最近添加，翻到末页进专辑再后退仍停在末页与原滚动', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  let held: HeldCalls<'titleformat.evalBatch'> | undefined;
  const { view, errors } = await openHome(page, {
    configure: (host) => {
      held = host.hold('titleformat.evalBatch');
    },
  });
  const added = view.getByRole('region', { name: '最近添加' });
  // 依赖播放统计的行先占着骨架，读到后原位换成真内容
  const mostPlayed = view.getByRole('region', { name: '最常播放' });
  await expect(mostPlayed).toHaveAttribute('aria-busy', 'true');
  await expect(added.locator('[data-home-album]')).toHaveCount(8);
  await expect.poll(() => held?.pending.length).toBe(1);
  held?.release();
  await expect(view.getByRole('region', { name: '重听遗珠' })).toBeVisible();
  await expect(mostPlayed).not.toHaveAttribute('aria-busy', 'true');
  const previous = added.getByRole('button', { name: '上一页', exact: true });
  const next = added.getByRole('button', { name: '下一页', exact: true });
  await expect(previous).toBeDisabled();
  await next.click();
  await expect(next).toBeDisabled();
  await expect(previous).toBeEnabled();
  const last = added.locator('[data-tile-face]').last();
  await last.focus();
  const scroll = await view.evaluate((node) => node.scrollTop);
  await last.click();
  await expect(page.locator('[data-page="album"]')).toBeVisible();
  await page.getByRole('button', { name: /^后退/ }).click();
  await expect(view).toBeVisible();
  await expect(next).toBeDisabled();
  await expect(previous).toBeEnabled();
  await expect.poll(() => view.evaluate((node) => node.scrollTop)).toBeCloseTo(scroll, 0);
  expect(errors).toEqual([]);
});

test('最近添加随窗口改宽切换分页，重新放下一整排时保留焦点', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 2400, height: 900 });
  const { view, errors } = await openHome(page);
  const added = view.getByRole('region', { name: '最近添加' });
  const tiles = added.locator('[data-tile-face]');
  const next = added.getByRole('button', { name: '下一页', exact: true });
  await expect(tiles).toHaveCount(8);
  await expect(next).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 900 });
  await next.click();
  await expect(next).toBeDisabled();
  await tiles.last().focus();
  await page.setViewportSize({ width: 2400, height: 900 });
  await expect(next).toHaveCount(0);
  await expect(tiles.first()).toBeInViewport();
  await expect(tiles.last()).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(tiles.nth(6)).toBeFocused();
  expect(errors).toEqual([]);
});

test('改窄后可用方向键进入原先在屏外的频道并打开它', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1560, height: 900 });
  const saved = Array.from({ length: 18 }, (_, index) => ({
    id: `sample${index}`,
    name: `频道 ${index}`,
    query: `title HAS ${index}`,
    sort: 'title',
  }));
  const { view, errors } = await openHome(page, {
    configure: (host) =>
      host.answer('config.get', (params) => {
        const key = String(params['key']);
        const value = key === HOME_CHANNELS_KEY ? saved : host.config.get(key);
        return { success: true, key, found: value !== undefined, value: value ?? null };
      }),
  });
  const rail = view.locator('[data-home-rail="channels"]');
  const last = rail.getByRole('button', { name: '频道 17', exact: true });
  await rail.scrollIntoViewIfNeeded();
  await expect(last).not.toBeInViewport();
  await page.setViewportSize({ width: 1060, height: 900 });
  await rail.getByRole('button', { name: '频道 16', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(last).toBeInViewport();
  await expect(rail.getByRole('button', { name: '播放 频道 17', exact: true })).toBeAttached();
  await expect(last).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-page="channel"]')).toContainText('频道 17');
  expect(errors).toEqual([]);
});

test('频道预览、保存、结果、编辑失败与删除', async ({ page }) => {
  const { host, view, channels, errors } = await openHome(page);
  const playlistsBefore = host.callsTo('playlist.create').length;
  await view.getByRole('button', { name: '新建频道', exact: true }).click();
  await page.getByRole('menuitem', { name: '自定义', exact: true }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('名称', { exact: false }).fill('夜间收藏');
  await dialog.locator('[data-query-scope]').click();
  await page.locator('[data-query-mode="advanced"]').click();
  await dialog.getByRole('searchbox', { name: '查询', exact: true }).fill('ALL');
  await expect(dialog.getByText('匹配 16 首曲目')).toBeVisible();
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  expect(channels()).toEqual([
    expect.objectContaining({ name: '夜间收藏', query: 'ALL', sort: 'album' }),
  ]);
  expect(host.callsTo('playlist.create')).toHaveLength(playlistsBefore);
  await view.getByRole('button', { name: '夜间收藏', exact: true }).click();
  const channel = page.locator('[data-page="channel"]');
  await expect(channel.getByRole('treegrid')).toBeVisible();
  await expect(
    channel.locator('[data-column-id="title"]').filter({ hasText: 'Abbey Road 1' }),
  ).toBeVisible();
  await channel.getByRole('button', { name: '编辑频道', exact: true }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByRole('searchbox', { name: '查询', exact: true }).fill('invalid%');
  await expect(dialog.getByRole('button', { name: '保存', exact: true })).toBeDisabled();
  await expect(dialog.getByText('查询未能执行')).toBeVisible();
  await expect(dialog.getByText('匹配 16 首曲目')).toHaveCount(0);
  // 键入 % 后字段的补全候选弹出来，盖在对话框底部的按钮上；Esc 先收起补全，再点取消
  await dialog.getByRole('searchbox', { name: '查询', exact: true }).press('Escape');
  await expect(page.getByRole('listbox', { name: '补全候选' })).toHaveCount(0);
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await page.getByRole('button', { name: /^后退/ }).click();
  const card = view
    .getByRole('region', { name: '我的频道' })
    .getByRole('button', { name: '夜间收藏', exact: true });
  await card.click({ button: 'right' });
  await page.getByRole('menuitem', { name: '删除频道', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '删除频道', exact: true }).click();
  // 对话框开着时背后的页面对读屏隐藏，按角色找不到卡片不等于已经删掉
  await expect.poll(channels).toEqual([]);
  await expect(card).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('离开后快捷入口补上最近播放，键盘后退仍恢复原专辑焦点', async ({ page }) => {
  let held: HeldCalls<'titleformat.evalBatch'> | undefined;
  const { view } = await openHome(page, {
    configure: (host) => {
      held = host.hold('titleformat.evalBatch');
    },
  });
  const added = view.getByRole('region', { name: '最近添加' });
  const original = added.locator('[data-tile-face]').first();
  const name = await original.getAttribute('aria-label');
  await expect.poll(() => held?.pending.length).toBe(1);
  await original.click();
  await expect(page.locator('[data-page="album"]')).toBeVisible();
  held?.release();
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(entriesOf(view.getByRole('region', { name: '接着听' }))).toHaveCount(6);
  await expect(added.getByRole('button', { name: name ?? '', exact: true }).first()).toBeFocused();
});

test('遗珠换到末批后离开期间候选减少，回来不把越界偏移当成空结果', async ({ page }) => {
  const { host, view } = await openHome(page);
  const gems = view.getByRole('region', { name: '重听遗珠' });
  // 十六首都是五星、很久没听：一批十二首，换一批剩四首
  await expect(gems.locator('[data-home-track]')).toHaveCount(12);
  await gems.getByRole('button', { name: '换一批', exact: true }).click();
  await expect(gems.locator('[data-home-track]')).toHaveCount(4);
  host.answer(
    'titleformat.evalBatch',
    statsAnswer((_, index) => `|${index < 6 ? '2020-01-01 00:00:00' : ''}||1|5`),
  );
  // 首页被看着时内容不动，离开时在后台换上；回来时快照里的偏移已越界
  await view.getByRole('region', { name: '最近添加' }).locator('[data-tile-face]').first().click();
  await expect(page.locator('[data-page="album"]')).toBeVisible();
  // 首页在切页过渡结束、卸下之后才不算被看着
  await expect(view).toHaveCount(0);
  // 只数播放统计的求值：专辑页的曲目信息也走 evalBatch
  const statsReads = () =>
    host
      .callsTo('titleformat.evalBatch')
      .filter((call) => String(call['pattern']).includes('%first_played%')).length;
  const reads = statsReads();
  await host.waitForListener('library:itemsModified');
  // 播放统计组件改了统计时宿主发的事件：只重算统计，不重读整库曲目
  await host.emit('library:itemsModified', { ...LIBRARY_CHANGED, fromHook: true });
  await expect.poll(statsReads).toBeGreaterThan(reads);
  await page.getByRole('button', { name: /^后退/ }).click();
  await expect(gems.locator('[data-home-track]')).toHaveCount(6);
  await expect(gems.getByRole('button', { name: '换一批', exact: true })).toHaveCount(0);
});

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [390, 900, 1280]) {
    test(`无统计、无可靠添加时间时首页可用且不横向溢出 ${scheme} ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ colorScheme: scheme });
      const { view, errors } = await openHome(page, { statistics: false });
      await expect(view.getByRole('button', { name: /全库随机/ })).toBeEnabled();
      await expect(view.getByRole('region', { name: '媒体库' })).toBeVisible();
      const quick = view.getByRole('region', { name: '接着听' });
      await expect(quick.getByRole('button', { name: '添加固定入口' })).toBeVisible();
      await expect(entriesOf(quick)).toHaveCount(0);
      // 宿主按修改时间回退的列表不当成最近添加
      for (const name of ['最近添加', '重听遗珠', '最常播放'])
        await expect(view.getByRole('region', { name, exact: true })).toHaveCount(0);
      await expect
        .poll(() => view.evaluate((node) => node.scrollWidth <= node.clientWidth))
        .toBe(true);
      if (width === 390) {
        await view.getByRole('button', { name: '新建频道', exact: true }).click();
        await page.getByRole('menuitem', { name: '四星及以上', exact: true }).click();
        const dialog = page.getByRole('dialog');
        await expect(dialog.getByRole('searchbox', { name: '查询', exact: true })).toBeVisible();
        await expect
          .poll(() => dialog.evaluate((node) => node.scrollWidth <= node.clientWidth))
          .toBe(true);
      }
      expect(errors).toEqual([]);
    });
  }
}

test('最近添加不等播放统计，离开期间重读失败仍保留专辑', async ({ page }) => {
  let held: HeldCalls<'titleformat.evalBatch'> | undefined;
  const { host, view } = await openHome(page, {
    configure: (source) => {
      held = source.hold('titleformat.evalBatch');
    },
  });
  await expect.poll(() => held?.pending.length).toBe(1);
  const added = view.getByRole('region', { name: '最近添加' });
  await expect(added.locator('[data-home-album]')).toHaveCount(8);
  // 依赖播放统计的行先占着骨架，读到后原位换成真内容
  const mostPlayed = view.getByRole('region', { name: '最常播放' });
  await expect(mostPlayed).toHaveAttribute('aria-busy', 'true');
  await added.locator('[data-tile-face]').first().click();
  await expect(page.locator('[data-page="album"]')).toBeVisible();
  const reads = host.callsTo('library.getRecentlyAdded').length;
  host.answer('library.getRecentlyAdded', hostFailure('OPERATION_FAILED'));
  await host.waitForListener('library:itemsModified');
  await host.emit('library:itemsModified', LIBRARY_CHANGED);
  await expect.poll(() => host.callsTo('library.getRecentlyAdded').length).toBeGreaterThan(reads);
  await page.getByRole('button', { name: /^后退/ }).click();
  await expect(added.getByText('最近添加读取失败')).toBeVisible();
  await expect(added.locator('[data-home-album]')).toHaveCount(8);
  held?.release();
});

test('频道模板和普通查询预设可保存，模式草稿分别保留', async ({ page }) => {
  const { view, channels } = await openHome(page);
  await view.getByRole('button', { name: '新建频道', exact: true }).click();
  await page.getByRole('menuitem', { name: '四星及以上', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('名称', { exact: false })).toHaveValue('四星及以上');
  await expect(dialog.getByRole('searchbox', { name: '查询', exact: true })).toHaveValue(
    '%rating% GREATER 3',
  );
  await dialog.locator('[data-query-scope]').click();
  await page.locator('[data-query-mode="text"]').click();
  await dialog.getByRole('searchbox', { name: '查询', exact: true }).fill('Jazz');
  await dialog.locator('[data-preset="lossless"]').click();
  await expect(dialog.getByText('匹配 16 首曲目')).toBeVisible();
  await dialog.locator('[data-query-scope]').click();
  await page.locator('[data-query-mode="advanced"]').click();
  await expect(dialog.getByRole('searchbox', { name: '查询', exact: true })).toHaveValue(
    '%rating% GREATER 3',
  );
  await dialog.locator('[data-query-scope]').click();
  await page.locator('[data-query-mode="text"]').click();
  await expect(dialog.getByRole('searchbox', { name: '查询', exact: true })).toHaveValue('Jazz');
  await expect(dialog.getByRole('button', { name: '保存', exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  // 保存先等共享写锁，宿主收到写入要晚于点击
  await expect.poll(channels).toEqual([
    expect.objectContaining({
      name: '四星及以上',
      query: expect.stringContaining('HAS "jazz"'),
    }),
  ]);
  expect(JSON.stringify(channels())).toContain('%__encoding% IS lossless');
});

test('频道下拉选择模板和排序后保存对应查询，空模板保留当前草稿', async ({ page }) => {
  const { view, channels, errors } = await openHome(page);
  await view.getByRole('button', { name: '新建频道', exact: true }).click();
  await page.getByRole('menuitem', { name: '自定义', exact: true }).click();
  const dialog = page.getByRole('dialog');
  const template = dialog.getByRole('combobox', { name: '模板', exact: true });
  await expect(template).toHaveText('自定义');
  await template.click();
  await dialog.getByRole('option', { name: '四星及以上', exact: true }).click();
  await expect(dialog.getByLabel('名称', { exact: false })).toHaveValue('四星及以上');
  await template.click();
  await dialog.getByRole('option', { name: '自定义', exact: true }).click();
  await expect(template).toHaveText('自定义');
  await expect(dialog.getByRole('searchbox', { name: '查询', exact: true })).toHaveValue(
    '%rating% GREATER 3',
  );
  await dialog.getByRole('combobox', { name: '排序', exact: true }).click();
  await dialog.getByRole('option', { name: '标题', exact: true }).click();
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await expect
    .poll(channels)
    .toEqual([
      expect.objectContaining({ name: '四星及以上', query: '%rating% GREATER 3', sort: 'title' }),
    ]);
  expect(errors).toEqual([]);
});

test('固定专辑排在快捷入口最前、可打开，重新加载后仍在，取消后撤下', async ({ page }) => {
  const { view } = await openHome(page);
  await view.getByRole('button', { name: '添加固定入口' }).click();
  const dialog = page.getByRole('dialog');
  const pin = dialog.getByRole('button', { name: /^固定 / }).first();
  const album = (await pin.getAttribute('aria-label'))?.slice(3) ?? '';
  await pin.click();
  await dialog.getByRole('button', { name: '完成', exact: true }).click();
  let quick = view.getByRole('region', { name: '接着听' });
  // 取消固定键只在悬停或聚焦时显示，按存在与否判断入口是不是固定的
  const unpin = () =>
    quick.getByRole('button', { name: `取消固定 ${album}`, exact: true, includeHidden: true });
  await expect(quick.locator('[data-home-item]').first()).toContainText(album);
  await expect(unpin()).toHaveCount(1);
  await quick.locator('[data-home-item]').first().locator('button').first().click();
  await expect(page.locator('[data-page="album"]')).toBeVisible();
  await page.getByRole('button', { name: /^后退/ }).click();
  await page.reload();
  await page
    .getByRole('navigation', { name: '侧边栏' })
    .getByRole('button', { name: '首页', exact: true })
    .click();
  quick = page.locator('[data-page="home"]').getByRole('region', { name: '接着听' });
  const first = quick.locator('[data-home-item]').first();
  await expect(first).toContainText(album);
  await first.hover();
  await quick.getByRole('button', { name: `取消固定 ${album}`, exact: true }).click();
  await expect(unpin()).toHaveCount(0);
});

test('固定频道打开结果，频道删除后保留可取消的失效入口', async ({ page }) => {
  const { view } = await openHome(page);
  await view.getByRole('button', { name: '新建频道', exact: true }).click();
  await page.getByRole('menuitem', { name: '四星及以上', exact: true }).click();
  let dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: '保存', exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await view.getByRole('button', { name: '添加固定入口' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByRole('tab', { name: '我的频道' }).click();
  await dialog.getByRole('button', { name: '固定 四星及以上', exact: true }).click();
  await dialog.getByRole('button', { name: '完成', exact: true }).click();
  const quick = view.getByRole('region', { name: '接着听' });
  const entry = quick.locator('[data-home-item]').filter({ hasText: '四星及以上' });
  await entry.getByRole('button', { name: /四星及以上/ }).click();
  await expect(page.locator('[data-page="channel"]')).toBeVisible();
  await page.getByRole('button', { name: /^后退/ }).click();
  await view
    .getByRole('region', { name: '我的频道' })
    .getByRole('button', { name: '四星及以上', exact: true })
    .click({ button: 'right' });
  await page.getByRole('menuitem', { name: '删除频道', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '删除频道', exact: true }).click();
  await expect(entry.getByRole('button', { name: /四星及以上/ })).toBeDisabled();
  await expect(entry).toContainText('项目暂不可用');
  await entry.hover();
  await entry.getByRole('button', { name: '取消固定 四星及以上', exact: true }).click();
  await expect(entry).toHaveCount(0);
});

test('本地各行齐全、在线行不出，行标题与概览卡进对应页面', async ({ page }) => {
  const { view, errors } = await openHome(page);
  for (const name of ['接着听', '最近添加', '重听遗珠', '最常播放', '媒体库', '我的频道'])
    await expect(view.getByRole('region', { name, exact: true })).toBeVisible();
  await expect(view.locator(ONLINE_SECTIONS)).toHaveCount(0);
  await view
    .getByRole('region', { name: '重听遗珠' })
    .getByRole('button', { name: '重听遗珠', exact: true })
    .click();
  const songs = page.locator('[data-page="songs"]');
  await expect(songs).toBeVisible();
  // 进歌曲页时带着遗珠的条件，搜索框切到高级查询
  await expect(songs.locator('[data-query-scope="advanced"]')).toBeVisible();
  await page.getByRole('button', { name: /^后退/ }).click();
  await view.getByRole('region', { name: '媒体库' }).locator('[data-home-item="albums"]').click();
  await expect(page.locator('[data-page="albums"]')).toBeVisible();
  expect(errors).toEqual([]);
});

test('设置里存的次序与显隐决定首页各行怎么排', async ({ page }) => {
  await page.addInitScript(
    (key) => localStorage.setItem(key, 'overview,added,quick,-gems'),
    HOME_SECTIONS_KEY,
  );
  const { view, errors } = await openHome(page);
  const shown = ['quick', 'added', 'gems', 'most-played', 'overview'];
  // 概览挪到了最前，重听遗珠关掉了；没挪的最常播放跟在后面
  await expect
    .poll(() =>
      view
        .locator('[data-home-section]')
        .evaluateAll(
          (nodes, known) =>
            nodes
              .map((node) => node.getAttribute('data-home-section') ?? '')
              .filter((section) => known.includes(section)),
          shown,
        ),
    )
    .toEqual(['overview', 'added', 'quick', 'most-played']);
  expect(errors).toEqual([]);
});

/** 打开编辑面板，等到列出的行与页面上的一致。有哪些行随日期变化：演示数据的日期都是 1 月 1 日，那天多出「那年今日」 */
async function openEditor(page: Page, view: Locator) {
  await view.getByRole('button', { name: '编辑首页', exact: true }).click();
  const panel = page.getByRole('region', { name: '编辑首页', exact: true });
  await expect(panel).toBeVisible();
  const rows = panel.getByRole('list', { name: '首页的行' }).getByRole('listitem');
  const namesOf = (items: Locator, attribute: string) =>
    items.evaluateAll((nodes, name) => nodes.map((node) => node.getAttribute(name)), attribute);
  const order = () => namesOf(rows, 'data-home-edit-row');
  const matchesPage = () =>
    expect(async () => {
      const listed = await order();
      expect(listed).toContain('overview');
      expect(listed).toEqual(
        await namesOf(view.locator('[data-home-section]'), 'data-home-section'),
      );
    }).toPass({ timeout: 10_000 });
  await matchesPage();
  return {
    panel,
    rows,
    rowOf: (name: string) => rows.filter({ hasText: name }),
    order,
    matchesPage,
  };
}

test('编辑面板里关掉、打开、用键挪动，旁边的首页当场跟着变，关掉的行留在原位', async ({ page }) => {
  const { view, errors } = await openHome(page);
  const { panel, rows, rowOf, matchesPage } = await openEditor(page, view);
  // 我的频道是建频道的入口，不能关
  await expect(rowOf('我的频道').getByRole('switch')).toHaveCount(0);
  await rowOf('重听遗珠').getByRole('switch').click();
  await expect(view.getByRole('region', { name: '重听遗珠' })).toHaveCount(0);
  await expect(rows.nth(2)).toContainText('重听遗珠');
  await rowOf('重听遗珠').getByRole('switch').click();
  await expect(view.getByRole('region', { name: '重听遗珠' })).toBeVisible();
  // 焦点跟着挪动的行留在手柄上
  const handle = panel.getByRole('button', { name: '移动「重听遗珠」', exact: true });
  await handle.focus();
  await page.keyboard.press('ArrowDown');
  await expect(rows.nth(3)).toContainText('重听遗珠');
  await expect(handle).toBeFocused();
  await matchesPage();
  // 只在首页上有：离开首页就关，右侧卡回到原来的关闭状态
  await page
    .getByRole('navigation', { name: '侧边栏' })
    .getByRole('button', { name: '专辑', exact: true })
    .click();
  await expect(panel).toHaveCount(0);
  await expect(page.locator('[data-right-card]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('没有内容的行收在底部，仍能开关；没有在线音乐的来源时不列在线的行', async ({ page }) => {
  const { view } = await openHome(page);
  const { panel, rows } = await openEditor(page, view);
  const fold = panel.getByRole('button', { name: /^暂无内容/ });
  await fold.click();
  const empty = panel.getByRole('list', { name: '暂无内容' }).getByRole('listitem');
  const radar = empty.filter({ hasText: '雷达歌单' });
  await expect(radar).toHaveCount(1);
  const count = await rows.count();
  // 关掉后与别的关掉的行一样，回到它在次序里的位置
  await radar.getByRole('switch').click();
  await expect(radar).toHaveCount(0);
  await expect(rows).toHaveCount(count + 1);
  await expect(rows.nth(1)).toContainText('雷达歌单');
});

test('没有在线音乐的来源时，编辑面板只列本地的行', async ({ page }) => {
  await withoutMusicSources(page);
  await page.clock.setFixedTime(new Date('2026-09-15T12:00:00'));
  const { view } = await openHome(page);
  const { panel } = await openEditor(page, view);
  await panel.getByRole('button', { name: /^暂无内容/ }).click();
  await expect(panel.getByRole('list', { name: '暂无内容' }).getByRole('listitem')).toHaveText([
    '那年今日',
  ]);
});

test('编辑面板里拖动调次序，恢复默认能撤销，Esc 关闭并把焦点交回编辑键', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { view } = await openHome(page);
  const { panel, rows, order } = await openEditor(page, view);
  // 在名字上按下末行，拖到首行上半，松手。悬停会等面板滑入停稳，之后量到的位置才准
  await rows.last().hover({ position: { x: 120, y: 20 } });
  const first = await rows.first().boundingBox();
  const last = await rows.last().boundingBox();
  if (!first || !last) throw new Error('面板的行没有排出来');
  await page.mouse.down();
  await page.mouse.move(last.x + 120, last.y - 40, { steps: 5 });
  await page.mouse.move(first.x + 120, first.y + 6, { steps: 10 });
  await page.mouse.up();
  await expect.poll(async () => (await order())[0]).toBe('overview');
  await panel.getByRole('button', { name: '恢复默认', exact: true }).click();
  await expect.poll(async () => (await order())[0]).toBe('quick');
  await panel.getByRole('button', { name: '撤销', exact: true }).click();
  await expect.poll(async () => (await order())[0]).toBe('overview');
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(view.getByRole('button', { name: '编辑首页', exact: true })).toBeFocused();
});

test('右键行标题：不在首页显示，或打开编辑面板', async ({ page }) => {
  const { view } = await openHome(page);
  const added = view.getByRole('region', { name: '最近添加' });
  await added.getByRole('heading', { name: '最近添加' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: '不在首页显示', exact: true }).click();
  await expect(added).toHaveCount(0);
  const channels = view.getByRole('region', { name: '我的频道' });
  await channels.getByRole('heading', { name: '我的频道' }).click({ button: 'right' });
  await expect(page.getByRole('menuitem')).toHaveCount(1);
  await page.getByRole('menuitem', { name: '编辑首页', exact: true }).click();
  await expect(page.getByRole('region', { name: '编辑首页', exact: true })).toBeVisible();
});

test('首页纵向滚动时有独立的滚动内容层', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const { view } = await openHome(page);
  await expect(view.getByRole('region', { name: '最近添加' })).toBeVisible();
  const session = await page.context().newCDPSession(page);
  interface Layer {
    readonly width: number;
    readonly height: number;
  }
  let layers: readonly Layer[] = [];
  session.on('LayerTree.layerTreeDidChange', (event: { layers?: Layer[] }) => {
    if (event.layers) layers = event.layers;
  });
  await session.send('LayerTree.enable');
  await view.evaluate((node) => {
    node.scrollTop = node.clientHeight;
  });
  // 滚动内容层覆盖整页的滚动高度，只覆盖视口的裁剪层不算
  await expect
    .poll(async () => {
      const size = await view.evaluate((node) => ({
        width: node.clientWidth,
        height: node.scrollHeight,
        moved: node.scrollTop > 0,
      }));
      return (
        size.moved &&
        layers.some(
          (layer) =>
            Math.round(layer.width) === size.width && Math.abs(layer.height - size.height) <= 1,
        )
      );
    })
    .toBe(true);
  await session.detach();
});

test('首页右键菜单开关只重算局部样式，点编辑键只关菜单', async ({ page, browser }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const { view } = await openHome(page);
  const album = view.locator('[data-home-album] [data-tile-face]').first();
  const menu = page.locator('[data-album-menu]');
  const edit = view.getByRole('button', { name: '编辑首页', exact: true });
  await album.hover();
  const elements = await page.locator('#root *').count();
  await browser.startTracing(page, { categories: ['devtools.timeline'] });
  await album.click({ button: 'right' });
  await expect(menu).toBeVisible();
  await pressOn(page, edit);
  await expect(menu).toHaveCount(0);
  const trace = String(await browser.stopTracing());
  await expect(edit).toBeVisible();
  // 菜单、焦点与悬停项都可能重算，但开关浮层不应让整页控件一同重算
  const counts = [...trace.matchAll(/"elementCount":(\d+)/g)].map((match) => Number(match[1]));
  expect(counts.length).toBeGreaterThan(0);
  expect(Math.max(...counts), `主窗口里有 ${elements} 个元素`).toBeLessThan(elements / 2);
});

test('首页从专辑直接右键切换到曲目，菜单命令和标题跟随新对象', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1040 });
  const { view, errors } = await openHome(page);
  const track = view.locator('[data-home-section="gems"] [data-home-track]').first();
  const title = await track.locator('button[data-tip]').innerText();
  const album = view.locator('[data-home-section="added"] [data-tile-face]').nth(3);
  await album.click({ button: 'right' });
  const albumMenu = page.locator('[data-album-menu]');
  await expect(albumMenu.locator('[data-action="enqueue"]')).toBeEnabled();
  await pressOn(page, track, { button: 'right' });
  const trackMenu = page.locator('[data-track-menu]');
  await expect(trackMenu.locator('[data-menu-caption]')).toContainText(title);
  await expect(trackMenu.locator('[data-action="enqueue"]')).toBeEnabled();
  await expect(albumMenu).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(trackMenu).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('滚动条亮起与淡出只重算滚动区自己的样式，不牵动里面的内容', async ({ page, browser }) => {
  const { view } = await openHome(page);
  const inside = await view.evaluate((node) => node.querySelectorAll('*').length);
  const box = await view.boundingBox();
  if (!box) throw new Error('首页没有显示');
  // 停在行首的空白处，指针不进卡片，悬停样式不掺进来
  await page.mouse.move(box.x + 4, box.y + 300);
  await expect(view).not.toHaveAttribute('data-scrollbars-visible');
  await browser.startTracing(page, { categories: ['devtools.timeline'] });
  await page.mouse.move(box.x + 6, box.y + 304);
  await expect(view).toHaveAttribute('data-scrollbars-visible', 'active');
  await expect(view).not.toHaveAttribute('data-scrollbars-visible');
  const trace = String(await browser.stopTracing());
  const counts = [...trace.matchAll(/"elementCount":(\d+)/g)].map((match) => Number(match[1]));
  expect(counts.length).toBeGreaterThan(0);
  expect(Math.max(...counts), `滚动区里有 ${inside} 个元素`).toBeLessThan(inside / 2);
});

test('藏着的键不占图层，指针进到所在的卡片才建，按下时图标不跳', async ({ page }) => {
  const { view } = await openHome(page);
  // 透明的键照样参与图层重划，滚动时逐帧都算；用 display 或 visibility 藏的不产生图层，不必查
  const wasted = () =>
    view.evaluate((home) =>
      [...home.querySelectorAll('button')]
        .filter((key) => getComputedStyle(key).willChange === 'transform')
        .filter(
          (key) =>
            key.checkVisibility({ visibilityProperty: true }) &&
            !key.checkVisibility({ opacityProperty: true }),
        )
        .map((key) => key.getAttribute('aria-label')),
    );
  await page.mouse.move(1, 1);
  await expect.poll(wasted).toEqual([]);
  await view.locator('[data-tile-face]').first().hover();
  await expect(view.locator('[data-tile-more]').first()).toHaveCSS('will-change', 'transform');
});
