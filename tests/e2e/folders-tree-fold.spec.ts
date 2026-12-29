import { expect, test } from '@playwright/test';
import {
  FOLDER_DIRECTORIES,
  folderDirectory,
  foldersBrowseAnswer,
} from '../fixtures/foldersLibrary.ts';
import { openFolders } from '../fixtures/foldersPage.ts';

// 无头模式缺省隐藏滚动条；滚动条出现会改滚动区宽度，开合动画遇到尺寸变化就停
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

test('展开目录让列表超出一屏时照常播开合动画', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const many = [
    ...FOLDER_DIRECTORIES,
    ...Array.from({ length: 60 }, (_, at) => folderDirectory(`Extra ${at}`)),
  ];
  const env = await openFolders(page, (host) =>
    host.answer('library.browseTree', (params) => {
      const pathId = typeof params['pathId'] === 'string' ? params['pathId'] : '';
      const files = params['includeFiles'] === true;
      const answer = foldersBrowseAnswer(pathId, files);
      return pathId === '' && !files ? { ...answer, directories: many } : answer;
    }),
  );
  const music = env.folder('Music');
  await music.getByRole('button', { name: '折叠目录' }).click();
  await expect(env.tree.locator('[data-folder-fold-ghost]')).toHaveCount(0);
  // 停下的动画当帧就撤掉副本；过三帧副本还在，说明展开没被打断
  const playing = await music.getByRole('button', { name: '展开目录' }).evaluate(async (button) => {
    if (!(button instanceof HTMLButtonElement)) throw new Error('缺少开合按钮');
    button.click();
    for (let frame = 0; frame < 3; frame += 1) await new Promise(requestAnimationFrame);
    return document.querySelector('[data-folder-fold-ghost]') !== null;
  });
  expect(playing).toBe(true);
  expect(env.errors).toEqual([]);
});
