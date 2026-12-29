import { expect, test, type Locator } from '@playwright/test';
import { openPlayer } from '../fixtures/playerPage.ts';

test.use({ screenshot: 'off' });

async function openHalfway(trigger: Locator, selector: string) {
  return trigger.evaluate(async (button, target) => {
    if (!(button instanceof HTMLElement)) throw new Error('浮层入口不可用');
    button.focus();
    button.click();
    await new Promise(requestAnimationFrame);
    const panel = document.querySelector<HTMLElement>(target);
    if (!panel) throw new Error('浮层未挂载');
    const animation = panel
      .getAnimations()
      .find(
        (entry) =>
          entry.effect instanceof KeyframeEffect &&
          entry.effect.getKeyframes().some((frame) => frame.translate !== undefined),
      );
    if (!animation) throw new Error('浮层没有整张平移的入场动效');
    const duration = Number(animation.effect?.getTiming().duration);
    animation.pause();
    const sample = (portion: number) => {
      animation.currentTime = duration * portion;
      const rect = panel.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    };
    const start = sample(0);
    // 不寻到精确终点，避免完成回调撤去动画后无法继续检查途中反向。
    const end = sample(0.999);
    const middle = sample(0.4);
    const host = panel.offsetParent?.getBoundingClientRect();
    return {
      start,
      middle,
      end,
      host: host ? { x: host.x, right: host.right } : null,
      duration,
      clip: getComputedStyle(panel).clipPath,
    };
  }, selector);
}

async function finish(panel: Locator) {
  await panel.evaluate((node) => node.getAnimations().forEach((animation) => animation.finish()));
}

async function closeToEdge(trigger: Locator, selector: string) {
  return trigger.evaluate(async (button, target) => {
    if (!(button instanceof HTMLElement)) throw new Error('缺少浮层入口');
    const panel = document.querySelector<HTMLElement>(target);
    if (!panel) throw new Error('浮层已提前卸载');
    const before = panel.getBoundingClientRect().x;
    button.click();
    await new Promise(requestAnimationFrame);
    const animations = panel.getAnimations();
    for (const animation of animations) {
      animation.pause();
      animation.currentTime = 0;
    }
    const after = panel.getBoundingClientRect().x;
    const samples = [0.25, 0.5, 0.75, 0.999].map((portion) => {
      for (const animation of animations) {
        animation.currentTime = Number(animation.effect?.getTiming().duration) * portion;
      }
      const rect = panel.getBoundingClientRect();
      return { left: rect.left, right: rect.right };
    });
    return { before, after, samples, inert: panel.inert };
  }, selector);
}

test('390px 左右浮层共用坐标与平移，反向关闭', async ({ page }) => {
  const width = 390;
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    localStorage.setItem(
      'default-theme.sidebar.v1',
      JSON.stringify({ width: 320, rail: false, hidden: false }),
    );
  });
  const player = await openPlayer(page, { width });
  const rightKey = page.locator('[data-right-card-key="queue"]');
  const right = page.locator('[data-form="overlay"]');
  const rightMotion = await openHalfway(rightKey, '[data-form="overlay"]');
  expect(rightMotion.start.x).toBeGreaterThan(rightMotion.middle.x);
  expect(rightMotion.middle.x).toBeGreaterThan(rightMotion.end.x);
  expect(rightMotion.clip).toBe('none');
  await finish(right);
  const rightClosing = await closeToEdge(rightKey, '[data-form="overlay"]');
  expect.soft(rightClosing.samples.at(-1)?.left).toBeGreaterThanOrEqual(width);
  await finish(right);
  await expect(right).toHaveCount(0);

  const leftKey = page.locator('[data-sidebar-key]');
  const left = page.locator('[data-sidebar-overlay]');
  const leftMotion = await openHalfway(leftKey, '[data-sidebar-overlay]');
  expect(leftMotion.duration).toBe(rightMotion.duration);
  expect(leftMotion.clip).toBe('none');
  expect(leftMotion.start.x).toBeLessThan(leftMotion.middle.x);
  expect(leftMotion.middle.x).toBeLessThan(leftMotion.end.x);
  expect(leftMotion.host).toEqual(rightMotion.host);
  expect(leftMotion.end.y).toBeCloseTo(rightMotion.end.y, 1);
  expect(leftMotion.end.height).toBeCloseTo(rightMotion.end.height, 1);
  expect(leftMotion.end.width).toBeCloseTo(rightMotion.end.width, 1);
  expect.soft(leftMotion.start.x + leftMotion.start.width).toBeLessThanOrEqual(0);
  expect.soft(rightMotion.start.x).toBeGreaterThanOrEqual(width);
  expect
    .soft(-(leftMotion.start.x + leftMotion.start.width))
    .toBeCloseTo(rightMotion.start.x - width, 1);
  if (!leftMotion.host || !rightMotion.host) throw new Error('缺少浮层定位容器');
  expect(leftMotion.end.x - leftMotion.host.x).toBeCloseTo(
    rightMotion.host.right - rightMotion.end.x - rightMotion.end.width,
    1,
  );

  const closing = await closeToEdge(leftKey, '[data-sidebar-overlay]');
  expect(closing.after).toBeCloseTo(closing.before, 1);
  expect(closing.inert).toBe(true);
  expect.soft(closing.samples.at(-1)?.right).toBeLessThanOrEqual(0);
  for (let index = 1; index < closing.samples.length; index++) {
    expect(closing.samples[index]!.right).toBeLessThan(closing.samples[index - 1]!.right);
  }
  await finish(left);
  await expect(left).toHaveCount(0);
  await expect(leftKey).toBeFocused();
  expect(player.errors).toEqual([]);
});
