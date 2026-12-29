import { expect, test, type Page } from '@playwright/test';
import { READY_TIMEOUT_MS } from '../../src/host/waitForHost.ts';
import { HOST_VERSION, hostFailure } from '../fixtures/hostAnswers.ts';
import { collectPageErrors, installPageHost } from '../fixtures/pageHost.ts';

// 组件版本的核对只在出问题时露面：读不到版本、版本低于要求时，内容卡顶部出横幅，消息中心里留一条；版本满足、
// 普通浏览器里没有宿主时，界面上找不到任何与它相关的内容。

const banner = (page: Page) => page.locator('[data-info-banner]');
const trigger = (page: Page) => page.locator('[data-info-center-trigger]');
const heading = (page: Page) => page.getByRole('heading', { level: 1 }).first();

const versionAnswer = (version: string) => ({
  success: true as const,
  version: 'foobar2000 v2.25',
  foobar2000: 'foobar2000 v2.25',
  versionFull: 'foobar2000 v2.25 x64',
  is64bit: true,
  isPortable: true,
  profilePath: 'E:/FB2K/foobar2000/profile',
  plugin: { name: 'foo_ui_webview2', version },
});

test('没有宿主时既没有横幅，也没有消息中心的键', async ({ page }) => {
  const errors = collectPageErrors(page);
  await page.clock.install();
  await page.goto('/');
  await expect(heading(page)).toBeVisible({ timeout: 15_000 });
  await page.clock.fastForward(READY_TIMEOUT_MS + 1000);
  await expect(banner(page)).toHaveCount(0);
  await expect(trigger(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('版本满足时界面上没有任何版本相关的内容', async ({ page }) => {
  const errors = collectPageErrors(page);
  const host = await installPageHost(page);
  await page.goto('/');
  await expect(heading(page)).toBeVisible();
  await expect.poll(() => host.callsTo('config.getVersionInfo').length).toBeGreaterThan(0);
  await expect(banner(page)).toHaveCount(0);
  await expect(page.getByText(HOST_VERSION)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('版本低于要求时出横幅，页面让位；关掉横幅后消息中心里照留', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = collectPageErrors(page);
  await installPageHost(page, {
    answers: { config: { getVersionInfo: versionAnswer('1.13.2') } },
  });
  await page.goto('/');
  await expect(banner(page)).toContainText('需要更新 foo_ui_webview2', { timeout: 15_000 });
  await expect(banner(page)).toContainText(/当前版本为 1\.13\.2，需要 \d+\.\d+\.\d+ 或更高版本。/);
  await expect(banner(page).getByRole('button', { name: '打开组件下载页' })).toBeVisible();
  // 横幅不盖住页面标题就是这里要保护的行为
  const top = async () => (await heading(page).boundingBox())?.y ?? 0;
  await expect
    .poll(async () => {
      const box = await banner(page).boundingBox();
      return box !== null && (await top()) >= box.y + box.height;
    })
    .toBe(true);
  const pushed = await top();
  await banner(page).getByRole('button', { name: '关闭' }).click();
  await expect(banner(page)).toHaveCount(0);
  await expect.poll(top).toBeLessThan(pushed);
  await trigger(page).click();
  const message = page.locator('[data-info-kind="hostTooOld"]');
  await expect(message).toContainText('当前版本为 1.13.2');
  await expect(message.getByRole('button', { name: '打开组件下载页' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('读不到版本时可以重新检查，读到后横幅与消息都撤掉', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = collectPageErrors(page);
  const host = await installPageHost(page, {
    answers: { config: { getVersionInfo: hostFailure('INTERNAL_ERROR') } },
  });
  await page.goto('/');
  await expect(banner(page)).toContainText('组件版本读取失败', { timeout: 15_000 });
  await expect(trigger(page)).toHaveAccessibleName(/^组件版本读取失败/);
  await expect(page.locator('[data-info-level="blocking"]')).toHaveCount(1);
  host.answer('config.getVersionInfo', versionAnswer(HOST_VERSION));
  await banner(page).getByRole('button', { name: '重新检查' }).click();
  await expect(banner(page)).toHaveCount(0);
  await expect(page.locator('[data-info-level="blocking"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});
