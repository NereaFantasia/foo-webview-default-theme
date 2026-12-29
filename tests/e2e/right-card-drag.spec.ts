import { expect, test, type Page } from '@playwright/test';
import { DEFAULT_QUEUE_ROW_HEIGHT as ROW } from '../../src/playback/queue/queueRowHeight.ts';
import { LIBRARY_VIEW_PLAYLIST } from '../../src/playback/libraryView.ts';
import { installFakeQueue, queueTracks } from '../fixtures/fakeQueue.ts';
import { openPlayer } from '../fixtures/playerPage.ts';
import { openLargeQueue, queueScroller } from '../fixtures/rightCardPage.ts';

async function openQueue(page: Page, count = 80, upcoming = false) {
  const { host, errors } = upcoming ? await openLargeQueue(page, 8) : await openPlayer(page);
  const names = Array.from({ length: count }, (_, i) => `待播 ${i + 1}`);
  const queue = installFakeQueue(host, queueTracks(...names));
  await host.waitForListener('playback:queueChanged');
  await host.emit('playback:queueChanged', {
    origin: 'user_added',
    count: names.length,
    contentVersion: '1',
  });
  if (!upcoming) await page.locator('[data-right-card-key="queue"]').click();
  await expect(queuedRows(page)).toHaveCount(count);
  return { host, errors, queue, names };
}

const queuedRows = (page: Page) => page.locator('[data-queue-section="queued"] [data-queue-row]');
/** 「已加入队列」那张列表：拖动中落点让出一行空位时带 `data-drop-gap` */
const queuedList = (page: Page) => page.locator('[data-queue-section="queued"] [role="listbox"]');

test('长队列拖到下缘后指针不动仍持续滚动，松手按可见落点重排并停止滚动', async ({ page }) => {
  const { queue, errors } = await openQueue(page);
  const scroller = queueScroller(page);
  const first = page.locator('[data-queue-section="queued"] [data-queue-row]').first();
  const handle = first.locator('[data-queue-handle]');
  await first.hover();
  await expect(handle).toBeVisible();
  await handle.hover();
  const start = await handle.boundingBox();
  const bounds = await scroller.boundingBox();
  if (!start || !bounds) throw new Error('队列不可见');
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(start.x + start.width / 2, bounds.y + bounds.height - 4, { steps: 8 });
  await expect.poll(() => scroller.evaluate((node) => node.scrollTop)).toBeGreaterThan(450);
  await page.mouse.move(start.x + start.width / 2, bounds.y + bounds.height / 2);
  const beforeKey = await page
    .locator('[data-queue-section="queued"] [data-queue-row]')
    .evaluateAll(
      (nodes, y) =>
        nodes
          .find(
            (node) =>
              !node.hasAttribute('data-lifted') &&
              node.getBoundingClientRect().top + node.getBoundingClientRect().height / 2 > y,
          )
          ?.getAttribute('data-queue-row'),
      bounds.y + bounds.height / 2,
    );
  await page.mouse.up();
  await expect.poll(() => queue.titles().indexOf('待播 1')).toBeGreaterThan(5);
  const after = queue.titles();
  const moved = after.indexOf('待播 1');
  const next = queue.items[moved + 1];
  expect(next && `${next.track.handle}#0`).toBe(beforeKey);
  const stoppedAt = await scroller.evaluate((node) => node.scrollTop);
  await page.waitForTimeout(180);
  expect(await scroller.evaluate((node) => node.scrollTop)).toBe(stoppedAt);
  await expect(page.locator('[data-lifted]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('拖到上缘能返回前段，Esc 取消后保持原队列且不再自动滚动', async ({ page }) => {
  const { queue, names, errors } = await openQueue(page);
  const scroller = queueScroller(page);
  await scroller.evaluate((node) => {
    node.scrollTop = 1600;
  });
  const target = page
    .locator('[data-queue-section="queued"] [data-queue-row]')
    .filter({ hasText: '待播 35' });
  const handle = target.locator('[data-queue-handle]');
  await target.hover();
  await expect(handle).toBeVisible();
  await handle.hover();
  const start = await handle.boundingBox();
  const bounds = await scroller.boundingBox();
  if (!start || !bounds) throw new Error('队列不可见');
  const before = await scroller.evaluate((node) => node.scrollTop);
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(start.x + start.width / 2, bounds.y + 3, { steps: 8 });
  await expect.poll(() => scroller.evaluate((node) => node.scrollTop)).toBeLessThan(before - 300);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.locator('[data-lifted]')).toHaveCount(0);
  const stoppedAt = await scroller.evaluate((node) => node.scrollTop);
  await page.waitForTimeout(180);
  expect(await scroller.evaluate((node) => node.scrollTop)).toBe(stoppedAt);
  expect(queue.titles()).toEqual(names);
  expect(errors).toEqual([]);
});

for (const colorScheme of ['dark', 'light'] as const) {
  test(`${colorScheme}：悬停时出手柄，完整行副本保留抓取偏移并随横纵移动`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    const { queue, host, errors } = await openQueue(page, 3);
    const target = queuedRows(page).nth(2);
    const handle = target.locator('[data-queue-handle]');
    await expect(handle).toBeHidden();
    await target.hover();
    await expect(handle).toBeVisible();
    const box = await target.boundingBox();
    if (!box) throw new Error('队列行不可见');
    await page.mouse.move(box.x + 90, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(box.x + 42, box.y - 45, { steps: 4 });
    const preview = page.locator('[data-queue-drag-preview]');
    await expect(preview).toBeVisible();
    await expect(preview).toContainText(['待播 3', 'Nujabes'].join(''));
    await expect(preview.locator('button, a, [tabindex], [data-queue-row]')).toHaveCount(0);
    const lifted = await preview.boundingBox();
    if (!lifted) throw new Error('拖动副本不可见');
    expect(lifted.x).toBeCloseTo(box.x - 48, 0);
    expect(lifted.y).toBeCloseTo(box.y - 55, 0);
    expect(lifted.width).toBeCloseTo(box.width, 0);
    expect(lifted.height).toBe(ROW);
    expect(host.callsTo('queue.setContents')).toHaveLength(0);
    await page.mouse.up();
    await expect(preview).toHaveCount(0);
    await expect.poll(() => queue.titles()).toEqual(['待播 1', '待播 3', '待播 2']);
    expect(host.callsTo('queue.setContents')).toHaveLength(1);
    expect(errors).toEqual([]);
  });
}

for (const destination of ['卡片外', '接下来'] as const) {
  test(`拖到${destination}收起落点空位，松手取消排序`, async ({ page }) => {
    const { queue, names, host, errors } = await openQueue(page, 3, true);
    const target = queuedRows(page).first();
    const upcoming = page.locator('[data-kind="upnext"]').first();
    await expect(upcoming).toBeVisible();
    await target.hover();
    const box = await target.boundingBox();
    const nextBox = await upcoming.boundingBox();
    if (!box || !nextBox) throw new Error('队列或接下来不可见');
    await page.mouse.move(box.x + 90, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(box.x + 90, box.y + 110, { steps: 3 });
    await expect(queuedList(page)).toHaveAttribute('data-drop-gap', 'open');
    await page.mouse.move(destination === '卡片外' ? box.x - 40 : nextBox.x + 90, nextBox.y + 10, {
      steps: 3,
    });
    await expect(queuedList(page)).not.toHaveAttribute('data-drop-gap');
    await expect(page.locator('[data-queue-drag-preview]')).toBeVisible();
    await page.mouse.up();
    await expect(page.locator('[data-queue-drag-preview], [data-lifted]')).toHaveCount(0);
    await page.waitForTimeout(120);
    expect(host.callsTo('queue.setContents')).toHaveLength(0);
    expect(queue.titles()).toEqual(names);
    expect(errors).toEqual([]);
  });
}

test('这一段的下沿露在视口里时拖动，指针不靠边就不滚，视口不被拉到下沿', async ({ page }) => {
  const { errors } = await openQueue(page, 80, true);
  const scroller = queueScroller(page);
  const bounds = await scroller.boundingBox();
  const list = await queuedList(page).boundingBox();
  if (!bounds || !list) throw new Error('队列不可见');
  // 「已加入队列」的下沿停在视口中部，下面接着「接下来」
  await scroller.evaluate(
    (node, by) => {
      node.scrollTop += by;
    },
    list.y + list.height - (bounds.y + bounds.height / 2),
  );
  const before = await scroller.evaluate((node) => node.scrollTop);
  const row = queuedRows(page).filter({ hasText: '待播 78' });
  const box = await row.boundingBox();
  if (!box) throw new Error('行不可见');
  await page.mouse.move(box.x + 90, box.y + 24);
  await page.mouse.down();
  await page.mouse.move(box.x + 90, box.y + 24 + 30, { steps: 6 });
  await expect(page.locator('[data-lifted]')).not.toHaveCount(0);
  // 自动滚动按帧推进：等两帧再读
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  expect(await scroller.evaluate((node) => node.scrollTop)).toBe(before);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(errors).toEqual([]);
});

// 让位的几何是被测行为：末行下移一行后仍在「接下来」这一段里，不被这一段的裁剪切掉
test('「接下来」下面还有空白时拖动让位，末行下移一行后仍看得见', async ({ page }) => {
  const { errors } = await openLargeQueue(page, 3, 0, LIBRARY_VIEW_PLAYLIST);
  const rows = page.locator('[data-queue-section="upnext"] [data-queue-row]');
  await expect(rows).toHaveCount(3);
  const last = rows.filter({ hasText: '曲目 3' });
  await expect(last).toBeInViewport();
  await rows.first().click({ trial: true });
  const box = await rows.first().boundingBox();
  if (!box) throw new Error('接下来不可见');
  await page.mouse.move(box.x + 90, box.y + 24);
  await page.mouse.down();
  await page.mouse.move(box.x + 90, box.y + 24 + ROW * 1.2, { steps: 6 });
  await expect
    .poll(() => last.locator('..').evaluate((node) => getComputedStyle(node).translate))
    .toBe(`0px ${ROW}px`);
  await expect(last).toBeInViewport({ ratio: 0.9 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(errors).toEqual([]);
});

// 让位的几何是被测行为：落点及之后的行下移一行
test('拖动中落点让出一行空位，后面的行下移一行；落点在自己原位时不让位；松手后按新顺序排好、空位撤掉', async ({
  page,
}) => {
  const { queue, errors } = await openQueue(page, 5);
  const rows = queuedRows(page);
  // 右侧卡滑入途中量到的位置在窗口外；试点击只等这一行停稳
  await rows.first().click({ trial: true });
  const box = await rows.first().boundingBox();
  if (!box) throw new Error('队列不可见');
  await page.mouse.move(box.x + 90, box.y + 24);
  await page.mouse.down();
  // 刚提起、落点还在自己原位的下沿：松手顺序不变，不让位
  await page.mouse.move(box.x + 90, box.y + 24 + 20, { steps: 3 });
  await expect(page.locator('[data-lifted]')).toHaveCount(1);
  await expect(queuedList(page)).not.toHaveAttribute('data-drop-gap');
  await page.mouse.move(box.x + 90, box.y + 24 + ROW * 2.7, { steps: 6 });
  await expect(queuedList(page)).toHaveAttribute('data-drop-gap', 'open');
  const shifts = () =>
    rows.evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).translate));
  await expect.poll(shifts).toEqual(['0px', '0px', ...Array(3).fill(`0px ${ROW}px`)]);
  await page.mouse.up();
  await expect
    .poll(() => queue.titles())
    .toEqual(['待播 2', '待播 1', '待播 3', '待播 4', '待播 5']);
  await expect(queuedList(page)).not.toHaveAttribute('data-drop-gap');
  expect(errors).toEqual([]);
});

test('指针离开后回到队列可继续拖动，多选按原顺序一起提交', async ({ page }) => {
  const { queue, host, errors } = await openQueue(page, 5);
  await queuedRows(page)
    .nth(1)
    .click({ position: { x: 90, y: 10 } });
  await queuedRows(page)
    .nth(3)
    .click({ modifiers: ['Control'], position: { x: 90, y: 10 } });
  await queuedRows(page).first().scrollIntoViewIfNeeded();
  const target = queuedRows(page).nth(1);
  await target.hover();
  const box = await target.boundingBox();
  const first = await queuedRows(page).first().boundingBox();
  if (!box || !first) throw new Error('队列不可见');
  await page.mouse.move(box.x + 90, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x - 40, box.y + 60, { steps: 3 });
  await expect(page.locator('[data-lifted]')).toHaveCount(2);
  await expect(queuedList(page)).not.toHaveAttribute('data-drop-gap');
  await page.mouse.move(first.x + 90, first.y + 4, { steps: 3 });
  await expect(queuedList(page)).toHaveAttribute('data-drop-gap', 'open');
  expect(host.callsTo('queue.setContents')).toHaveLength(0);
  await page.mouse.up();
  await expect
    .poll(() => queue.titles())
    .toEqual(['待播 2', '待播 4', '待播 1', '待播 3', '待播 5']);
  expect(host.callsTo('queue.setContents')).toHaveLength(1);
  expect(errors).toEqual([]);
});
