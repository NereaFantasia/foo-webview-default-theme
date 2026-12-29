import { expect, test, type Page } from '@playwright/test';
import { openSettings } from '../fixtures/settingsPage.ts';

// 设置页的查找：输入后列出结果，打开一项后切到所在的分区或子页，展开所在的卡，焦点落到它的控件上

const findBox = (page: Page) => page.getByRole('searchbox', { name: '查找设置' });
const cards = (page: Page) => page.locator('[data-settings-results] [data-settings-card]');
const results = (page: Page) => page.locator('[data-settings-results]').getByRole('button');

test('拼音查找收起的设置，回车打开后展开所在的卡并聚焦控件', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const settings = await openSettings(page);
  await findBox(page).fill('fudongmianban');
  await expect(cards(page)).toHaveText(['浮动面板外观 › 表面跟随背景色调']);
  await findBox(page).press('Enter');

  await expect(findBox(page)).toHaveValue('');
  await expect(page.getByRole('heading', { level: 2, name: '外观', exact: true })).toBeVisible();
  const toggle = page.getByRole('switch', { name: '浮动面板' });
  await expect(toggle).toBeFocused();
  await expect(toggle).toBeInViewport();
  expect(settings.errors).toEqual([]);
});

test('此刻没有显示的设置定位到控制它的那一项', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const settings = await openSettings(page, {}, '沉浸视图');
  const scene = settings.radios('视图样式');
  await expect(scene.getByRole('radio', { name: '图纸' })).toBeChecked();
  await expect(settings.card('进入时显示的页签')).toHaveCount(0);
  await findBox(page).fill('进入时显示的页签');
  await results(page).click();
  await expect(scene.getByRole('radio').and(page.locator(':focus'))).toHaveCount(1);
  expect(settings.errors).toEqual([]);
});

test('打开子页里的设置记一条历史，后退回到原来的分区与滚动位置', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  const settings = await openSettings(page, {}, '外观');
  await settings.scroller.evaluate((element) => (element.scrollTop = 200));
  await findBox(page).fill('桌面歌词 配色');
  await results(page).first().click();
  await expect(page.getByRole('heading', { level: 2 })).toContainText('桌面歌词');
  await expect(settings.radios('配色')).toBeInViewport();
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(page.getByRole('heading', { level: 2, name: '外观', exact: true })).toBeVisible();
  await expect.poll(() => settings.scroller.evaluate((element) => element.scrollTop)).toBe(200);
  expect(settings.errors).toEqual([]);
});

test('Esc 清空后回到查找前的位置；没有结果时写明；点目录结束查找', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  const settings = await openSettings(page, {}, '外观');
  await settings.scroller.evaluate((element) => (element.scrollTop = 200));
  await findBox(page).fill('不存在的设置');
  await expect(page.getByText('没有匹配的设置')).toBeVisible();
  await findBox(page).press('Escape');
  await expect(settings.card('颜色模式')).toBeVisible();
  await expect.poll(() => settings.scroller.evaluate((element) => element.scrollTop)).toBe(200);

  await findBox(page).fill('缩放');
  await findBox(page).press('ArrowDown');
  await expect(results(page).first()).toBeFocused();
  await settings.nav.getByRole('button', { name: '外观', exact: true }).click();
  await expect(findBox(page)).toHaveValue('');
  await expect(settings.card('颜色模式')).toBeVisible();
  expect(settings.errors).toEqual([]);
});

test('窄页：查找框与分区名同一行，结果照常打开', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const settings = await openSettings(page);
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(settings.nav).toHaveAttribute('data-settings-nav', 'menu');
  await findBox(page).fill('动态封面');
  await results(page).first().click();
  await expect(page.getByRole('switch', { name: '动态封面' })).toBeFocused();
  await expect(settings.nav.getByRole('button')).toHaveText('外观');
  expect(settings.errors).toEqual([]);
});
