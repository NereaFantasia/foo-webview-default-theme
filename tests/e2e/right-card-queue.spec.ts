import { expect, test, type Page } from '@playwright/test';
import { DEFAULT_QUEUE_ROW_HEIGHT as ROW } from '../../src/playback/queue/queueRowHeight.ts';
import type { PlayerBarStyle } from '../../src/theme/playerBarStyle.ts';
import { hostFailure } from '../fixtures/hostAnswers.ts';
import { installFakeQueue, queueTracks, type FakeQueue } from '../fixtures/fakeQueue.ts';
import type { PageHost } from '../fixtures/pageHost.ts';
import { choosePlayerBar, openPlayer } from '../fixtures/playerPage.ts';
import { pressOn } from '../fixtures/pressOn.ts';
import { makeTrack } from '../fixtures/tracks.ts';
import { CHECK_FAILURE_HEADER } from '../../src/server/onlineAddress.ts';
import { openLargeQueue, queueScroller } from '../fixtures/rightCardPage.ts';

interface QueuePage {
  readonly host: PageHost;
  readonly queue: FakeQueue;
  readonly errors: string[];
}

/** 开好页面，装一份三首的队列，再按 `style` 形态的那枚队列键把右侧卡开到队列页。 */
async function openQueue(
  page: Page,
  options: { style?: PlayerBarStyle; width?: number } = {},
): Promise<QueuePage> {
  if (options.style) await choosePlayerBar(page, options.style);
  const { host, errors } = await openPlayer(page, { width: options.width });
  const queue = installFakeQueue(host, queueTracks('Teardrop', 'Glory Box', 'Accordion'));
  await host.waitForListener('playback:queueChanged');
  await host.emit('playback:queueChanged', { origin: 'user_added', count: 3, contentVersion: '1' });
  await queueKey(page).click();
  await expect(rows(page)).toHaveCount(3);
  return { host, queue, errors };
}

const queueKey = (page: Page) => page.locator('[data-right-card-key="queue"]');
const card = (page: Page) => page.locator('[data-right-card]');
const rows = (page: Page) => page.locator('[data-queue-section="queued"] [data-queue-row]');
const row = (page: Page, title: string) => rows(page).filter({ hasText: title });

test('底栏形态：队列键在导航行，开合停靠的右侧卡，卡开着时键亮着', async ({ page }) => {
  const { errors } = await openQueue(page);
  const key = queueKey(page);
  await expect(page.locator('[data-nav-row] [data-right-card-key="queue"]')).toHaveCount(1);
  await expect(page.locator('[data-player-bar] [data-right-card-key]')).toHaveCount(0);
  await expect(key).toHaveAttribute('aria-pressed', 'true');
  // 卡是滑进来的，停稳以后才在这个位置
  await expect
    .poll(async () => {
      const content = await page.locator('main').boundingBox();
      const panel = await card(page).locator('..').boundingBox();
      if (!content || !panel) return null;
      return [
        Math.round(panel.width),
        Math.round(content.x + content.width) - Math.round(panel.x + panel.width),
      ];
    })
    .toEqual([320, 16]);
  await key.click();
  await expect(card(page)).toHaveCount(0);
  await expect(key).toHaveAttribute('aria-pressed', 'false');
  expect(errors).toEqual([]);
});

test('窄窗：卡是浮层，点外面收起；Esc 收起时焦点回到队列键', async ({ page }) => {
  const { errors } = await openQueue(page, { width: 900 });
  await page.mouse.click(100, 400);
  await expect(card(page)).toHaveCount(0);
  await queueKey(page).click();
  await expect(card(page)).toBeVisible();
  await row(page, 'Glory Box').click();
  await page.keyboard.press('Escape');
  await expect(card(page)).toHaveCount(0);
  await expect(queueKey(page)).toBeFocused();
  expect(errors).toEqual([]);
});

test('Delete 移除选中的几首；Ctrl+Z 按原来的顺序放回，Ctrl+Y 再移除；节头只有标题与首数 @smoke', async ({
  page,
}) => {
  const { queue, errors } = await openQueue(page);
  await expect(page.locator('[data-queue-head="queued"]')).toContainText('3 首');
  await expect(page.locator('[data-queue-head="queued"]').getByRole('button')).toHaveCount(0);
  await row(page, 'Teardrop').click();
  await row(page, 'Accordion').click({ modifiers: ['Control'] });
  await page.keyboard.press('Delete');
  await expect.poll(() => queue.titles()).toEqual(['Glory Box']);
  await expect(rows(page)).toHaveCount(1);
  await expect(row(page, 'Glory Box')).toBeFocused();
  await page.keyboard.press('Control+z');
  await expect.poll(() => queue.titles()).toEqual(['Teardrop', 'Glory Box', 'Accordion']);
  await expect(rows(page)).toHaveCount(3);
  await row(page, 'Glory Box').click();
  await page.keyboard.press('Control+y');
  await expect.poll(() => queue.titles()).toEqual(['Glory Box']);
  expect(errors).toEqual([]);
});

// 位置就是这里要保护的行为：列表不满一屏时，提示不能排在最后一行后面跟着内容走
test('队列页的提示贴在可见范围的底部，列表只有几行时也一样', async ({ page }) => {
  const { host } = await openQueue(page);
  host.answer('queue.remove', hostFailure('INTERNAL_ERROR'));
  await row(page, 'Glory Box').click();
  await page.keyboard.press('Delete');
  const notice = page.locator('[data-queue-notice]');
  await expect(notice).toContainText('播放队列更新失败');
  const [box, view] = [await notice.boundingBox(), await queueScroller(page).boundingBox()];
  if (!box || !view) throw new Error('提示没有布局');
  const gap = view.y + view.height - (box.y + box.height);
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThan(20);
});

// 截没截断要有真实排版才量得到
test('同一行里被截断的艺人名悬停出全文，写全的曲名不出', async ({ page }) => {
  await openLargeQueue(page, 20);
  const line = page
    .locator('[data-queue-section="upnext"] [data-queue-row]')
    .filter({ hasText: '曲目 2' })
    .first();
  await line.getByText('曲目 2', { exact: true }).hover();
  // 停够出提示的时间：断言的是「不出」，没有状态可等
  await page.waitForTimeout(1200);
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await line.getByText('很长的艺人姓名以及合作艺人').first().hover();
  await expect(page.getByRole('tooltip')).toHaveText('很长的艺人姓名以及合作艺人');
});

test('拖动排序：按住一行拖到另一行上半截，松手一次提交 @smoke', async ({ page }) => {
  const { queue, host, errors } = await openQueue(page);
  await row(page, 'Accordion').hover();
  await expect(row(page, 'Accordion').locator('[data-queue-handle]')).toBeVisible();
  await row(page, 'Accordion').locator('[data-queue-handle]').hover();
  const from = await row(page, 'Accordion').locator('[data-queue-handle]').boundingBox();
  const to = await row(page, 'Teardrop').boundingBox();
  if (!from || !to) throw new Error('行没画出来');
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + 8, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => queue.titles()).toEqual(['Accordion', 'Teardrop', 'Glory Box']);
  expect(host.callsTo('queue.setContents')).toHaveLength(1);
  await expect(rows(page).first()).toContainText('Accordion');
  expect(errors).toEqual([]);
});

test('双击立即播放：排在它前面的跳过，它被取走 @smoke', async ({ page }) => {
  const { queue, host, errors } = await openQueue(page);
  await row(page, 'Accordion').dblclick();
  await expect.poll(() => host.callsTo('queue.playNow')).toEqual([{ index: 0 }]);
  await expect.poll(() => queue.titles()).toEqual([]);
  expect(errors).toEqual([]);
});

test('双击打不开的在线曲目：等待时播放键转圈，随后页面提示原因，不交给 fb2k 播放，队列不变', async ({
  page,
}) => {
  const { host, queue } = await openQueue(page);
  const path = 'http://127.0.0.1:57697/music/stream/am/9.m4a?q=320k';
  let answer = () => {};
  const asked = new Promise<void>((resolve) => (answer = resolve));
  await page.route('http://127.0.0.1:57697/**', async (route) => {
    await asked;
    await route.fulfill({
      status: 502,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Expose-Headers': CHECK_FAILURE_HEADER,
        [CHECK_FAILURE_HEADER]: 'unplayable',
      },
    });
  });
  queue.set([...queueTracks('Teardrop'), makeTrack({ path, handle: path })]);
  await host.emit('playback:queueChanged', { origin: 'user_added', count: 2, contentVersion: '2' });
  await row(page, '未知曲目').dblclick();
  const key = row(page, '未知曲目').getByRole('button', { name: /播放/ });
  await expect(key).toHaveAttribute('aria-busy', 'true');
  await expect(row(page, 'Teardrop').getByRole('button', { name: /播放/ })).not.toHaveAttribute(
    'aria-busy',
  );
  answer();
  await expect(page.locator('[data-app-toast="online-refused"]')).toContainText('没有可播放的音源');
  expect(host.callsTo('queue.playNow')).toEqual([]);
  expect(host.callsTo('queue.remove')).toEqual([]);
  await expect(key).not.toHaveAttribute('aria-busy');
  await expect(rows(page)).toHaveCount(2);
});

test('右键菜单：作用于右键的那一行，「移到队首」改顺序', async ({ page }) => {
  const { queue, errors } = await openQueue(page);
  await row(page, 'Accordion').click({ button: 'right' });
  const menu = page.locator('[data-queue-menu="queued"]');
  await expect(menu).toContainText('队列第 3 项');
  await menu.getByRole('menuitem', { name: '移到队首' }).click();
  await expect.poll(() => queue.titles()).toEqual(['Accordion', 'Teardrop', 'Glory Box']);
  expect(errors).toEqual([]);
});

test('菜单开着时左键点另一行：只关菜单，那一行不被选中；右键另一行直接换成它的菜单', async ({
  page,
}) => {
  const { errors } = await openQueue(page);
  const menu = page.locator('[data-queue-menu="queued"]');
  await row(page, 'Accordion').click({ button: 'right' });
  await expect(menu).toContainText('队列第 3 项');
  await pressOn(page, row(page, 'Teardrop'));
  await expect(menu).toHaveCount(0);
  await expect(row(page, 'Teardrop')).not.toHaveAttribute('aria-selected', 'true');
  await expect(row(page, 'Accordion')).toHaveAttribute('aria-selected', 'true');
  await row(page, 'Teardrop').click();
  await expect(row(page, 'Teardrop')).toHaveAttribute('aria-selected', 'true');
  await row(page, 'Accordion').click({ button: 'right' });
  await expect(menu).toContainText('队列第 3 项');
  await pressOn(page, row(page, 'Glory Box'), { button: 'right' });
  await expect(menu).toContainText('队列第 2 项');
  const hideSidebar = page.getByRole('button', { name: '隐藏侧边栏' });
  await pressOn(page, hideSidebar);
  await expect(menu).toHaveCount(0);
  await expect(hideSidebar).toHaveAttribute('aria-expanded', 'true');
  expect(errors).toEqual([]);
});

test('标题栏形态：队列键在导航行，开合同一张卡', async ({ page }) => {
  const { errors } = await openQueue(page, { style: 'titlebar' });
  await expect(page.locator('[data-nav-row] [data-right-card-key="queue"]')).toHaveCount(1);
  await expect(page.locator('header [data-right-card-key]')).toHaveCount(0);
  await queueKey(page).click();
  await expect(card(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('暂停与恢复不改变队列；侧边栏没有队列占位', async ({ page }) => {
  const { host, queue, errors } = await openQueue(page);
  const titles = queue.titles();
  const pause = page.getByRole('button', { name: '暂停', exact: true });
  await host.emit('playback:paused', { paused: true });
  await expect(pause).toHaveCount(0);
  expect(queue.titles()).toEqual(titles);
  await host.emit('playback:paused', { paused: false });
  await expect(pause).not.toHaveCount(0);
  expect(queue.titles()).toEqual(titles);
  await expect(
    page.getByRole('navigation', { name: '侧边栏' }).getByRole('button', { name: /播放队列/ }),
  ).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('滚得快时只画文字，跟不上时改画图案，停下后画出停住处的完整的行', async ({ page }) => {
  const { errors } = await openLargeQueue(page, 3000);
  const upcoming = page.locator('[data-queue-section="upnext"]');
  const drawn = await queueScroller(page).evaluate(async (scroller) => {
    const run = async (step: number) => {
      let slots = Infinity;
      let named = 0;
      for (let frame = 0; frame < 20; frame += 1) {
        scroller.scrollTop += step;
        await new Promise(requestAnimationFrame);
        slots = Math.min(slots, scroller.querySelectorAll('[data-queue-slot]').length);
        const text = scroller.querySelector('[data-text-row]')?.textContent ?? '';
        if (text.includes('曲目')) named += 1;
      }
      return { slots, named };
    };
    return { fast: await run(700), lost: await run(900) };
  });
  expect(drawn.fast.slots).toBeGreaterThan(0);
  expect(drawn.fast.named).toBeGreaterThan(0);
  expect(drawn.lost.slots).toBe(0);
  await expect(upcoming.locator('[data-queue-racing]')).toHaveCount(0);
  const at = Math.floor((20 * (700 + 900)) / ROW) + 10;
  const row = upcoming.locator('[data-kind="upnext"]').filter({ hasText: `曲目 ${at}` });
  await expect(row).toBeInViewport();
  expect(errors).toEqual([]);
});
