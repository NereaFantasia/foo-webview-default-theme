import { expect, test, type Page } from '@playwright/test';
import { READY_TIMEOUT_MS } from '../../src/host/waitForHost.ts';

// 没有宿主时语言停在浏览器那一档：等宿主超时之后，文案仍随浏览器语言走。
/** 打开页面，界面出来后把时间拨过等宿主的上限。 */
async function openWithoutHost(page: Page): Promise<void> {
  await page.clock.install();
  await page.goto('/');
  await expect(page.locator('[data-nav-row]')).toBeVisible({ timeout: 15_000 });
  await page.clock.fastForward(READY_TIMEOUT_MS + 1000);
}

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

test('浏览器是中文时界面用中文', async ({ page }) => {
  const errors = collectErrors(page);
  await openWithoutHost(page);
  await expect(page.getByRole('navigation', { name: '侧边栏' }).getByText('媒体库')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
  expect(errors).toEqual([]);
});

test.describe('浏览器是英文', () => {
  test.use({ locale: 'en-US' });

  test('界面用英文', async ({ page }) => {
    const errors = collectErrors(page);
    await openWithoutHost(page);
    await expect(
      page.getByRole('navigation', { name: 'Sidebar' }).getByText('Library'),
    ).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    expect(errors).toEqual([]);
  });
});
