import { expect, test, type Locator, type Page } from '@playwright/test';
import { onlineLog, openOnlineHarness } from '../fixtures/onlinePage.ts';
import { collectPageErrors } from '../fixtures/pageHost.ts';

// 结果页的来源菜单：试验页里 `lx=hosted` 时 lxserver 装好，可选来源有 QQ 音乐、酷我、酷狗、咪咕

test.use({ screenshot: 'off' });

const results = (page: Page) => page.locator('[data-online-results]');
const rows = (page: Page) => results(page).locator('[data-online-track]');
/** 当前平台自己的行，不含补进来的别的平台的歌 */
const ownRows = (page: Page) =>
  results(page).locator('[data-online-track]:not(:has([data-elsewhere]))');
const sourceButton = (page: Page) => page.locator('[data-search-source]');
const HOSTED = { lx: 'hosted' } as const;

/** 按查询词发的搜索；逐首核对别的平台的歌时查的是曲名，不在内 */
const searches = async (page: Page) =>
  (await onlineLog(page)).flatMap((entry) =>
    typeof entry === 'object' &&
    entry !== null &&
    Reflect.get(entry, 'kind') === 'search' &&
    Reflect.get(entry, 'query') === 'Nujabes'
      ? [
          {
            platform: Reflect.get(entry, 'platform'),
            type: Reflect.get(entry, 'type'),
            cursor: Reflect.get(entry, 'cursor'),
          },
        ]
      : [],
  );

async function choose(page: Page, name: string) {
  await sourceButton(page).click();
  await page.getByRole('menuitemradio', { name, exact: true }).click();
}

test('来源菜单列出全部来源、媒体库与各平台，缺省合看；只看一边时另一边不出', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = collectPageErrors(page);
  await openOnlineHarness(page, { ...HOSTED, view: 'page' });
  const online = page.locator('[data-online-section]');
  await expect(sourceButton(page)).toHaveAccessibleName('来源：全部来源');
  await expect(online).toBeVisible();
  await sourceButton(page).click();
  const items = page.getByRole('menuitemradio');
  await expect(items).toHaveText([
    '全部来源',
    '媒体库',
    '网易云',
    'QQ 音乐',
    '酷我',
    '酷狗',
    '咪咕',
  ]);
  await expect(page.getByRole('menuitemradio', { name: '全部来源' })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(items).toHaveCount(0);
  await expect(sourceButton(page)).toBeFocused();

  await choose(page, '媒体库');
  await expect(sourceButton(page)).toHaveText('媒体库');
  await expect(online).toHaveCount(0);
  await expect(page.getByRole('tab', { name: '歌单', exact: true })).toHaveCount(0);
  await choose(page, '酷我');
  await expect(rows(page).first()).toContainText('KW Track');
  await expect(sourceButton(page)).toHaveText('酷我');
  await choose(page, '全部来源');
  await expect(online).toHaveAccessibleName('酷我');
  expect(errors).toEqual([]);
});

test('托管的 lxserver 没有启用的音源时，其他平台置灰并写原因，选不上', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openOnlineHarness(page, { ...HOSTED, lxsources: 'none' });
  await sourceButton(page).click();
  const kuwo = page.getByRole('menuitemradio', { name: '酷我' });
  await expect(kuwo).toBeDisabled();
  await kuwo.hover({ force: true });
  await expect(page.getByRole('tooltip')).toHaveText('没有启用支持酷我的音源');
  await kuwo.click({ force: true });
  await expect(sourceButton(page)).toHaveText('网易云');
  expect((await searches(page)).every((entry) => entry.platform === 'wy')).toBe(true);
});

test('选酷我：只按曲目搜它，艺人、专辑、歌单与 MV 页签置灰并写事实，点了不起作用', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openOnlineHarness(page, HOSTED);
  await expect(rows(page).first()).toBeVisible();
  await choose(page, '酷我');
  await expect(sourceButton(page)).toHaveText('酷我');
  // 「全部」里第一首是最佳匹配，不在列表里
  await expect(page.locator('[data-online-best]')).toContainText('KW Track 01');
  await expect(rows(page).first()).toContainText('KW Track 02');
  const sent = (await searches(page)).filter((entry) => entry.platform === 'kw');
  expect(sent).toEqual([{ platform: 'kw', type: 'track', cursor: null }]);
  const tab = (name: string) => page.getByRole('tab', { name, exact: true });
  for (const name of ['艺人', '专辑', '歌单', 'MV']) {
    await expect(tab(name)).toHaveAttribute('aria-disabled', 'true');
    await tab(name).click({ force: true });
    await expect(tab('全部')).toHaveAttribute('aria-selected', 'true');
  }
  await tab('艺人').hover();
  await expect(page.getByRole('tooltip')).toHaveText('酷我不提供艺人搜索');
  await expect(tab('曲目')).toBeEnabled();
  expect((await searches(page)).filter((entry) => entry.platform === 'kw')).toHaveLength(1);
});

test('当前是专辑分类时换到酷我，落到「曲目」', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openOnlineHarness(page, { ...HOSTED, category: 'albums' });
  await expect(page.getByRole('tab', { name: '专辑', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await choose(page, '酷我');
  await expect(page.getByRole('tab', { name: '曲目' })).toHaveAttribute('aria-selected', 'true');
  await expect(ownRows(page).first()).toContainText('KW Track 01');
  // 列表放得下时会接着取下一页；酷我只被问过曲目
  const kuwo = (await searches(page)).filter((entry) => entry.platform === 'kw');
  expect(kuwo.length).toBeGreaterThan(0);
  expect(kuwo.every((entry) => entry.type === 'track')).toBe(true);
});

test('切回网易云不重搜，结果还在', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openOnlineHarness(page, { ...HOSTED, category: 'tracks' });
  await expect(page.getByRole('tab', { name: '曲目', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(rows(page).first()).toContainText('Track 01');
  await choose(page, '酷我');
  await expect(ownRows(page).first()).toContainText('KW Track 01');
  // 酷我没有的歌从网易云补上，这一次也搜网易云；等它搜完再数
  await expect(results(page).getByText('其他平台上的歌曲')).toBeVisible();
  const before = (await searches(page)).filter((entry) => entry.platform === 'wy').length;
  await choose(page, '网易云');
  await expect(sourceButton(page)).toHaveText('网易云');
  await expect(page.getByRole('tab', { name: '曲目', exact: true })).toBeVisible();
  await expect(rows(page).first()).toContainText('Track 01');
  expect((await searches(page)).filter((entry) => entry.platform === 'wy')).toHaveLength(before);
});

test('其他平台的曲目可续页：平台不给总数也照样续页', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openOnlineHarness(page, { ...HOSTED, category: 'tracks' });
  await choose(page, '酷我');
  await expect(page.getByRole('tab', { name: '曲目', exact: true })).toBeVisible();
  const cursors = async () =>
    (await searches(page)).filter((entry) => entry.platform === 'kw').map((entry) => entry.cursor);
  await expect
    .poll(async () => {
      const seen = await cursors();
      if (seen.length < 2) await results(page).evaluate((el) => el.scrollTo(0, el.scrollHeight));
      return seen;
    })
    .toEqual([null, '20']);
  await results(page).evaluate((element) => element.scrollTo(0, element.scrollHeight));
  await expect(rows(page).last()).toContainText('KW Track 25');
});

test('窄窗口下分类收成下拉，不溢出，置灰项仍写事实', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 800 });
  await openOnlineHarness(page, HOSTED);
  const controls = page.locator('[data-online-controls]');
  await expect(page.locator('[data-search-category]')).toBeVisible();
  await expect(sourceButton(page)).toBeVisible();
  await expect(page.getByRole('tab')).toHaveCount(0);
  expect(await controls.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
    true,
  );
  await choose(page, '酷我');
  await page.locator('[data-search-category]').click();
  const artists = page.getByRole('menuitemradio', { name: '艺人', exact: true });
  await expect(artists).toBeDisabled();
  await artists.hover({ force: true });
  await expect(page.getByRole('tooltip')).toHaveText('酷我不提供艺人搜索');
});

test('酷我的「全部」只有曲目一节，署名是纯文字，右键菜单的「转到」置灰', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openOnlineHarness(page, HOSTED);
  await choose(page, '酷我');
  const view = results(page);
  await expect(view.getByRole('heading', { name: '曲目', exact: true })).toBeVisible();
  for (const name of ['艺人', '专辑', '歌单', 'MV'])
    await expect(view.getByRole('heading', { name, exact: true })).toHaveCount(0);
  await expect(page.locator('[data-online-empty]')).toHaveCount(0);
  // 署名没有平台 ID，不可点；曲名可点
  const row = rows(page).first();
  await expect(row.getByRole('button', { name: 'KW Track 02', exact: true })).toBeVisible();
  await expect(row.getByRole('button', { name: 'Nujabes', exact: true })).toHaveCount(0);
  await rows(page).first().click({ button: 'right' });
  const menu = page.locator('[data-online-menu]');
  await expect(menu.getByRole('menuitem', { name: '转到专辑' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await expect(menu.getByRole('menuitem', { name: '转到艺人' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
});

test('酷我搜索失败时整页写「酷我搜索失败」并给重试，网易云不受影响', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openOnlineHarness(page, { ...HOSTED, platformfail: 'kw' });
  await choose(page, '酷我');
  const empty = page.locator('[data-online-empty]');
  await expect(empty).toContainText('酷我搜索失败');
  await expect(empty.getByRole('button', { name: '重试' })).toBeVisible();
  await empty.getByRole('button', { name: '重试' }).click();
  await expect(empty).toContainText('酷我搜索失败');
  await choose(page, '网易云');
  await expect(page.getByRole('tab', { name: '曲目', exact: true })).toBeVisible();
  await expect(empty).toHaveCount(0);
});

test('哔哩哔哩：视频与多 P 视频排成图块、页签换名，视频的菜单能播放并打开视频，多 P 视频的页头写分 P 与上传者', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = collectPageErrors(page);
  await openOnlineHarness(page, { bl: 'package' });
  await choose(page, '哔哩哔哩');
  for (const name of ['视频', '多 P 视频'])
    await expect(page.getByRole('tab', { name, exact: true })).toBeVisible();
  // 视频已经单独一类，不另列 MV
  await expect(page.getByRole('tab', { name: 'MV', exact: true })).toHaveCount(0);
  const video = results(page).locator('[data-online-video="BV2_1"]');
  await expect(video).toContainText('UP 2');
  await expect(video).toContainText('2.4万次播放');
  await video.getByRole('button', { name: 'BL Video 2' }).click({ button: 'right' });
  await page
    .locator('[data-online-menu]')
    .getByRole('menuitem', { name: '播放并打开视频' })
    .click();
  await expect(page.locator('[data-online-harness]')).toHaveAttribute('data-place', 'video');
  const played = (await onlineLog(page)).filter(
    (entry) => typeof entry === 'object' && entry !== null && Reflect.get(entry, 'kind') === 'play',
  );
  expect(played).toHaveLength(1);
  await page.evaluate(() => Reflect.get(window, '__onlineBack')?.());

  const list = results(page).locator('[data-online-video-list="BV9"]');
  await expect(list).toContainText('3P');
  await list.getByRole('button', { name: 'BL Live' }).click();
  await expect(page.getByRole('heading', { name: 'BL Live' })).toBeVisible();
  for (const text of ['UP 9', '3P', '1:30:00'])
    await expect(page.getByText(text, { exact: true }).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('专辑分类里别的平台的专辑排成一行，各列与下面自己的结果对齐，放不下时可翻页', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = collectPageErrors(page);
  await openOnlineHarness(page, { category: 'albums', qq: 'package', otheralbums: 'on' });
  const elsewhere = page.getByRole('list', { name: '其他平台上的专辑' });
  const own = page.getByRole('list', { name: '专辑', exact: true });
  /** 第一行各张的左缘与右缘 */
  const firstRow = (list: Locator) =>
    list.getByRole('listitem').evaluateAll((cells) => {
      const boxes = cells.map((cell) => cell.getBoundingClientRect());
      return boxes
        .filter(({ top }) => top === boxes[0]?.top)
        .flatMap((box) => [box.left, box.right]);
    });
  for (const width of [1400, 1000, 640]) {
    await page.setViewportSize({ width, height: 800 });
    // 列对齐就是这里要保证的行为。网格的边长取整、余下的分进间距，横排行不取整，两者相差不到 2 像素
    await expect(async () => {
      const columns = await firstRow(own);
      const above = await firstRow(elsewhere);
      expect(columns.length).toBeGreaterThan(2);
      expect(above).toHaveLength(8 * 2);
      expect(columns.filter((x, at) => Math.abs(x - (above[at] ?? NaN)) >= 2)).toEqual([]);
    }).toPass();
  }
  const last = elsewhere.getByRole('listitem').last();
  await expect(last).not.toBeInViewport();
  while (await page.getByRole('button', { name: '下一页' }).isEnabled())
    await page.getByRole('button', { name: '下一页' }).click();
  await expect(last).toBeInViewport({ ratio: 0.9 });
  expect(errors).toEqual([]);
});
