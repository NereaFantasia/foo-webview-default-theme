import type { Locator, Page } from '@playwright/test';

/**
 * 模拟 Chromium 125 之前的内核：封面网格的样式与组件送到页面前，把 CSS 的 `round()` 换成内核不认识的函数名。
 * 须在 `page.goto` 之前调用
 */
export async function withoutCssRound(page: Page): Promise<void> {
  await page.route(/\/src\/library\/(?:album-wall|cover-tile)\//, async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/(?<![\w.])round\(/g, 'unknown-round(');
    await route.fulfill({ response, body });
  });
}

/** 互相重叠超过 1 像素的元素有几对 */
export function overlappingPairs(elements: Locator): Promise<number> {
  return elements.evaluateAll((list) => {
    const boxes = list.map((element) => element.getBoundingClientRect());
    return boxes.reduce(
      (count, a, at) =>
        count +
        boxes
          .slice(at + 1)
          .filter(
            (b) =>
              Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
              Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1,
          ).length,
      0,
    );
  });
}
