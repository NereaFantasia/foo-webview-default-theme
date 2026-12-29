import { expect, test } from '@playwright/test';
import { DEFAULT_QUEUE_ROW_HEIGHT as ROW } from '../../src/playback/queue/queueRowHeight.ts';
import { openLargeQueue, openRightCardPage, queueScroller } from '../fixtures/rightCardPage.ts';

test('快速跨屏滚动持续覆盖视口，不随整个长列表离屏', async ({ page }) => {
  const { errors } = await openLargeQueue(page, 120000, 40);
  const result = await queueScroller(page).evaluate(async (box, height) => {
    const samples: { covered: boolean; slots: number; scroll: number }[] = [];
    for (let i = 0; i < 32; i++) {
      box.scrollTop = height * (i % 2 === 0 ? i * 270 : (i + 1) * 340);
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const frame = box.getBoundingClientRect();
      const slots = [...box.querySelectorAll<HTMLElement>('[data-queue-slot]')];
      const top = Math.max(
        frame.top + 50,
        (box.querySelector('[data-queue-virtual-list]')?.getBoundingClientRect().top ?? 0) + 1,
      );
      const bottom = frame.bottom - 2;
      // 滚动过快时不画行，列表自己画占位图案，由它盖住视口
      const racing = box.querySelector('[data-queue-racing]');
      const painted = racing !== null && getComputedStyle(racing).backgroundImage !== 'none';
      const bounds = (painted ? [racing] : slots).map((cover) => cover.getBoundingClientRect());
      samples.push({
        covered:
          bounds.some((rect) => rect.top <= top && rect.bottom > top) &&
          bounds.some((rect) => rect.top < bottom && rect.bottom >= bottom),
        slots: slots.length,
        scroll: box.scrollTop,
      });
    }
    return samples;
  }, ROW);
  expect(result.filter((sample) => !sample.covered)).toEqual([]);
  expect(Math.max(...result.map((sample) => sample.slots))).toBeLessThan(80);
  await expect(page.locator('[data-queue-slot] [data-queue-row]').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('长标题与窄卡：两行字在 ⋯ 前面截断，不撑宽这一行', async ({ page }) => {
  const { errors } = await openLargeQueue(page);
  await queueScroller(page).evaluate((box) => {
    box.scrollTop = box.scrollHeight;
  });
  const last = page.locator('[data-queue-row]').filter({ hasText: '曲目 120000' });
  await expect(last).toBeVisible();
  const measure = async () => {
    // ⋯ 只在悬停时出现，两行字要在它前面截断
    await last.hover();
    return last.evaluate((row) => {
      const more = row.lastElementChild;
      const lines = [...(more?.previousElementSibling?.children ?? [])];
      const limit = more?.getBoundingClientRect().left ?? 0;
      return {
        lines: lines.length,
        titleFits: lines.every((line) => line.getBoundingClientRect().right <= limit),
        fits: row.scrollWidth <= row.clientWidth,
      };
    });
  };
  expect(await measure()).toEqual({ lines: 2, titleFits: true, fits: true });
  await page.setViewportSize({ width: 390, height: 760 });
  // 窄窗里右侧卡改成盖在页面上的浮层，点队列键打开
  await openRightCardPage(page, 'queue');
  await expect(page.locator('[data-form="overlay"] [data-right-card]')).toBeVisible();
  // 停靠形态的队列退场后再量
  await expect(page.locator('[data-queue-page]')).toHaveCount(1);
  await queueScroller(page).evaluate((box) => {
    box.scrollTop = box.scrollHeight;
  });
  await expect(last).toBeVisible();
  expect(await measure()).toEqual({ lines: 2, titleFits: true, fits: true });
  expect(errors).toEqual([]);
});

test('End 直接到末尾且取得焦点，Home 能返回', async ({ page }) => {
  const { errors } = await openLargeQueue(page, 5000, 20);
  await page
    .locator('[data-queue-row]')
    .filter({ hasText: /^曲目 1/ })
    .first()
    .click();
  await page.keyboard.press('End');
  const last = page.locator('[data-queue-row]').filter({ hasText: '曲目 5000' });
  await expect(last).toBeFocused();
  await page.keyboard.press('Home');
  await expect(page.locator('[data-kind="upnext"]').first()).toBeFocused();
  expect(errors).toEqual([]);
});
