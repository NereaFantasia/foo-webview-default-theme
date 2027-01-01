import { expect, test, type Locator } from '@playwright/test';
import { hoverPaintLayers } from '../fixtures/hoverLayers.ts';
import { openFolders } from '../fixtures/foldersPage.ts';
import { openPlaylist } from '../fixtures/playlistPage.ts';
import { openLargeQueue } from '../fixtures/rightCardPage.ts';
import { openSongs } from '../fixtures/songsPage.ts';

// 同一个控件的悬停底色只画在一层，浓度是状态层的一档（前景色 10%）。Fluent 的复合控件常在根上画一层、
// 槽里再继承一层，只改其中一层会叠成内外两个框，浓度翻倍

async function expectSingleLayer(target: Locator): Promise<void> {
  const layers = await hoverPaintLayers(target);
  expect(
    layers.map((layer) => `${layer.tag}[${layer.role ?? ''}] ${layer.background}`),
  ).toHaveLength(1);
  expect(layers[0]?.alpha).toBeLessThanOrEqual(0.15);
}

test('歌曲页：列头与行悬停只画一层', async ({ page }) => {
  const songs = await openSongs(page);
  await expectSingleLayer(songs.view.locator('[role="columnheader"][data-column-id="title"]'));
  await expectSingleLayer(songs.view.locator('[role="row"]').nth(3));
});

test('文件夹页：列头与目录树条目悬停只画一层', async ({ page }) => {
  const env = await openFolders(page);
  await expectSingleLayer(env.folder('Alpha'));
  await env.folder('Music').click();
  await expectSingleLayer(env.grid.locator('[role="columnheader"][data-column-id="title"]'));
});

test('播放列表页：列头与行悬停只画一层', async ({ page }) => {
  const list = await openPlaylist(page, 'Mix');
  await expectSingleLayer(list.grid.locator('[role="columnheader"][data-column-id="title"]'));
  await expectSingleLayer(list.grid.getByRole('row').nth(3));
});

/** 指针移进、移出 `target` 不该引起底色与透明度的过渡：淡入让换行慢一拍，淡出在划过的几行上留下残影 */
async function expectInstantHover(target: Locator): Promise<void> {
  const page = target.page();
  await target.scrollIntoViewIfNeeded();
  await page.mouse.move(0, 0);
  await target.evaluate((element) => {
    const seen: string[] = [];
    Reflect.set(window, '__hoverFades', seen);
    element.addEventListener('transitionrun', (event) => {
      if (!(event instanceof TransitionEvent)) return;
      if (['background-color', 'opacity', '--hover-tint'].includes(event.propertyName))
        seen.push(event.propertyName);
    });
  });
  // 样式更新后的下一帧才派发 transitionrun，多等两帧再读
  const fades = () =>
    target.evaluate(async () => {
      for (let frame = 0; frame < 3; frame += 1)
        await new Promise((resolve) => requestAnimationFrame(resolve));
      const seen: string[] = Reflect.get(window, '__hoverFades');
      return seen.splice(0);
    });
  await target.hover();
  expect(await fades()).toEqual([]);
  await page.mouse.move(0, 0);
  expect(await fades()).toEqual([]);
}

test('歌曲页：行与侧边栏条目进出悬停都不淡变', async ({ page }) => {
  const songs = await openSongs(page);
  await expectInstantHover(songs.view.locator('[role="row"]').nth(3));
  await expectInstantHover(
    page.getByRole('navigation', { name: '侧边栏' }).getByRole('button', { name: '专辑' }).first(),
  );
});

test('文件夹页：目录树条目进出悬停都不淡变', async ({ page }) => {
  const env = await openFolders(page);
  await expectInstantHover(env.folder('Alpha'));
});

test('队列：行进出悬停都不淡变', async ({ page }) => {
  await openLargeQueue(page, 100);
  await expectInstantHover(page.locator('[data-queue-row]').filter({ hasText: '曲目 2' }).first());
});
