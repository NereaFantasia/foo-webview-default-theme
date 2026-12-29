import { expect, test, type Page } from '@playwright/test';
import type { AnswerTable } from '../fixtures/fakeHost.ts';
import { libraryAnswers } from '../fixtures/albumLibrary.ts';
import { albumRow } from '../fixtures/libraryRows.ts';
import { hostFailure } from '../fixtures/hostAnswers.ts';
import { collectPageErrors, installPageHost } from '../fixtures/pageHost.ts';

test.use({ screenshot: 'off' });

for (const colorScheme of ['light', 'dark'] as const) {
  test(`专辑两种形态共用字段与方向菜单，设置分别保留：${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    const errors = collectPageErrors(page);
    const albums = [
      albumRow('Old', 'Artist', { year: '1990' }),
      albumRow('New', 'Artist', { year: '2020' }),
      albumRow('Unknown', 'Artist'),
    ];
    await installPageHost(page, {
      answers: libraryAnswers(albums),
      config: { 'defaultTheme.browser.sort': 'year' },
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/');
    const sort = page.locator('[data-album-tool="sort"]');
    const tiles = page.locator('[data-album-tile]');
    await expect(tiles).toHaveCount(3);
    const order = () =>
      tiles.evaluateAll((elements) =>
        elements
          .map((element) => ({
            name: element.getAttribute('aria-label') ?? element.textContent,
            x: element.getBoundingClientRect().x,
          }))
          .sort((a, b) => a.x - b.x)
          .map((item) => item.name),
      );
    await sort.click();
    await expect(page.locator('[data-sort-field]')).toHaveCount(18);
    await page.getByRole('menuitemradio', { name: '升序', exact: true }).click();
    await expect
      .poll(order)
      .toEqual([
        expect.stringContaining('Old'),
        expect.stringContaining('New'),
        expect.stringContaining('Unknown'),
      ]);
    await sort.click();
    await page.getByRole('menuitemradio', { name: '降序', exact: true }).click();
    await expect
      .poll(order)
      .toEqual([
        expect.stringContaining('New'),
        expect.stringContaining('Old'),
        expect.stringContaining('Unknown'),
      ]);
    await page.locator('[data-album-tool="view"]').click();
    await page.getByRole('tab', { name: '列表', exact: true }).click();
    await page.keyboard.press('Escape');
    await sort.click();
    await expect(page.locator('[data-sort-field]')).toHaveCount(18);
    await expect(page.locator('[data-sort-field="rating"]')).toBeEnabled();
    await page.keyboard.press('Escape');
    await page.locator('[data-album-tool="view"]').click();
    await page.getByRole('tab', { name: '封面墙', exact: true }).click();
    await page.keyboard.press('Escape');
    await sort.click();
    await expect(page.getByRole('menuitemradio', { name: '降序', exact: true })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await page.getByRole('menuitemradio', { name: '升序', exact: true }).click();
    await page.reload();
    await expect(tiles).toHaveCount(3);
    await sort.click();
    await expect(page.getByRole('menuitemradio', { name: '升序', exact: true })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(errors).toEqual([]);
  });
}

const PATTERNS_KEY = 'defaultTheme.browser.albumPatterns';

/** 按串与路径里的专辑名答求值；表里没有的串答空串，`invalid` 里的串答无法编译 */
function patternAnswers(
  values: Readonly<Record<string, Readonly<Record<string, string>>>>,
  invalid: readonly string[] = [],
): AnswerTable {
  return {
    titleformat: {
      evalBatch: (params) => {
        const pattern = String(params['pattern']);
        if (invalid.includes(pattern)) return hostFailure('INVALID_PARAMS');
        const paths = Array.isArray(params['paths'])
          ? params['paths'].filter((path): path is string => typeof path === 'string')
          : [];
        const table = values[pattern] ?? {};
        const results = paths.map((path) => ({
          path,
          success: true,
          result: Object.entries(table).find(([name]) => path.includes(`\\${name}\\`))?.[1] ?? '',
          infoAvailable: true,
        }));
        return {
          success: true,
          pattern,
          results,
          total: results.length,
          successCount: results.length,
          errorCount: 0,
        };
      },
    },
  };
}

/** 封面墙上各块从左到右的文字 */
function tileOrder(page: Page) {
  return page.locator('[data-album-tile]').evaluateAll((elements) =>
    elements
      .map((tile) => ({ text: tile.textContent, x: tile.getBoundingClientRect().x }))
      .sort((a, b) => a.x - b.x)
      .map((tile) => tile.text),
  );
}

const CUSTOM_ALBUMS = [
  albumRow('Gamma', 'Artist'),
  albumRow('Beta', 'Artist'),
  albumRow('Alpha', 'Artist'),
];
const SORTED = [
  expect.stringContaining('Alpha'),
  expect.stringContaining('Beta'),
  expect.stringContaining('Gamma'),
];

test('自定义字符串：按排序串的值排序、按分节串的值分节，没有值的排最后、进「未知」节', async ({
  page,
}) => {
  const errors = collectPageErrors(page);
  await installPageHost(page, {
    answers: {
      ...libraryAnswers(CUSTOM_ALBUMS),
      ...patternAnswers({
        '[%sort%]': { Alpha: '2', Beta: '10' },
        '[%section%]': { Alpha: 'Jazz', Beta: 'Rock' },
      }),
    },
    config: { [PATTERNS_KEY]: { version: 1, sort: '[%sort%]', section: '[%section%]' } },
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await expect(page.locator('[data-album-tile]')).toHaveCount(3);
  await page.locator('[data-album-tool="sort"]').click();
  await page.locator('[data-sort-field="custom"]').click();
  await expect.poll(() => tileOrder(page)).toEqual(SORTED);
  await page.locator('[data-album-tool="view"]').click();
  await page.getByRole('combobox', { name: '分节', exact: true }).click();
  await page.getByRole('option', { name: '自定义字符串', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-section-head]')).toHaveText([/^Jazz/, /^Rock/, /^未知/]);
  expect(errors).toEqual([]);
});

test('从排序菜单设排序串：无法解析时不能保存；示例列出前几张的值；写入失败时已生效，再保存一次', async ({
  page,
}) => {
  const errors = collectPageErrors(page);
  const host = await installPageHost(page, {
    answers: {
      ...libraryAnswers(CUSTOM_ALBUMS),
      ...patternAnswers({ '[%sort%]': { Alpha: '2', Beta: '10' } }, ['$if(']),
    },
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await expect(page.locator('[data-album-tile]')).toHaveCount(3);
  await page.locator('[data-album-tool="sort"]').click();
  await page.locator('[data-sort-field="custom"]').click();
  const dialog = page.locator('[data-pattern-dialog="sort"]');
  const editor = dialog.locator('[data-query-editor="sort"] textarea');
  const save = dialog.locator('[data-pattern-save]');
  await expect(editor).toBeFocused();
  await expect(save).toBeDisabled();

  await editor.fill('$if(');
  await expect(dialog.locator('[data-pattern-preview]')).toContainText('无法解析这个字符串');
  await expect(save).toBeDisabled();

  await editor.fill('[%sort%]');
  await expect(dialog.locator('[data-pattern-sample]')).toHaveText([
    /^Alpha2$/,
    /^Beta10$/,
    /^Gamma—$/,
  ]);
  const held = host.hold('config.set');
  await save.click();
  await expect.poll(() => held.pending.map((call) => call['key'])).toContain(PATTERNS_KEY);
  held.respond(
    held.pending.findIndex((call) => call['key'] === PATTERNS_KEY),
    hostFailure('OPERATION_FAILED'),
  );
  held.release();
  await expect(dialog.getByRole('alert')).toHaveText('字符串已生效，但未能保存');
  await expect.poll(() => tileOrder(page)).toEqual(SORTED);

  await save.click();
  await expect(dialog).toHaveCount(0);
  expect(host.config.get(PATTERNS_KEY)).toEqual({ version: 1, sort: '[%sort%]', section: '' });
  expect(errors).toEqual([]);
});

test('封面墙统计探测和读取失败均可重试，恢复后按播放次数重排', async ({ page }) => {
  const errors = collectPageErrors(page);
  const albums = [albumRow('New', 'Artist'), albumRow('Old', 'Artist')];
  const host = await installPageHost(page, {
    answers: {
      ...libraryAnswers(albums),
      config: { getComponents: hostFailure('OPERATION_FAILED') },
      titleformat: { evalBatch: hostFailure('OPERATION_FAILED') },
    },
    config: { 'defaultTheme.browser.wallSort.v1': { field: 'playCount', descending: true } },
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  const notice = page.locator('[data-album-notice="stats"]');
  await expect(notice).toContainText('播放统计组件检查失败');
  host.answer('config.getComponents', {
    success: true,
    count: 1,
    components: [{ name: 'Playback Statistics', filename: 'foo_playcount.dll', version: '3.1' }],
  });
  await notice.getByRole('button', { name: '重试' }).click();
  await expect(notice).toContainText('播放统计信息读取失败');
  host.answer('titleformat.evalBatch', (params) => {
    const paths = Array.isArray(params['paths'])
      ? params['paths'].filter((path): path is string => typeof path === 'string')
      : [];
    const results = paths.map((path) => ({
      path,
      success: true,
      result: `2024-01-01 00:00:00|||${path.includes('Old') ? 10 : 1}`,
    }));
    return {
      success: true,
      pattern: String(params['pattern']),
      results,
      total: results.length,
      successCount: results.length,
      errorCount: 0,
    };
  });
  await notice.getByRole('button', { name: '重试' }).click();
  await expect(notice).toHaveCount(0);
  await expect
    .poll(() =>
      page.locator('[data-album-tile]').evaluateAll((tiles) =>
        tiles
          .map((tile) => ({ text: tile.textContent, x: tile.getBoundingClientRect().x }))
          .sort((a, b) => a.x - b.x)
          .map((tile) => tile.text),
      ),
    )
    .toEqual([expect.stringContaining('Old'), expect.stringContaining('New')]);
  expect(errors).toEqual([]);
});
