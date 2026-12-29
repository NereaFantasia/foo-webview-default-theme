import { expect, test, type Locator, type Page } from '@playwright/test';
import { hostFailure } from '../fixtures/hostAnswers.ts';
import { albumTracks, openPlaylist } from '../fixtures/playlistPage.ts';

// 播放列表页改列表内容的几条：裁剪、移除的失败提示、撤销与重做、拖手柄重排。移除本身与锁定列表上的 Delete 在
// playlist-page。

const CROP = '{383D4E8D-7E30-4FB8-B5DD-8C975D89E58E}';
const menuOf = (page: Page) => page.locator('[data-playlist-track-menu]');

test('选两行点裁剪：先让宿主选中这两行，再发裁剪的主菜单命令', async ({ page }) => {
  const { host, lists, guid, row, errors } = await openPlaylist(page, 'Mix');
  await row('Mix 2').click();
  await row('Mix 5').click({ modifiers: ['Control'] });
  await row('Mix 5').click({ button: 'right' });
  await menuOf(page).locator('[data-action="crop"]').click();
  await expect
    .poll(() => host.callsTo('menu.runMainMenuCommand'))
    .toMatchObject([{ command: CROP }]);
  expect(lists.content.selection(guid)).toEqual([1, 4]);
  expect(errors).toEqual([]);
});

test('全选时、过滤时、锁着的列表上，裁剪置灰', async ({ page }) => {
  const { view, row, entry, errors } = await openPlaylist(page, 'Mix');
  await row('Mix 2').click();
  await page.keyboard.press('Control+A');
  await row('Mix 2').click({ button: 'right' });
  await expect(menuOf(page).locator('[data-action="crop"]')).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await page.keyboard.press('Escape');

  await view.locator('[data-selection-clear]').click();
  await view.getByRole('searchbox', { name: '在此播放列表中搜索' }).fill('Mix 1');
  await expect(view.locator('[data-playlist-subtitle]')).toContainText('匹配');
  await row('Mix 10').click({ button: 'right' });
  await expect(menuOf(page).locator('[data-action="crop"]')).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await page.keyboard.press('Escape');

  await entry('Smart').click();
  const smart = page.locator('[data-page="playlist"]');
  await expect(smart.getByRole('heading', { level: 1, name: 'Smart' })).toBeVisible();
  await smart.locator('[role="row"][aria-level="2"]').first().click({ button: 'right' });
  await expect(menuOf(page).locator('[data-action="crop"]')).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await expect(menuOf(page).locator('[data-action="remove"]')).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  expect(errors).toEqual([]);
});

test('宿主没办成移除：出横幅，可以关掉', async ({ page }) => {
  const { host, view, row, errors } = await openPlaylist(page, 'Mix');
  host.answer('playlist.removeSelectedTracks', hostFailure('OPERATION_FAILED'));
  await row('Mix 3').click();
  await page.keyboard.press('Delete');
  const notice = view.locator('[data-playlist-notice="command"]');
  await expect(notice).toBeVisible();
  await notice.getByRole('button', { name: '关闭' }).click();
  await expect(notice).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Ctrl+Z 撤销、Ctrl+Y 与 Ctrl+Shift+Z 重做，只在焦点在表格上时认', async ({ page }) => {
  const { host, view, row, errors } = await openPlaylist(page, 'Mix');
  await row('Mix 3').click();
  await page.keyboard.press('Delete');
  await expect(row('Mix 3')).toHaveCount(0);
  await page.keyboard.press('Control+Z');
  await expect(row('Mix 3')).toBeVisible();
  await page.keyboard.press('Control+Y');
  await expect(row('Mix 3')).toHaveCount(0);
  await page.keyboard.press('Control+Z');
  await page.keyboard.press('Control+Shift+Z');
  await expect.poll(() => host.callsTo('playlist.redo').length).toBe(2);

  await view.getByRole('searchbox', { name: '在此播放列表中搜索' }).focus();
  await page.keyboard.press('Control+Z');
  expect(host.callsTo('playlist.undo')).toHaveLength(2);
  expect(errors).toEqual([]);
});

test('移除后出「已移除 N 首」，点「撤销」还原；列表再有改动就收起', async ({ page }) => {
  const { host, row, errors } = await openPlaylist(page, 'Mix');
  await row('Mix 2').click();
  await row('Mix 3').click({ modifiers: ['Control'] });
  await page.keyboard.press('Delete');
  const notice = page.locator('[data-app-toast="undo-sent"]');
  await expect(notice).toContainText('已移除 2 首');
  await notice.getByRole('button', { name: '撤销' }).click();
  await expect(row('Mix 2')).toBeVisible();
  await expect(notice).toHaveCount(0);
  expect(host.callsTo('playlist.undo')).toHaveLength(1);

  await row('Mix 4').click();
  await page.keyboard.press('Delete');
  await expect(notice).toContainText('已移除 1 首');
  await row('Mix 5').click();
  await page.keyboard.press('Control+Z');
  await expect(row('Mix 4')).toBeVisible();
  await expect(notice).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('没有可撤销、可重做的步骤时，Ctrl+Z、Ctrl+Y 给出提示，不报失败', async ({ page }) => {
  const { host, view, row, errors } = await openPlaylist(page, 'Mix');
  host.answer('playlist.undo', hostFailure('NOT_FOUND'));
  host.answer('playlist.redo', hostFailure('NOT_FOUND'));
  await row('Mix 2').click();
  await page.keyboard.press('Control+Z');
  const notice = page.locator('[data-app-toast="brief"]');
  await expect(notice).toContainText('没有可撤销的操作');
  await page.keyboard.press('Control+Y');
  // 前一条淡出时两条会并存一会儿
  await expect(notice.filter({ hasText: '没有可重做的操作' })).toBeVisible();
  await expect(view.locator('[data-playlist-notice="command"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

/** 把鼠标按在 `from` 行的手柄上，拖到 `to` 行的下半（`half` 为 'upper' 时是上半）松手 */
async function dragHandle(
  page: Page,
  from: Locator,
  to: Locator,
  half: 'upper' | 'lower' = 'lower',
) {
  await from.hover();
  const handle = from.locator('[data-table-handle]');
  await expect(handle).toBeVisible();
  const grip = await handle.boundingBox();
  const target = await to.boundingBox();
  if (!grip || !target) throw new Error('手柄或落点行没有画出来');
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + 12, { steps: 3 });
  await page.mouse.move(
    target.x + 40,
    target.y + target.height * (half === 'lower' ? 0.75 : 0.25),
    {
      steps: 8,
    },
  );
  return {
    line: page.locator('[data-table-drop-line]'),
    release: () => page.mouse.up(),
  };
}

test('拖手柄把一行挪到另一行后面：宿主收到整张排列与版本，列表按新顺序重画', async ({ page }) => {
  const { host, grid, row, errors } = await openPlaylist(page, 'Mix');
  const drag = await dragHandle(page, row('Mix 2'), row('Mix 6'));
  await expect(drag.line).toBeVisible();
  await drag.release();
  await expect
    .poll(() => host.callsTo('playlist.reorder'))
    .toMatchObject([
      { newOrder: [0, 2, 3, 4, 5, 1, 6, 7, 8, 9, 10, 11], expectedVersion: expect.any(String) },
    ]);
  await expect(grid.locator('[data-table-item-key] [data-column-id="title"]')).toHaveText(
    Array.from({ length: 12 }, (_, at) => `Mix ${[1, 3, 4, 5, 6, 2, 7, 8, 9, 10, 11, 12][at]}`),
  );
  expect(errors).toEqual([]);
});

test('选中的几行一起走；落回原处、拖出表格外、按 Esc 都不发重排', async ({ page }) => {
  const { host, row, errors } = await openPlaylist(page, 'Mix');
  await row('Mix 2').click();
  await row('Mix 3').click({ modifiers: ['Control'] });
  const drag = await dragHandle(page, row('Mix 3'), row('Mix 3'), 'upper');
  await drag.release();
  const outside = await dragHandle(page, row('Mix 3'), row('Mix 8'));
  await page.mouse.move(2, 2, { steps: 4 });
  await outside.release();
  const cancelled = await dragHandle(page, row('Mix 3'), row('Mix 8'));
  await page.keyboard.press('Escape');
  await cancelled.release();
  expect(host.callsTo('playlist.reorder')).toEqual([]);
  const moved = await dragHandle(page, row('Mix 3'), row('Mix 8'));
  await moved.release();
  await expect
    .poll(() => host.callsTo('playlist.reorder'))
    .toMatchObject([{ newOrder: [0, 3, 4, 5, 6, 7, 1, 2, 8, 9, 10, 11] }]);
  expect(errors).toEqual([]);
});

test('筛选时手柄置灰：拖过阈值只出提示、不发重排，点「清除筛选」收起', async ({ page }) => {
  const { host, view, row, errors } = await openPlaylist(page, 'Mix');
  await view.getByPlaceholder('搜索曲目').fill('Mix 1');
  // 筛选后表格从分组换成平铺，手柄随之挪位；等结果出来再量
  await expect(row('Mix 2')).toHaveCount(0);
  await expect(row('Mix 1')).toBeVisible();
  await row('Mix 1').hover();
  const handle = row('Mix 1').locator('[data-table-handle]');
  await expect(handle).toHaveAttribute('data-disabled', 'true');
  const grip = await handle.boundingBox();
  if (!grip) throw new Error('手柄没有画出来');
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await expect(page.getByRole('tooltip')).toHaveText('筛选时无法调整顺序');
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + 24, { steps: 4 });
  await page.mouse.up();
  const notice = page.locator('[data-app-toast="brief"]');
  await expect(notice).toContainText('筛选时无法调整顺序');
  expect(host.callsTo('playlist.reorder')).toEqual([]);
  await notice.getByRole('button', { name: '清除筛选' }).click();
  await expect(notice).toHaveCount(0);
  await expect(view.getByPlaceholder('搜索曲目')).toHaveValue('');
  expect(errors).toEqual([]);
});

test('锁着的列表没有手柄', async ({ page }) => {
  const { view, row, errors } = await openPlaylist(page, 'Smart');
  await row('Smart 1').hover();
  await expect(view.locator('[data-table-handle]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('拖着手柄滚轮滚过整屏：提示块与落点线还在，松手照常落下', async ({ page }) => {
  const { host, view, row, errors } = await openPlaylist(page, 'Mix', albumTracks('Mix', 60, 5));
  const drag = await dragHandle(page, row('Mix 2'), row('Mix 4'));
  const scroller = view.locator('[data-table-body]').locator('..');
  await page.mouse.wheel(0, 3000);
  await expect.poll(() => scroller.evaluate((node) => node.scrollTop)).toBeGreaterThan(1500);
  await expect(page.locator('[data-table-drag-preview]')).toBeVisible();
  await page.mouse.move(400, 300, { steps: 3 });
  await expect(drag.line).toBeVisible();
  await drag.release();
  await expect(page.locator('[data-table-drag-preview]')).toHaveCount(0);
  await expect.poll(() => host.callsTo('playlist.reorder').length).toBe(1);
  const order = host.callsTo('playlist.reorder')[0]?.['newOrder'];
  expect(Array.isArray(order) ? order.length : 0).toBe(300);
  expect(Array.isArray(order) ? order[1] : 1).not.toBe(1);
  expect(errors).toEqual([]);
});

test('指针贴着可见区的下缘：列表自动往下滚，挪回中间就停，拖动状态一直在', async ({ page }) => {
  const { host, view, row, errors } = await openPlaylist(page, 'Mix', albumTracks('Mix', 60, 5));
  const drag = await dragHandle(page, row('Mix 2'), row('Mix 4'));
  const scroller = view.locator('[data-table-body]').locator('..');
  const box = await scroller.boundingBox();
  if (!box) throw new Error('滚动区没有画出来');
  const top = () => scroller.evaluate((node) => node.scrollTop);
  await page.mouse.move(box.x + 300, box.y + box.height - 6, { steps: 4 });
  await expect.poll(top).toBeGreaterThan(600);
  await expect(page.locator('[data-table-drag-preview]')).toBeVisible();
  await page.mouse.move(box.x + 300, box.y + box.height / 2, { steps: 4 });
  const rested = await top();
  // 固定等待：自动滚动按动画帧推进，等十来帧确认 scrollTop 不再变
  await page.waitForTimeout(200);
  expect(await top()).toBe(rested);
  await drag.release();
  await expect.poll(() => host.callsTo('playlist.reorder').length).toBe(1);
  expect(errors).toEqual([]);
});
