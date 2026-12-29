import { expect, test, type Page } from '@playwright/test';
import { openBrowserPreview } from '../fixtures/browserPreview.ts';
import { choosePlayerBar, openPlayer } from '../fixtures/playerPage.ts';

test.use({ screenshot: 'off' });

// 乱序键的右键菜单：四种乱序方式各带图标，当前一种选中；选中只发命令，键与选中项等宿主报了新顺序才动。
// 宽窗的标题栏与胶囊共用同一份；单击的轮换在 tests/unit/playback/controls/OrderToggleKeys.test.tsx

test.beforeEach(({ page }) => choosePlayerBar(page, 'titlebar'));

const NAMES = ['随机', '乱序（音轨）', '乱序（专辑）', '乱序（目录）'];

const shuffleKey = (page: Page, scope = 'header') =>
  page.locator(`${scope} [data-player-key="shuffle"]`);
const repeatKey = (page: Page) => page.locator('header [data-player-key="repeat"]');
const menu = (page: Page) => page.getByRole('menu', { name: '播放顺序' });

async function checkedItems(page: Page): Promise<string[]> {
  return menu(page)
    .getByRole('menuitemradio', { checked: true })
    .evaluateAll((items) => items.map((item) => item.textContent ?? ''));
}

test('右键乱序键弹出四选一，各带图标，当前一种选中，不弹浏览器的右键菜单', async ({ page }) => {
  const { errors } = await openPlayer(page, { state: { order: 4 } });
  await expect(shuffleKey(page)).toHaveAccessibleName('播放顺序：乱序（音轨）');
  await expect(shuffleKey(page)).toHaveAttribute('aria-pressed', 'true');
  await shuffleKey(page).click({ button: 'right' });
  const items = menu(page).getByRole('menuitemradio');
  await expect(items).toHaveText(NAMES);
  for (const item of await items.all())
    await expect(item.locator('.fui-MenuItem__icon svg').first()).toBeVisible();
  expect(await checkedItems(page)).toEqual(['乱序（音轨）']);
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('选中后按名字发命令；键与选中项以宿主回读为准，乱序开着时循环键显示为关', async ({ page }) => {
  const { host, state, calls, errors } = await openPlayer(page, { state: { order: 1 } });
  await expect(repeatKey(page)).toHaveAttribute('aria-pressed', 'true');
  await shuffleKey(page).click({ button: 'right' });
  expect(await checkedItems(page)).toEqual([]);
  await menu(page).getByRole('menuitemradio', { name: '随机' }).click();
  await expect(menu(page)).toHaveCount(0);
  await expect.poll(() => calls('playback.setPlaybackOrder')).toEqual([{ name: 'random' }]);
  // 宿主没有改成随机：回读还是列表循环，两个键都不动
  await expect.poll(() => calls('playback.getPlaybackOrder').length).toBeGreaterThan(1);
  await expect(shuffleKey(page)).toHaveAttribute('aria-pressed', 'false');
  await expect(repeatKey(page)).toHaveAttribute('aria-pressed', 'true');

  state.order = 3;
  await host.emit('playback:orderChanged', { orderIndex: 3, order: 3 });
  await expect(shuffleKey(page)).toHaveAccessibleName('播放顺序：随机');
  await expect(shuffleKey(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(repeatKey(page)).toHaveAttribute('aria-pressed', 'false');
  expect(errors).toEqual([]);
});

test('胶囊里的乱序键开同一份菜单', async ({ page }) => {
  const { calls, errors } = await openPlayer(page, { width: 900 });
  const key = shuffleKey(page, '[data-player-capsule]');
  await key.click({ button: 'right' });
  await expect(menu(page).getByRole('menuitemradio')).toHaveText(NAMES);
  await menu(page).getByRole('menuitemradio', { name: '乱序（专辑）' }).click();
  await expect.poll(() => calls('playback.setPlaybackOrder')).toEqual([{ name: 'shuffle-albums' }]);
  expect(errors).toEqual([]);
});

test('还没连上宿主时乱序键与循环键置灰，右键也开不出菜单', async ({ page }) => {
  await openBrowserPreview(page);
  await expect(shuffleKey(page)).toBeDisabled();
  await expect(repeatKey(page)).toBeDisabled();
  await shuffleKey(page).click({ button: 'right', force: true });
  await expect(menu(page)).toHaveCount(0);
});
