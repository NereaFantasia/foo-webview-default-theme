import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  albumTracksAnswer,
  libraryAnswers,
  manyAlbums,
  SAMPLE_ALBUMS,
} from '../fixtures/albumLibrary.ts';
import { STEADY_SCALE } from '../../src/motion/steadyText.ts';
import { collectPageErrors, installPageHost, type PageHost } from '../fixtures/pageHost.ts';

// 封面墙的下拉：单击开合、同一行换一张、换行、自动滚动、减弱动效、键盘与收起的几种情形
// 专辑按名字平铺，1280 宽时一行五块；替身每张答两首

const tiles = (page: Page) => page.locator('[data-album-tile]');
const tile = (page: Page, name: string) => tiles(page).filter({ hasText: name });
const grid = (page: Page) => page.locator('[data-album-wall]');
const slots = (page: Page) => page.locator('[data-fold-slot]');
const panel = (page: Page) => page.locator('[data-album-dropdown]');
const tracks = (page: Page) => page.locator('[data-dropdown-track]');

let errors: string[] = [];

async function start(
  page: Page,
  albums = SAMPLE_ALBUMS,
  options: { reducedMotion?: 'reduce' } = {},
): Promise<PageHost> {
  errors = collectPageErrors(page);
  if (options.reducedMotion) await page.emulateMedia({ reducedMotion: options.reducedMotion });
  const host = await installPageHost(page, { answers: libraryAnswers(albums) });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await expect(tiles(page).first()).toBeVisible();
  return host;
}

/**
 * 面板此刻露出多高：底的下沿离面板顶边多远。底比画面多出 2 像素，边画在图层里面
 */
function visibleOf(slot: Locator): Promise<number> {
  return slot.evaluate((element) => {
    const sheet = element.querySelector('[data-dropdown-sheet]');
    const bottom = sheet?.getBoundingClientRect().bottom ?? Number.NaN;
    return Math.round(bottom - 2 - element.getBoundingClientRect().top);
  });
}

/** 面板高：条目流里给它留的高，第 0 帧就到终值 */
function panelOf(slot: Locator): Promise<number> {
  return slot.evaluate((element) =>
    parseFloat(getComputedStyle(element).getPropertyValue('--panel-height')),
  );
}

/**
 * 在页面里逐帧记一个值，直到下拉的动画播完、连续几帧不变或超时，答每一帧的值
 * `visible` 是第一条下拉露出多高，还没有下拉时是 NaN；`scroll` 是墙看上去滚到哪：滚动位置起步时就到终值，
 * 由整面墙的平移补回来，所以量内容顶边。给了 `after` 就等匹配它的元素出现以后才判断停没停：点击之前就开始
 * 记时，点击前那几帧不变不算停
 */
function sample(page: Page, read: 'visible' | 'scroll', after?: string): Promise<number[]> {
  return page.evaluate(
    ({ read, after }) =>
      new Promise<number[]>((resolve) => {
        const values: number[] = [];
        let armed = after === undefined ? 0 : -1;
        const end = performance.now() + 2000;
        const frame = () => {
          const wall = document.querySelector<HTMLElement>('[data-album-wall]');
          const slot = wall?.querySelector('[data-fold-slot]');
          const sheet = slot?.querySelector('[data-dropdown-sheet]');
          const topOf = (element: Element) => element.getBoundingClientRect().top;
          let value = Number.NaN;
          if (read === 'visible' && slot && sheet)
            value = Math.round(sheet.getBoundingClientRect().bottom - 2 - topOf(slot));
          if (read === 'scroll' && wall?.firstElementChild)
            value = Math.round(topOf(wall) - topOf(wall.firstElementChild));
          values.push(value);
          const moving = wall
            ?.getAnimations({ subtree: true })
            .some((one) => one.playState === 'running' && one.effect?.getTiming().fill === 'both');
          if (armed < 0 && after !== undefined && document.querySelector(after))
            armed = values.length - 1;
          const recent = armed < 0 ? [] : values.slice(armed);
          const still =
            !moving &&
            recent.length > 8 &&
            recent.slice(-8).every((seen) => seen === values.at(-1));
          if (still || performance.now() > end) resolve(values);
          else requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      }),
    { read, after },
  );
}

/** 等底开始平移，答它各个关键帧里的缩放，去掉重复 */
function sheetScales(page: Page): Promise<unknown[]> {
  return page.evaluate(
    () =>
      new Promise<unknown[]>((resolve) => {
        const look = () => {
          const effect = document
            .querySelector('[data-dropdown-sheet]')
            ?.getAnimations()[0]?.effect;
          if (effect instanceof KeyframeEffect)
            resolve([...new Set(effect.getKeyframes().map((frame) => frame['scale']))]);
          else requestAnimationFrame(look);
        };
        look();
      }),
  );
}

test.afterEach(() => {
  expect(errors).toEqual([]);
});

test('单击封面在这一行下面展开下拉：先露出一截，逐帧长到面板高；下面的行跟着让位', async ({
  page,
}) => {
  await start(page);
  const below = tile(page, 'Revolver');
  // 按内容坐标量：面板到了高度上限时视口会跟着往下滚一点
  const topOf = () =>
    below.evaluate((element) => {
      const wall = element.closest<HTMLElement>('[data-album-wall]');
      return element.getBoundingClientRect().top + (wall?.scrollTop ?? 0);
    });
  const before = await topOf();
  // 点击之前就开始逐帧记：等断言通过再记，展开已经走完了。下拉出现之前记的是 NaN，滤掉
  const opening = sample(page, 'visible');
  const steady = sheetScales(page);
  await tile(page, 'Blue Train').click();
  await expect(slots(page)).toHaveCount(1);
  // 曲目在展开途中才画，平移不带这点缩放，停稳后文字发虚
  expect(await steady).toEqual([String(STEADY_SCALE)]);
  const values = (await opening).filter((value) => !Number.isNaN(value));
  const height = await panelOf(slots(page));
  expect(values.at(-1)).toBe(height);
  // 中间至少有一帧在半路上：不是一步到位
  expect(values.some((value) => value > 0 && value < height)).toBe(true);
  await expect(panel(page)).toContainText('Blue Train');
  await expect(panel(page)).toContainText('John Coltrane');
  await expect(tracks(page)).toHaveCount(2);
  await expect(panel(page).getByText('1957', { exact: true })).toBeVisible();
  await expect(panel(page).getByText('Jazz', { exact: true })).toBeVisible();
  const after = await topOf();
  expect(after - before).toBeCloseTo(height + 16, 0);
});

test('再点同一张收起；双击的第二下不算，下拉开着、这张照样起播', async ({ page }) => {
  const host = await start(page);
  await tile(page, 'Blue Train').click();
  await expect(tracks(page)).toHaveCount(2);
  await tile(page, 'Blue Train').click();
  await expect(slots(page)).toHaveCount(0);

  await tile(page, 'Kind of Blue').dblclick();
  await expect.poll(() => host.callsTo('playlist.playTrack').length).toBe(1);
  await expect(slots(page)).toHaveCount(1);
  await expect(panel(page)).toContainText('Kind of Blue');
});

test('同一行换一张：不收起，同一条下拉换成新的内容，不压暗的换成新的那张', async ({ page }) => {
  await start(page);
  await tile(page, 'Abbey Road').click();
  await expect(tracks(page)).toHaveCount(2);
  const id = await slots(page).getAttribute('data-fold-slot');
  await expect(tile(page, 'Abbey Road')).toHaveAttribute('data-unfolded', 'true');
  await tile(page, 'Kind of Blue').click();
  await expect(panel(page)).toHaveAttribute('data-album-dropdown', /^Kind of Blue/);
  await expect(slots(page)).toHaveCount(1);
  expect(await slots(page).getAttribute('data-fold-slot')).toBe(id);
  await expect(tile(page, 'Kind of Blue')).toHaveAttribute('data-unfolded', 'true');
  await expect(page.locator('[data-unfolded]')).toHaveCount(1);
  await expect(
    panel(page).locator('[aria-hidden="true"]').filter({ hasText: 'Abbey' }),
  ).toHaveCount(0);
});

test('换到别的行：旧的收起、新的展开，收完只剩新的一条；别的图块仍旧压暗', async ({ page }) => {
  await start(page);
  await tile(page, 'Abbey Road').click();
  await expect(tracks(page)).toHaveCount(2);
  await tile(page, 'Revolver').click();
  await expect(slots(page)).toHaveCount(1);
  await expect(panel(page)).toHaveAttribute('data-album-dropdown', /^Revolver/);
  await expect(tile(page, 'Revolver')).toHaveAttribute('data-unfolded', 'true');
  await expect(tile(page, 'Revolver')).toHaveCSS('opacity', '1');
  await expect(tile(page, 'Abbey Road')).not.toHaveCSS('opacity', '1');
});

test('下拉放不下：展开的同时墙平滑滚到下拉底边贴视口底边；用户一滚就停', async ({ page }) => {
  await start(page, manyAlbums(60));
  const target = tiles(page).filter({ hasText: 'Album 00015' });
  // 点击之前就开始逐帧记：等断言或点击返回再记，负载高时展开与跟滚已经走完
  const opening = sample(page, 'scroll', '[data-fold-slot]');
  await target.click();
  const scrolled = await opening;
  expect(scrolled.at(-1)).toBeGreaterThan(0);
  expect(scrolled.some((value) => value > 0 && value < (scrolled.at(-1) ?? 0))).toBe(true);
  const bottom = await slots(page).evaluate((element) => element.getBoundingClientRect().bottom);
  const viewport = await grid(page).evaluate((element) => element.getBoundingClientRect().bottom);
  expect(bottom).toBeLessThanOrEqual(viewport);

  await tiles(page).filter({ hasText: 'Album 00015' }).click();
  await expect(slots(page)).toHaveCount(0);
  await grid(page).evaluate((element) => element.scrollTo({ top: 0 }));
  await tiles(page).filter({ hasText: 'Album 00015' }).click();
  await page.mouse.wheel(0, -1);
  const stopped = await sample(page, 'scroll');
  expect(stopped.at(-1)).toBeLessThan(scrolled.at(-1) ?? 0);
});

test('减弱动效：展开直接到位，没有半路上的帧', async ({ page }) => {
  await start(page, SAMPLE_ALBUMS, { reducedMotion: 'reduce' });
  await tile(page, 'Blue Train').click();
  await expect(slots(page)).toHaveCount(1);
  const values = await sample(page, 'visible');
  const height = await panelOf(slots(page));
  expect(values.every((value) => value === height)).toBe(true);
});

test('空格开合焦点那张；Tab 进下拉的曲目，上下键选曲、回车从这一首起播，Esc 收起', async ({
  page,
}) => {
  const host = await start(page);
  await grid(page).focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press(' ');
  await expect(slots(page)).toHaveCount(1);
  await expect(tracks(page)).toHaveCount(2);
  await page.keyboard.press('Tab');
  await expect(page.locator('[data-dropdown-tracks]')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(tracks(page).nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect
    .poll(() => host.callsTo('playlist.playTrack'))
    .toEqual([expect.objectContaining({ index: 1 })]);
  await page.keyboard.press('Escape');
  await expect(slots(page)).toHaveCount(0);
  await expect(grid(page)).toBeFocused();

  await page.keyboard.press(' ');
  await expect(slots(page)).toHaveCount(1);
  await page.keyboard.press(' ');
  await expect(slots(page)).toHaveCount(0);
});

test('✕ 收起；右键一首曲目出只作用于它的菜单', async ({ page }) => {
  await start(page);
  await tile(page, 'Moanin').click();
  await expect(tracks(page)).toHaveCount(2);
  await tracks(page).nth(1).click({ button: 'right' });
  const menu = page.locator('[data-album-menu]');
  await expect(menu.locator('[data-menu-caption]')).toContainText('Moanin 2');
  await expect(menu.locator('[data-action="open-detail"]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.locator('[data-dropdown-close]').click();
  await expect(slots(page)).toHaveCount(0);
});

test('这张被过滤掉、换了排序就收起；切到列表形态再切回来还开着、直接到位', async ({ page }) => {
  const host = await start(page);
  const filter = page.locator('input[data-query-input]');
  await tile(page, 'Moanin').click();
  await expect(slots(page)).toHaveCount(1);
  // 过滤词的曲目级命中回来、条目流排定之后才算被过滤掉
  await filter.fill('blue');
  await expect.poll(() => host.callsTo('library.search').length).toBe(1);
  await expect(tiles(page)).toHaveCount(2);
  await filter.fill('');
  await expect(tiles(page)).toHaveCount(SAMPLE_ALBUMS.length);
  await expect(slots(page)).toHaveCount(0);

  await tile(page, 'Moanin').click();
  await expect(slots(page)).toHaveCount(1);
  await page.locator('[data-album-tool="sort"]').click();
  await page.locator('[data-sort-field="year"]').click();
  await page.locator('[data-album-tool="sort"]').click();
  await page.getByRole('menuitemradio', { name: '降序', exact: true }).click();
  await expect(slots(page)).toHaveCount(0);

  await tile(page, 'Moanin').click();
  await expect(tracks(page)).toHaveCount(2);
  await page.locator('[data-album-tool="view"]').click();
  await page.getByRole('tab', { name: '列表', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('treegrid', { name: '专辑列表' })).toBeVisible();
  await page.locator('[data-album-tool="view"]').click();
  await page.getByRole('tab', { name: '封面墙', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveAttribute('data-album-dropdown', /^Moanin/);
  expect(await visibleOf(slots(page))).toBe(await panelOf(slots(page)));
});

test('离开专辑页再从历史回来：下拉开着的那张直接到位，不播动画', async ({ page }) => {
  await start(page);
  await tile(page, 'The Wall').click();
  await expect(tracks(page)).toHaveCount(2);
  await tile(page, 'The Wall').click({ button: 'right' });
  await page.locator('[data-album-menu] [data-action="open-detail"]').click();
  await expect(page.locator('[data-page="album"] h1')).toHaveText('The Wall');
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(panel(page)).toHaveAttribute('data-album-dropdown', /^The Wall/);
  const values = await sample(page, 'visible');
  const height = await panelOf(slots(page));
  expect(values.every((value) => value === height)).toBe(true);
});

test('单曲的艺人署名很长：标题后面照样露出署名的开头，不是只剩一个省略号', async ({ page }) => {
  const host = await start(page);
  const artists = Array.from({ length: 8 }, (_, at) => `鸣潮先约电台/jixwang/艺人${at}`);
  host.answer('library.getAlbumTracks', (params) => {
    const answer = albumTracksAnswer(params);
    if (answer.success === false) return answer;
    const rows = answer.tracks.map((track) => ({ ...track, artist: artists.join(', '), artists }));
    return { ...answer, tracks: rows, items: rows };
  });
  await tile(page, 'The Wall').click();
  // 按名字找：指针停在行上时行里的播放键也是按键
  const credit = tracks(page)
    .first()
    .getByRole('button', { name: /^鸣潮先约电台/ });
  await expect(credit).toHaveCount(1);
  // 展开到位再量：半路上署名还在墙下面
  const height = await panelOf(slots(page));
  await expect.poll(() => visibleOf(slots(page))).toBe(height);
  // 署名起点那一点落在署名上；署名被整个省略掉时，那一点是标题行本身
  const onCredit = await credit.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + 4, box.top + box.height / 2);
    return hit?.closest('[role="button"]') === element;
  });
  expect(onCredit).toBe(true);
  expect(errors).toEqual([]);
});

test('单击下拉里的曲名去它的单曲页，按住 Ctrl 单击曲名是加选', async ({ page }) => {
  const host = await start(page, SAMPLE_ALBUMS, { reducedMotion: 'reduce' });
  await tile(page, 'The Wall').click();
  const name = (index: number) =>
    tracks(page)
      .nth(index)
      .getByRole('button', { name: /^The Wall/ });
  await name(0).click({ modifiers: ['Control'] });
  await name(1).click({ modifiers: ['Control'] });
  await expect(tracks(page).and(page.locator('[aria-selected="true"]'))).toHaveCount(2);
  await name(1).click();
  await expect(
    page.locator('[data-page="song"]').getByRole('heading', { name: 'The Wall 2' }),
  ).toBeVisible();
  expect(host.callsTo('playlist.playTrack')).toEqual([]);
  expect(errors).toEqual([]);
});
