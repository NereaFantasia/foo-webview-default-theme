import { expect, test } from '@playwright/test';
import { openPlayer, PLAYING_TRACK } from '../fixtures/playerPage.ts';

const IMMERSIVE_MODULE = '**/src/app/ImmersivePage.tsx*';
const ENTRY = '[data-player-bar] [data-player-key="cover"]';

test('沉浸页空闲时预载，打开时复用未完成的请求，返回后焦点回到入口', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let requests = 0;
  await page.route(IMMERSIVE_MODULE, async (route) => {
    requests += 1;
    await held;
    await route.continue();
  });
  try {
    const { errors } = await openPlayer(page);
    await expect.poll(() => requests).toBe(1);
    await expect(page.locator('[data-page="albums"]')).toBeVisible();
    await expect(page.locator('[data-page-loading], [data-immersive-view]')).toHaveCount(0);
    const entry = page.locator(ENTRY);
    await entry.click();
    // 等待模块时将指针移出入口，避免悬停提示遮挡页面
    await page.mouse.move(0, 0);
    await expect(page.getByRole('progressbar', { name: '正在加载页面…' })).toBeVisible();
    await expect.poll(() => requests).toBe(1);
    release();
    const view = page.getByRole('region', { name: '正在播放' });
    await expect(view).toBeVisible();
    await expect(view.locator('[data-field="title"]')).toHaveText(PLAYING_TRACK.title);
    await expect(view).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(view).toHaveCount(0);
    await expect(entry).toBeFocused();
    await entry.click();
    await expect(view).toBeVisible();
    expect(requests).toBe(1);
    expect(errors).toEqual([]);
  } finally {
    release();
  }
});

test('预载完成后首次进入直接显示沉浸页，不闪现加载提示', async ({ page }) => {
  const response = page.waitForResponse(IMMERSIVE_MODULE);
  const { errors } = await openPlayer(page);
  // 请求已由页面发出。等待同一模块及其依赖全部求值后，再观察首次进入时显示的内容
  const source = (await response).url();
  await page.evaluate(async (url) => {
    await import(url);
  }, source);
  const view = page.getByRole('region', { name: '正在播放' });
  await expect(view).toHaveCount(0);
  const first = await page.locator(ENTRY).evaluate((button) => {
    if (!(button instanceof HTMLButtonElement)) throw new Error('缺少播放栏入口');
    return new Promise<string>((resolve) => {
      new MutationObserver((_, observer) => {
        const surface = document.querySelector('[data-page-loading], [data-immersive-view]');
        if (!surface) return;
        observer.disconnect();
        resolve(surface.hasAttribute('data-immersive-view') ? 'view' : 'loading');
      }).observe(document, { childList: true, subtree: true });
      button.click();
    });
  });
  expect(first).toBe('view');
  await expect(view).toBeFocused();
  expect(errors).toEqual([]);
});

test('等待时 Esc 返回，迟到的模块不会挂上页面或抢走焦点', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.install();
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(IMMERSIVE_MODULE, async (route) => {
    await held;
    await route.continue();
  });
  try {
    const { errors } = await openPlayer(page);
    const entry = page.locator(ENTRY);
    // 让 Esc 落在历史已切换、加载提示尚未出现的间隔内
    await page.clock.pauseAt(Date.now() + 1000);
    await entry.press('Enter');
    await expect(page.locator('[data-nav="back"]')).toBeEnabled();
    await expect(page.locator('[data-page-loading]')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-nav="forward"]')).toBeEnabled();
    await page.clock.resume();
    const response = page.waitForResponse((value) =>
      value.url().includes('/app/ImmersivePage.tsx'),
    );
    release();
    await response;
    const view = page.getByRole('region', { name: '正在播放' });
    await expect(page.locator('[data-page="albums"]')).toBeVisible();
    await expect(page.locator('[data-page-loading]')).toHaveCount(0);
    await expect(view).toHaveCount(0);
    await expect(entry).toBeFocused();
    await page.keyboard.press('Alt+ArrowRight');
    await expect(view).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    release();
  }
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`${colorScheme}：模块加载失败保留主窗，重新加载主题后可再次打开`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.route(IMMERSIVE_MODULE, (route) => route.abort('failed'));
    const rejected = page.waitForEvent('requestfailed', (request) =>
      request.url().includes('/app/ImmersivePage.tsx'),
    );
    const { errors } = await openPlayer(page);
    await rejected;
    const failure = page.getByRole('alert').filter({ hasText: '页面加载失败' });
    await expect(failure).toHaveCount(0);
    if (colorScheme === 'dark') await page.setViewportSize({ width: 390, height: 800 });
    await page.locator(ENTRY).click();
    await expect(failure).toBeVisible();
    await expect(page.locator('[data-player-bar]')).toBeVisible();
    const reload = failure.getByRole('button', { name: '重新加载主题' });
    await expect(reload).toBeVisible();
    await page.unroute(IMMERSIVE_MODULE);
    await reload.click();
    // 重新加载后回到刷新前的沉浸视图，退出后再从入口打开一次
    const view = page.getByRole('region', { name: '正在播放' });
    await expect(view).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(view).toHaveCount(0);
    await page.locator(ENTRY).click();
    await expect(view).toBeVisible();
    // 故意中断的模块请求会写一条网络错误；不能另有未处理的导入或渲染异常。
    expect(errors).toEqual(['Failed to load resource: net::ERR_FAILED']);
  });
}
