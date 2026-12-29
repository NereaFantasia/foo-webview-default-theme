import { expect, test } from '@playwright/test';
import { enterImmersive, openImmersive } from '../fixtures/immersivePage.ts';
import { PLAYING_TRACK } from '../fixtures/playerPage.ts';

// 正在播放全屏页的进出与舞台上的字：盖住整窗、曲目字段写出来，Esc 与胶囊都是后退

test('走到正在播放：整窗盖住，舞台写出曲名与艺术家，焦点收进这一层 @smoke', async ({ page }) => {
  const { view, errors } = await openImmersive(page);
  await expect(view.locator('[data-field="title"]')).toHaveText(PLAYING_TRACK.title);
  await expect(view.locator('[data-field="artist"]')).toHaveText(PLAYING_TRACK.artist);
  // 进场过渡由小放大，播完才是整窗大小
  await expect
    .poll(() => view.boundingBox())
    .toStrictEqual({ x: 0, y: 0, width: 1280, height: 800 });
  await expect(view).toBeFocused();
  expect(errors).toStrictEqual([]);
});

test('canvas 件都挂上：山脊图、网格、转动层、声场图、频谱柱与整轨波形，挂载与首帧不报错', async ({
  page,
}) => {
  const { view, errors } = await openImmersive(page);
  await expect(view.locator('[data-terrain] canvas')).toHaveCount(1);
  // 网格、转动层、声场图、频谱柱、整轨波形各一块，山脊图一块，封面底色没有源图时不挂
  await expect.poll(() => view.locator('canvas').count()).toBeGreaterThanOrEqual(6);
  expect(errors).toStrictEqual([]);
});

test('山脊图等进场过渡播完才挂上：首次编译着色器时 GPU 进程停等，不与过渡重叠', async ({
  page,
}) => {
  // 山脊图出现的那一刻，记下沉浸层上还在播的动画数
  await page.addInitScript(() => {
    new MutationObserver((_, observer) => {
      if (!document.querySelector('[data-terrain]')) return;
      const view = document.querySelector('[data-immersive-view]');
      Reflect.set(window, '__terrainMountedAmid', view ? view.getAnimations().length : -1);
      observer.disconnect();
    }).observe(document, { subtree: true, childList: true });
  });
  const { view, errors } = await openImmersive(page);
  await expect(view.locator('[data-terrain] canvas')).toHaveCount(1);
  expect(await page.evaluate(() => Reflect.get(window, '__terrainMountedAmid'))).toBe(0);
  expect(errors).toStrictEqual([]);
});

test('Esc 后退：这一层退场移走，回到进来前的页面 @smoke', async ({ page }) => {
  const { view, errors } = await openImmersive(page);
  await page.keyboard.press('Escape');
  await expect(view).toHaveCount(0);
  await expect(page.locator('[data-page="albums"]')).toBeVisible();
  expect(errors).toStrictEqual([]);
});

test('退出后接着用进来前的那一页，不重建', async ({ page }) => {
  const { view, errors } = await openImmersive(page);
  // 进场播完，底下的页面停放起来
  const under = page.locator('[data-page="albums"]');
  await expect(under).toBeHidden();
  await under.evaluate((element) => element.setAttribute('data-before-immersive', ''));
  await page.keyboard.press('Escape');
  await expect(view).toHaveCount(0);
  await expect(page.locator('[data-page="albums"][data-before-immersive]')).toBeVisible();
  expect(errors).toStrictEqual([]);
});

test('进场没播完就退出：主窗口还原，不留压暗的一层', async ({ page }) => {
  const { view, errors } = await openImmersive(page);
  await page.keyboard.press('Escape');
  await expect(view).toHaveCount(0);
  // 放慢动画，保证第二次的 Esc 落在进场途中
  const session = await page.context().newCDPSession(page);
  await session.send('Animation.enable');
  await session.send('Animation.setPlaybackRate', { playbackRate: 0.2 });
  await enterImmersive(page);
  await expect(page.locator('[data-shade="window"]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(view).toHaveCount(0);
  await expect(page.locator('[data-shade]')).toHaveCount(0);
  const left = await page
    .locator('[data-full-window]')
    .evaluate((element) => element.getAnimations().length);
  expect(left).toBe(0);
  await expect(page.locator('[data-page="albums"]')).toBeVisible();
  expect(errors).toStrictEqual([]);
});

test('右上的退出键与按 Esc 一样是后退', async ({ page }) => {
  const { view } = await openImmersive(page);
  await view.getByRole('button', { name: '退出沉浸' }).click();
  await expect(view).toHaveCount(0);
});

test('退出键的提示开着时按 Esc 当场离开，不先收提示', async ({ page }) => {
  const { view } = await openImmersive(page);
  await view.getByRole('button', { name: '退出沉浸' }).hover();
  await expect(page.getByRole('tooltip')).toHaveText('退出沉浸');
  await expect(page.getByRole('tooltip')).toHaveAttribute('data-keys', 'Esc');
  await page.keyboard.press('Escape');
  await expect(view).toHaveCount(0);
  await expect(page.locator('[data-page="albums"]')).toBeVisible();
});

test('空格经命令登记处切一次播放 / 暂停', async ({ page }) => {
  const { calls } = await openImmersive(page);
  await page.keyboard.press(' ');
  await expect.poll(() => calls('playback.playOrPause').length).toBe(1);
  // 再走一轮到宿主的往返，同一次按键若被接手两次，第二次这时也到了
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
  expect(calls('playback.playOrPause')).toHaveLength(1);
});

test('Tab 只在这一层里转，不落到底下被盖住的键上', async ({ page }) => {
  const { view } = await openImmersive(page);
  for (let step = 0; step < 8; step += 1) {
    await page.keyboard.press('Tab');
    const inside = await view.evaluate((root) => root.contains(document.activeElement));
    expect(inside, `第 ${step + 1} 次 Tab`).toBe(true);
  }
});
