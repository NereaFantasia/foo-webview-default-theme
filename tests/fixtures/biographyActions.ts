import { expect, type Page } from '@playwright/test';

export async function openBiographyLink(page: Page) {
  const details = page.locator('[data-biography-link]');
  await expect(details).toBeVisible();
  if (!(await details.evaluate((node) => node.hasAttribute('open'))))
    await details.locator('summary').click();
}

/** 右侧卡艺人视图的「更多」菜单里的一项 */
export async function chooseBiographyAction(page: Page, name: string) {
  await page
    .locator('[data-right-card] [data-biography]')
    .getByRole('button', { name: '更多', exact: true })
    .first()
    .click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}

export const refreshBiography = (page: Page) => chooseBiographyAction(page, '刷新简介');

export const openBiographySettings = (page: Page) => chooseBiographyAction(page, '在线内容设置');

/** 正文与附加资料都取完 */
export async function biographySettled(page: Page) {
  await expect(
    page.locator('[data-biography]').getByRole('progressbar', { name: '正在读取简介' }),
  ).toHaveCount(0);
}

export async function expandBiographyArticle(page: Page) {
  const article = page.locator('[data-biography-article]');
  await expect(article).toBeVisible();
  await expect(article.locator('[data-collapsed]')).toHaveCount(0);
}

export async function confirmBiographyExternal(page: Page) {
  await page
    .getByRole('dialog', { name: '访问外部链接？' })
    .getByRole('button', { name: '打开链接', exact: true })
    .click();
}
