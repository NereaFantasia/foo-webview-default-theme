import { QUEUE_LIST_GUID } from '../fixtures/rightCardPage.ts';
import { expect, test, type Page } from '@playwright/test';
import { DEFAULT_QUEUE_ROW_HEIGHT as ROW } from '../../src/playback/queue/queueRowHeight.ts';
import { openLargeQueue, playingAt } from '../fixtures/rightCardPage.ts';
import type { PlayerPage } from '../fixtures/playerPage.ts';
import { makeTrack } from '../fixtures/tracks.ts';
import { installFakeQueue, queueTracks } from '../fixtures/fakeQueue.ts';

const current = (page: Page) => page.locator('[data-queue-current]');
/** 右上角的播放历史键 */
const historyKey = (page: Page) => page.locator('[data-queue-history-key]');
const reviewRows = (page: Page) => page.locator('[data-queue-history] [data-queue-row]');
const card = (page: Page) => page.locator('[data-right-card]');
/** 用键盘打开历史页 */
async function openHistory(page: Page) {
  await historyKey(page).press('Enter');
  await expect(page.locator('[data-queue-history]')).toBeVisible();
}
const back = (page: Page) => card(page).getByRole('button', { name: '后退', exact: true }).click();
const queueTrack = (index: number) =>
  makeTrack({ path: `file://E:/Music/queue/${index}.flac`, title: `曲目 ${index}` });

async function advance(player: PlayerPage, index: number) {
  player.state.track = queueTrack(index);
  player.host.answer('playback.getCurrentTrackIndex', {
    playlistGuid: QUEUE_LIST_GUID,
    success: true,
    found: true,
    playlist: 0,
    index,
  });
  await player.host.emit('playback:trackChanged', playingAt(player.state.track, index));
}

async function seed(page: Page) {
  const player = await openLargeQueue(page, 30);
  for (let i = 1; i <= 7; i++) {
    await advance(player, i);
    await expect(current(page)).toContainText(`曲目 ${i}`);
    await expect(
      page.locator('[data-queue-section="upnext"] [data-queue-row]').first(),
    ).toContainText(`曲目 ${i + 1}`);
  }
  return player;
}

test('点右上角的键打开播放历史：最近的在最上面，返回后队列回到置顶', async ({ page }) => {
  const player = await seed(page);
  const home = await current(page).boundingBox();
  await current(page).hover();
  await page.mouse.wheel(0, -96);
  await historyKey(page).click();
  await expect(page.locator('[data-queue-page]')).toHaveCount(0);
  await expect(reviewRows(page).first()).toContainText('曲目 6');
  await expect(page.locator('[data-queue-history-day]').first()).toHaveText('今天');
  await expect(reviewRows(page).filter({ hasText: /曲目 7/ })).toHaveCount(0);
  await back(page);
  await expect(current(page)).toContainText('曲目 7');
  await expect.poll(() => current(page).boundingBox()).toEqual(home);
  expect(player.errors).toEqual([]);
});

test('历史页用键盘浏览与重播，← 返回队列；长历史只挂载附近的行', async ({ page }) => {
  const player = await openLargeQueue(page, 200);
  for (let index = 1; index <= 90; index++) await advance(player, index);
  await openHistory(page);
  await expect(reviewRows(page).first()).toContainText('曲目 89');
  expect(await reviewRows(page).count()).toBeLessThan(80);
  await reviewRows(page).first().click();
  await page.keyboard.press('End');
  await expect(reviewRows(page).last()).toBeFocused();
  expect(await reviewRows(page).count()).toBeLessThan(80);
  await page.keyboard.press('Home');
  await expect(reviewRows(page).first()).toBeFocused();
  await expect(reviewRows(page).first()).toContainText('曲目 89');
  await expect(page.locator('[data-queue-history-day]')).toBeInViewport();
  player.host.answer('queue.insertNext', {
    success: true,
    insertedCount: 1,
    movedCount: 0,
    invalidCount: 0,
    queueCount: 1,
    contentVersion: '1',
  });
  player.host.answer('queue.playNow', {
    success: true,
    playedIndex: 0,
    queueCount: 0,
    contentVersion: '1',
  });
  await page.keyboard.press('Enter');
  await expect
    .poll(() => player.host.callsTo('queue.insertNext').at(-1)?.paths)
    .toEqual([queueTrack(89).handle]);
  await page.keyboard.press('ArrowLeft');
  await expect(current(page)).toContainText('曲目 90');
  expect(player.errors).toEqual([]);
});

test('右侧卡收到最窄时，历史页的查找框整个在卡内', async ({ page }) => {
  await openLargeQueue(page, 30);
  const handle = page.getByRole('separator', { name: '调整面板宽度' });
  await handle.focus();
  // 每按一次收窄一步，到下限为止
  for (let i = 0; i < 12; i++) await handle.press('ArrowRight');
  await expect(handle).toHaveAttribute('aria-valuenow', '280');
  await openHistory(page);
  await card(page).getByRole('button', { name: '查找曲目' }).click();
  const find = card(page).locator('.fui-SearchBox');
  // 被测的就是几何：框的右端超出卡的部分会被裁掉
  await expect
    .poll(async () => {
      const [box, outer] = [await find.boundingBox(), await card(page).boundingBox()];
      return box && outer ? outer.x + outer.width - (box.x + box.width) : -1;
    })
    .toBeGreaterThan(0);
});

test('历史页查找只列匹配的，Esc 先清空、再收起查找框；多选后菜单作用于选中的几首', async ({
  page,
}) => {
  const player = await openLargeQueue(page, 200);
  for (let index = 1; index <= 30; index++) await advance(player, index);
  await openHistory(page);
  const find = card(page).getByRole('searchbox', { name: '查找曲目' });
  const findKey = card(page).getByRole('button', { name: '查找曲目' });
  const scroller = page.locator('[data-queue-history]').locator('..');
  await scroller.evaluate((box) => {
    box.scrollTop = 400;
  });
  await findKey.click();
  await expect(find).toBeFocused();
  await find.fill('曲目 9');
  // 9、19 与 29
  await expect(card(page)).toContainText('3 首');
  await expect(reviewRows(page)).toHaveCount(3);
  await expect.poll(() => scroller.evaluate((box) => box.scrollTop)).toBe(0);
  await find.fill('没有这一首');
  await expect(page.locator('[data-queue-history]')).toContainText('没有匹配的曲目');
  await find.press('Escape');
  await expect(find).toHaveValue('');
  await expect(reviewRows(page).first()).toContainText('曲目 29');
  await find.press('Escape');
  await expect(find).toHaveCount(0);
  await expect(findKey).toBeFocused();

  const selected = page.locator('[data-queue-history] [data-selected]');
  await reviewRows(page).nth(0).click();
  await reviewRows(page)
    .nth(2)
    .click({ modifiers: ['Shift'] });
  await expect(selected).toHaveCount(3);
  await reviewRows(page)
    .nth(1)
    .click({ modifiers: ['Control'] });
  await expect(selected).toHaveCount(2);
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');
  await expect(selected).toHaveCount(3);
  await reviewRows(page).nth(0).click();
  await reviewRows(page)
    .nth(2)
    .click({ modifiers: ['Control'] });
  await reviewRows(page).nth(2).click({ button: 'right' });
  const menu = page.locator('[data-queue-menu="review"]');
  await expect(menu).toContainText('2');
  await menu.getByRole('menuitem', { name: '下一首播放' }).click();
  await expect
    .poll(() => player.host.callsTo('queue.insertNext').at(-1)?.paths)
    .toEqual([queueTrack(29).handle, queueTrack(27).handle]);
  expect(player.errors).toEqual([]);
});

// 日期粘住时的位置是被测行为
test('日期粘在历史的上缘，被下一天的推走；键盘移到的行不被它盖住', async ({ page }) => {
  const days = ['2026-12-23T12:00:00', '2026-12-24T12:00:00', '2026-12-25T12:00:00'];
  // 页面启动时就取了时钟，要在打开之前换上
  await page.clock.setFixedTime(new Date(days[0] ?? ''));
  const player = await openLargeQueue(page, 200);
  for (const [day, time] of days.entries()) {
    await page.clock.setFixedTime(new Date(time));
    for (let index = 1; index <= 20; index++) await advance(player, day * 20 + index);
  }
  await openHistory(page);
  const scroller = page.locator('[data-queue-history]').locator('..');
  const heads = page.locator('[data-queue-history-day]');
  /** 各个日期的上缘离滚动区上缘多远，已经滚出去的不算 */
  const places = () =>
    scroller.evaluate((box) =>
      [...box.querySelectorAll('[data-queue-history-day]')]
        .map((head) => [
          head.textContent,
          Math.round(head.getBoundingClientRect().top - box.getBoundingClientRect().top),
        ])
        .filter(([, top]) => Number(top) >= 0),
    );
  await expect(heads.first()).toHaveText('今天');
  const [, second] = await places();
  await scroller.evaluate((box, row) => {
    box.scrollTop = row * 5;
  }, ROW);
  expect((await places())[0]).toEqual(['今天', 0]);
  // 下一天的日期到了上缘，换成它停在那里
  await scroller.evaluate(
    (box, top) => {
      box.scrollTop = top;
    },
    Number(second?.[1]) + ROW * 2,
  );
  await expect.poll(places).toContainEqual(['昨天', 0]);

  await reviewRows(page).filter({ hasText: '曲目 35' }).click();
  for (let step = 0; step < 6; step++) await page.keyboard.press('ArrowUp');
  const focused = reviewRows(page).filter({ hasText: '曲目 41' });
  await expect(focused).toBeFocused();
  const clear = await focused.evaluate((row) => {
    const head = [...document.querySelectorAll('[data-queue-history-day]')]
      .map((day) => day.getBoundingClientRect())
      .filter((day) => day.bottom <= row.getBoundingClientRect().bottom);
    return head.every((day) => day.bottom <= row.getBoundingClientRect().top + 1);
  });
  expect(clear).toBe(true);
  expect(player.errors).toEqual([]);
});

test('历史停在顶上时跟着露出新的一首，往下翻过时正在读的行不移位；重播的那首移出', async ({
  page,
}) => {
  const player = await openLargeQueue(page, 200);
  for (let index = 1; index <= 40; index++) await advance(player, index);
  await openHistory(page);
  await expect(reviewRows(page).first()).toContainText('曲目 39');
  await advance(player, 41);
  await expect(reviewRows(page).first()).toContainText('曲目 40');
  const scroller = page.locator('[data-queue-history]').locator('..');
  await scroller.evaluate((box, row) => {
    box.scrollTop = row * 10;
  }, ROW);
  const row = reviewRows(page).filter({ hasText: '曲目 28' });
  await expect(row).toBeInViewport();
  const top = Math.round((await row.boundingBox())?.y ?? 0);
  await advance(player, 42);
  await expect.poll(() => scroller.evaluate((box) => box.scrollTop)).toBe(ROW * 11);
  expect(Math.round((await row.boundingBox())?.y ?? 0)).toBe(top);
  await advance(player, 28);
  await expect(row).toHaveCount(0);
  expect(player.errors).toEqual([]);
});

test('跳播只记实际播放，插播队列删空不增加历史', async ({ page }) => {
  const player = await openLargeQueue(page, 30);
  player.host.answer('playlist.playTrack', async (params) => {
    await advance(player, Number(params['index']));
    return { success: true };
  });
  await page
    .locator('[data-queue-section="upnext"] [data-queue-row]')
    .filter({ hasText: /^曲目 5/ })
    .dblclick();
  await expect(current(page)).toContainText('曲目 5');
  await openHistory(page);
  await expect(reviewRows(page).first()).toContainText('曲目 0');
  for (let index = 1; index <= 4; index++)
    await expect(reviewRows(page).filter({ hasText: `曲目 ${index}` })).toHaveCount(0);
  const before = await reviewRows(page).count();
  await back(page);
  const queue = installFakeQueue(player.host, queueTracks('手动一', '手动二'));
  await player.host.emit('playback:queueChanged', {
    origin: 'user_added',
    count: 2,
    contentVersion: '1',
  });
  const queued = page.locator('[data-queue-section="queued"] [data-queue-row]');
  await queued.first().click();
  await queued.last().click({ modifiers: ['Control'] });
  await page.keyboard.press('Delete');
  await expect.poll(() => queue.titles()).toEqual([]);
  await openHistory(page);
  await expect(reviewRows(page)).toHaveCount(before);
  expect(player.errors).toEqual([]);
});

test('循环时「接下来」只列这一轮还剩的曲目，到末尾就停，最后一首在播时这一段不出', async ({
  page,
}) => {
  const player = await openLargeQueue(page, 12);
  await advance(player, 9);
  player.state.order = 1;
  await player.host.emit('playback:orderChanged', { order: 1, orderIndex: 1 });
  const section = page.locator('[data-queue-section="upnext"]');
  const upcoming = section.locator('[data-queue-row]');
  await expect(upcoming).toHaveCount(3);
  await expect(section.locator('[data-queue-head="upnext"]')).toContainText('3 首');
  await upcoming.first().click();
  await page.keyboard.press('End');
  await expect(upcoming.last()).toBeFocused();
  await expect(upcoming.last()).toContainText('曲目 12');
  await expect(upcoming.filter({ hasText: /^曲目 0/ })).toHaveCount(0);
  await advance(player, 0);
  await advance(player, 12);
  await expect(section).toHaveCount(0);
  expect(player.errors).toEqual([]);
});

test('播放来源第 N 首后从第 N+1 首列起，手动插播不改变它，多选仍按实际曲目执行', async ({
  page,
}) => {
  const player = await openLargeQueue(page, 1000);
  await advance(player, 499);
  const upcoming = page.locator('[data-kind="upnext"]');
  await expect(upcoming.first()).toContainText('曲目 500');
  await upcoming.first().click();
  await page.keyboard.press('ArrowDown');
  await expect(upcoming.nth(1)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => player.host.callsTo('playlist.playTrack').at(-1)?.index).toBe(501);
  const queue = installFakeQueue(player.host, queueTracks('手动一', '手动二'), [
    queueTrack(500),
    queueTrack(501),
  ]);
  await player.host.emit('playback:queueChanged', {
    origin: 'user_added',
    count: 2,
    contentVersion: '1',
  });
  await expect(page.locator('[data-kind="queued"]').first()).toContainText('手动一');
  await expect(upcoming.first()).toContainText('曲目 500');
  await upcoming.first().click();
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('ContextMenu');
  const menu = page.locator('[data-queue-menu="upnext"]');
  await expect(menu).toContainText('已选 2 首');
  await menu.getByRole('menuitem', { name: '下一首播放', exact: true }).click();
  await expect.poll(() => queue.titles()).toEqual(['曲目 500', '曲目 501', '手动一', '手动二']);
  await expect(upcoming.first()).toContainText('曲目 500');
  expect(player.errors).toEqual([]);
});

test('正在播的这一行悬停出评分与更多操作，换曲后旧菜单失效', async ({ page }) => {
  const player = await openLargeQueue(page, 30);
  player.host.answer('rating.set', (params) => ({
    success: true,
    path: String(params['path']),
    rating: Number(params['rating']),
    storage: 'file',
  }));
  const queue = installFakeQueue(player.host, [], [queueTrack(0)]);
  await current(page).hover();
  const stars = current(page).locator('[data-queue-rating]');
  await expect(stars).toBeVisible();
  await stars.getByRole('radio', { name: '3', exact: true }).click();
  await expect(stars.getByRole('radio', { name: '3', exact: true })).toBeChecked();
  await expect
    .poll(() => player.host.callsTo('rating.set').at(-1))
    .toEqual({ path: queueTrack(0).path, rating: 3, cueIndex: 0 });
  await current(page).getByRole('button', { name: '更多', exact: true }).click();
  const menu = page.locator('[data-queue-menu="current"]');
  await expect(menu).toContainText('曲目 0');
  await expect(menu).toContainText('正在播放');
  await menu.getByRole('menuitem', { name: '加入队列', exact: true }).click();
  await expect.poll(() => queue.titles()).toEqual(['曲目 0']);
  await current(page).getByText('曲目 0', { exact: true }).click({ button: 'right' });
  await expect(page.locator('[data-queue-menu="current"]')).toBeVisible();
  await advance(player, 1);
  await expect(page.locator('[data-queue-menu="current"]')).toHaveCount(0);
  expect(player.errors).toEqual([]);
});
