import { expect, test } from '@playwright/test';
import { collectPageErrors, installPageHost } from '../fixtures/pageHost.ts';
import { biographyHtml, biographyOverviewHtml } from '../fixtures/biographySamples.ts';

const DISPLAY =
  'http://compllege.com/post/163636653001/cocd-0011-phant-2-2017年コミックマーケット92-1日目-金曜日-東7';
const ADDRESS = encodeURI(DISPLAY);

test('简介正文复用可读链接，已有命名链接不被改写', async ({ page }) => {
  const errors = collectPageErrors(page);
  const host = await installPageHost(page);
  host.answer('file.write', (params) => ({
    success: true,
    bytesWritten: String(params['content']).length,
  }));
  host.answer('http.get', (params) => ({
    success: true,
    status: 200,
    headers: {},
    body: String(params['url']).endsWith('/+wiki')
      ? biographyHtml('Queen', `<p>C92<br>${ADDRESS}</p><p><a href="${ADDRESS}">发行资料</a></p>`)
      : biographyOverviewHtml(),
  }));
  await page.goto('/tests/fixtures/readableTextHarness.html');
  await page.getByRole('switch', { name: '在线艺人简介' }).check();
  await page.getByRole('button', { name: '确认艺人', exact: true }).click();
  const panel = page.locator('[data-biography]');
  await expect(panel.getByRole('link', { name: DISPLAY, exact: true })).toHaveAttribute(
    'href',
    ADDRESS,
  );
  await expect(panel.getByRole('link', { name: '发行资料', exact: true })).toHaveAttribute(
    'href',
    ADDRESS,
  );
  expect(errors).toEqual([]);
});
