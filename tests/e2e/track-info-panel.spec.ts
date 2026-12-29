import { expect, test, type Page } from '@playwright/test';
import { collectPageErrors, installPageHost, type PageHost } from '../fixtures/pageHost.ts';
import { answerTrackInfo, INFO_TAGS } from '../fixtures/trackInfoAnswers.ts';

/** 信息页里的一节 */
const section = (page: Page, name: string) => page.locator(`[data-info-section="${name}"]`);

async function open(page: Page, configure?: (host: PageHost) => void) {
  const host = await installPageHost(page);
  answerTrackInfo(host);
  configure?.(host);
  await page.goto('/tests/fixtures/trackInfoHarness.html');
  await expect(section(page, 'format')).toBeVisible();
  return host;
}

async function change(page: Page, method: string, value: unknown) {
  await page.evaluate(
    ({ method, value }) => {
      const harness: unknown = Reflect.get(window, '__trackInfoHarness');
      if (!harness || typeof harness !== 'object') throw new Error('没有信息验证入口');
      const action: unknown = Reflect.get(harness, method);
      if (typeof action !== 'function') throw new Error('没有验证操作');
      action(value);
    },
    { method, value },
  );
}

test('正在播放的一首：声音、格式、收听记录与制作名单，不重复写评分', async ({ page }) => {
  const errors = collectPageErrors(page);
  await open(page);
  const head = page.locator('[data-info-head]');
  await expect(head).toContainText('Feather');
  await expect(head).toContainText('2005');
  await expect(head.getByRole('img', { name: '评分' })).toHaveCount(0);
  await expect(section(page, 'sound')).toContainText('DR 9');
  await expect(section(page, 'sound')).toContainText('−11.4LUFS');
  const format = section(page, 'format');
  for (const text of ['FLAC', '无损', '16bit', '44.1kHz', '900 kbps', '−7.25 dB'])
    await expect(format).toContainText(text);
  await expect(section(page, 'listening')).toContainText('播放次数12');
  await expect(section(page, 'staff')).toContainText('Jun Seba作曲');
  expect(errors).toEqual([]);
});

test('有异常才写：立体声其实是单声道，高位深文件的有效位深只有 16 位', async ({ page }) => {
  await open(page, (host) =>
    host.answer('titleformat.evalFields', {
      success: true,
      path: '',
      bitDepth: '24',
      encoding: 'lossless',
      infoAvailable: true,
    }),
  );
  const format = section(page, 'format');
  await expect(format).toContainText('24bit');
  await change(page, 'sound', { effectiveBits: 24 });
  await expect(format).not.toContainText('有效位深');
  await expect(format).not.toContainText('声道');
  await change(page, 'sound', { effectiveBits: 16, twin: true });
  await expect(format).toContainText('有效位深16 bit');
  await expect(format).toContainText('立体声（实际是单声道）');
});

test('选中另一首时出评分与返回键，切换不发起播放；文件信息只在复制时读', async ({ page }) => {
  const host = await open(page);
  expect(host.callsTo('file.getInfo')).toEqual([]);
  const back = page.getByRole('button', { name: /^正在播放/ });
  await expect(back).toHaveCount(0);
  await page.getByRole('button', { name: '预览曲目', exact: true }).click();
  await expect(page.getByRole('img', { name: '评分' })).toBeVisible();
  await change(page, 'play', { title: '现在播放另一首', path: 'file://E:/next.flac' });
  await expect(back).toHaveAccessibleName('正在播放 现在播放另一首');
  await back.click();
  await expect(back).toHaveCount(0);
  expect(host.callsTo('playback.play')).toEqual([]);
  expect(host.callsTo('playlist.playTrack')).toEqual([]);
});

test('没有标签、没有统计组件时对应的节不出', async ({ page }) => {
  await open(page, (host) => {
    host.answer('metadata.read', {
      success: true,
      path: '',
      tags: {},
      info: { duration: 175, bitrate: 900, sampleRate: 44100, channels: 2, codec: 'FLAC' },
    });
    host.answer('config.getComponents', { success: true, count: 0, components: [] });
  });
  await change(page, 'select', { path: 'file://E:/07 Unknown.flac', title: '' });
  await expect(page.locator('[data-info-head]')).toContainText('07 Unknown');
  await expect(section(page, 'format')).toContainText('FLAC');
  for (const name of ['listening', 'staff']) await expect(section(page, name)).toHaveCount(0);
});

test('曲名与路径很长时不撑宽、曲名截到三行，返回键一直露在下缘；换一首从头看起', async ({
  page,
}) => {
  const errors = collectPageErrors(page);
  await page.setViewportSize({ width: 390, height: 900 });
  const host = await open(page);
  host.answer('metadata.read', {
    success: true,
    path: '',
    tags: { ...INFO_TAGS, TITLE: '很长的曲名'.repeat(20) },
    info: { duration: 175, bitrate: 900, sampleRate: 44100, channels: 2, codec: 'FLAC' },
  });
  await change(page, 'select', {
    title: '很长的曲名'.repeat(20),
    path: `file://E:/Music/${'long-folder-name/'.repeat(12)}track.flac`,
  });
  const back = page.getByRole('button', { name: /^正在播放/ });
  await expect(back).toBeInViewport();
  // 曲名最多三行、点了去单曲页时也一样：行数就是要保护的行为
  const title = page.locator('[data-info-head]').getByRole('button', { name: /^很长的曲名/ });
  const rows = await title.evaluate(
    (element) => element.clientHeight / parseFloat(getComputedStyle(element).lineHeight),
  );
  expect(rows).toBe(3);
  const scroller = page.locator('[data-track-info]').locator('..');
  await scroller.evaluate((element) => element.scrollTo(0, element.scrollHeight));
  await expect(back).toBeInViewport();
  expect(
    await scroller.evaluate(
      (element) =>
        element.scrollWidth > element.clientWidth ||
        document.documentElement.scrollWidth > window.innerWidth,
    ),
  ).toBe(false);
  await back.click();
  await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBe(0);
  expect(errors).toEqual([]);
});
