import { expect, test, type Page } from '@playwright/test';
import { TRACK_SORT } from '../../src/track/trackSort.ts';
import { hostFailure } from '../fixtures/hostAnswers.ts';
import { openSongs, SONG_TRACKS } from '../fixtures/songsPage.ts';

// 歌曲页：从侧边栏进、按宿主排好的顺序画整库，搜索框按词与按查询筛、左侧筛选栏、列头排序、双击按查询
// 填表起播、专辑格进详情页

const queries = (calls: readonly Record<string, unknown>[]) => calls.map((call) => call['query']);
const header = (page: Page, name: string) =>
  page.locator('[data-page="songs"]').getByRole('columnheader', { name });

test('侧边栏的歌曲能点，进来按艺术家排整库；页头写首数与总长，列头是缺省的七列 @smoke', async ({
  page,
}) => {
  const songs = await openSongs(page);
  await expect(songs.subtitle).toHaveAttribute('data-tip', /^8 首\u2003\d+ 分钟$/);
  expect(await songs.titles()).toEqual([
    'Workinonit',
    'Time: The Donut of the Heart',
    'Angel',
    'Teardrop',
    'Feather',
    'Luv (sic) Part 3',
    'Sour Times',
    'Glory Box',
  ]);
  for (const name of ['标题', '艺人', '专辑', '年份', '流派', '评分', '时长']) {
    await expect(header(page, name)).toBeVisible();
  }
  expect(songs.host.callsTo('library.query')).toEqual([
    { query: 'ALL', sort: TRACK_SORT.artist, limit: 1_000_000, fields: ['handle'] },
  ]);
  expect(songs.errors).toEqual([]);
});

test('按词过滤：宿主按词查，副题接全库首数；Esc 清空回到整库', async ({ page }) => {
  const songs = await openSongs(page);
  await songs.box.fill('massive');
  await expect(songs.subtitle).toContainText('2 首');
  await expect(songs.subtitle).toContainText('全库 8 首');
  expect(await songs.titles()).toEqual(['Angel', 'Teardrop']);
  expect(queries(songs.host.callsTo('library.query')).at(-1)).toContain('title HAS "massive"');
  await songs.box.press('Escape');
  await expect(songs.box).toHaveValue('');
  await expect(songs.subtitle).toHaveText(/^8 首/);
  expect(songs.errors).toEqual([]);
});

test('字段菜单末项切到高级查询：报错时保留上次结果，说明直接打开语法参考面板；回到普通搜索', async ({
  page,
}) => {
  const songs = await openSongs(page);
  await songs.view.locator('[data-query-scope]').click();
  await page.locator('[data-query-mode="advanced"]').click();
  await songs.box.fill('%bitrate GREATER 900 AND');
  await expect(songs.view.locator('[data-query-scope="advanced"]')).toHaveText('查询有误');
  await expect(songs.box).toHaveAttribute('aria-invalid', 'true');
  const hint = songs.view.locator('[data-songs-invalid]');
  await expect(hint).toContainText('显示上次的 8 首结果');
  expect(await songs.titles()).toHaveLength(8);
  // 一下就开参考面板，不再先开菜单、要点第二下
  await hint.getByRole('button', { name: '语法参考' }).click();
  await expect(page.locator('[data-syntax-reference]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-syntax-reference]')).toHaveCount(0);
  await songs.view.locator('[data-query-scope]').click();
  await page.locator('[data-query-mode="text"]').click();
  await expect(songs.view.locator('[data-query-scope="all"]')).toBeVisible();
  await songs.box.fill('massive');
  await expect(songs.box).not.toHaveAttribute('aria-invalid', 'true');
  await expect(songs.subtitle).toContainText('2 首');
  expect(songs.errors).toEqual([]);
});

test('筛选栏的常用：勾「无损」叠加为条件；收起筛选栏后由条件行列出，✕ 去掉', async ({ page }) => {
  const songs = await openSongs(page);
  const toggle = songs.view.locator('[data-filter-toggle]');
  await toggle.click();
  const lossless = page.locator('[data-preset-chips] [data-preset="lossless"]');
  await lossless.click();
  await expect(songs.subtitle).toContainText('7 首');
  expect(queries(songs.host.callsTo('library.query')).at(-1)).toBe('%__encoding% IS lossless');
  await expect(lossless).toHaveAttribute('aria-pressed', 'true');
  const chip = songs.view.locator('[data-query-condition="preset:lossless"]');
  await expect(chip).toHaveCount(0);
  await toggle.click();
  await expect(page.locator('[data-filter-pane]')).toHaveCount(0);
  await expect(chip).toBeVisible();
  await songs.view.getByRole('button', { name: '移除「无损」' }).click();
  await expect(chip).toHaveCount(0);
  await expect(songs.subtitle).toHaveText(/^8 首/);
  expect(songs.errors).toEqual([]);
});

test('Alt+下箭头打开搜索范围菜单，选「标题」后框尾写标题', async ({ page }) => {
  const songs = await openSongs(page);
  await songs.box.focus();
  await songs.box.press('Alt+ArrowDown');
  const menu = page.getByRole('menu', { name: '搜索范围' });
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitemradio', { name: '标题', exact: true }).click();
  await expect(menu).toHaveCount(0);
  await expect(songs.view.locator('[data-query-scope="title"]')).toHaveText('标题');
  expect(songs.errors).toEqual([]);
});

test('点列头按标题排、再点换成降序；降序不再问宿主', async ({ page }) => {
  const songs = await openSongs(page);
  await header(page, '标题').click();
  await expect
    .poll(() => songs.titles())
    .toEqual([...SONG_TRACKS].map((track) => track.title).sort((a, b) => a.localeCompare(b)));
  const asked = songs.host.callsTo('library.query').length;
  expect(songs.host.callsTo('library.query').at(-1)).toMatchObject({ sort: TRACK_SORT.title });
  await header(page, '标题').click();
  await expect.poll(async () => (await songs.titles())[0]).toBe('Workinonit');
  expect(songs.host.callsTo('library.query')).toHaveLength(asked);
  expect(songs.errors).toEqual([]);
});

test('命令栏的排序：选字段按它向宿主要顺序，菜单里换方向不再问宿主，列头记号跟着变', async ({
  page,
}) => {
  const songs = await openSongs(page);
  const menu = page.locator('[data-page="songs"] [data-sort-menu]');
  await menu.click();
  await page.locator('[data-sort-field="title"]').click();
  await expect
    .poll(() => songs.titles())
    .toEqual([...SONG_TRACKS].map((track) => track.title).sort((a, b) => a.localeCompare(b)));
  expect(songs.host.callsTo('library.query').at(-1)).toMatchObject({ sort: TRACK_SORT.title });
  await expect(header(page, '标题')).toHaveAttribute('aria-sort', 'ascending');
  const asked = songs.host.callsTo('library.query').length;
  await menu.click();
  await page.getByRole('menuitemradio', { name: '降序', exact: true }).click();
  await expect(header(page, '标题')).toHaveAttribute('aria-sort', 'descending');
  await expect.poll(async () => (await songs.titles())[0]).toBe('Workinonit');
  await menu.click();
  await page.getByRole('menuitemradio', { name: '升序', exact: true }).click();
  await expect(header(page, '标题')).toHaveAttribute('aria-sort', 'ascending');
  expect(songs.host.callsTo('library.query')).toHaveLength(asked);
  expect(songs.errors).toEqual([]);
});

test('单击曲名去它的单曲页、不起播；按住 Ctrl 单击曲名是加选', async ({ page }) => {
  const songs = await openSongs(page);
  const name = (title: string) =>
    songs.row(title).getByRole('button', { name: title, exact: true });
  await name('Feather').click({ modifiers: ['Control'] });
  await name('Luv (sic) Part 3').click({ modifiers: ['Control'] });
  await expect(page.locator('[role="row"][aria-selected="true"]')).toHaveCount(2);
  await name('Feather').click();
  await expect(
    page.locator('[data-page="song"]').getByRole('heading', { name: 'Feather' }),
  ).toBeVisible();
  expect(songs.host.callsTo('playlist.playTrack')).toEqual([]);
});

test('双击一行：按同一串查询与排序在宿主建表，整份换进专用列表，核对那一行再起播 @smoke', async ({
  page,
}) => {
  const songs = await openSongs(page);
  await songs.box.fill('nujabes');
  // 去抖期间表格还是整库，双击按显示的那一份起播；等宿主按词答回来再点
  await expect(songs.subtitle).toHaveText(/^2 首/);
  await songs.row('Luv (sic) Part 3').dblclick();
  await expect.poll(() => songs.host.callsTo('playlist.playTrack').length).toBe(1);
  // 整库副本自己按 ALL 建表读行，不算起播的那一份
  const made = songs.host.callsTo('library.createList').filter((call) => call['query'] !== 'ALL');
  expect(made).toHaveLength(1);
  expect(made[0]).toMatchObject({ sort: TRACK_SORT.artist });
  expect(String(made[0]?.['query'])).toContain('HAS "nujabes"');
  const index = (await songs.titles()).indexOf('Luv (sic) Part 3');
  expect(index).toBe(1);
  expect(songs.host.callsTo('playlist.playTrack')[0]).toMatchObject({ index });
  expect(songs.host.callsTo('library.addListToPlaylist')).toHaveLength(1);
  expect(songs.host.callsTo('library.addToPlaylist')).toEqual([]);
  // 建过的列表都释放了
  await expect
    .poll(() => songs.host.callsTo('library.releaseList').length)
    .toBe(songs.host.callsTo('library.createList').length);
  expect(songs.host.callsTo('playlist.convertToAutoplaylist')).toEqual([]);
  expect(songs.errors).toEqual([]);
});

test('筛选栏：选流派后艺人跟着收窄，换流派去掉对不上的艺人；查找与键盘都能选', async ({ page }) => {
  const songs = await openSongs(page);
  const toggle = songs.view.locator('[data-filter-toggle]');
  await toggle.click();
  const genre = songs.view.locator('[data-facet-column="genre"]');
  const artist = songs.view.locator('[data-facet-column="artist"]');
  await expect(artist.getByRole('option')).toHaveCount(4);
  await genre.getByRole('option', { name: /^Trip-Hop/ }).click();
  await expect(songs.subtitle).toContainText('4 首');
  expect(queries(songs.host.callsTo('library.query')).at(-1)).toBe('genre IS "Trip-Hop"');
  await expect(toggle).toContainText('1');
  await expect(artist.getByRole('option')).toHaveText([/^Massive Attack/, /^Portishead/]);
  await artist.getByRole('option', { name: /^Portishead/ }).click();
  await expect(songs.subtitle).toHaveText(/^2 首/);
  // 流派在艺人上面，仍能直接换选
  await genre.getByRole('option', { name: /^Hip-Hop/ }).click();
  await expect(songs.subtitle).toHaveText(/^4 首/);
  await expect(artist.locator('[aria-selected="true"]')).toHaveCount(0);
  await genre.locator('[data-facet-clear]').click();
  await expect(songs.subtitle).toHaveText(/^8 首/);

  await artist.locator('[data-facet-search]').click();
  await artist.getByRole('searchbox', { name: '筛选艺人' }).fill('mass');
  await expect(artist.getByRole('option')).toHaveCount(1);
  await artist.getByRole('listbox').focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Space');
  await expect(artist.getByRole('option', { name: /^Massive Attack/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(songs.subtitle).toContainText('2 首');
  expect(queries(songs.host.callsTo('library.query')).at(-1)).toBe('artist IS "Massive Attack"');
  expect(songs.errors).toEqual([]);
});

test('筛选栏的开合、各节的次序与折叠都记住，重新加载后不变', async ({ page }) => {
  const songs = await openSongs(page);
  const pane = songs.view.locator('[data-filter-pane]');
  const order = () =>
    pane
      .locator('[data-facet-column]')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-facet-column')));
  await songs.view.locator('[data-filter-toggle]').click();
  expect(await order()).toEqual(['decade', 'genre', 'artist', 'album']);
  const handle = pane.locator('[data-facet-column="artist"] [data-facet-handle]');
  await handle.focus();
  await page.keyboard.press('ArrowUp');
  await expect.poll(order).toEqual(['decade', 'artist', 'genre', 'album']);
  await expect(handle).toBeFocused();
  const fold = pane.locator('[data-facet-column="album"] [data-facet-fold]');
  await fold.click();
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await page.reload();
  await page
    .getByRole('navigation', { name: '侧边栏' })
    .getByRole('button', { name: '歌曲', exact: true })
    .click();
  await expect(pane).toBeVisible();
  expect(await order()).toEqual(['decade', 'artist', 'genre', 'album']);
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await expect(pane.locator('[data-facet-column="album"]').getByRole('listbox')).toHaveCount(0);
  await songs.view.locator('[data-filter-toggle]').click();
  await expect(pane).toHaveCount(0);
  expect(songs.errors).toEqual([]);
});

test('拖动节名换次序，拖动途中按 Esc 取消；单击节名仍是折叠', async ({ page }) => {
  // 筛选栏滑入途中量不准起点
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const songs = await openSongs(page);
  await songs.view.locator('[data-filter-toggle]').click();
  const pane = songs.view.locator('[data-filter-pane]');
  const order = () =>
    pane
      .locator('[data-facet-column]')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-facet-column')).join());
  const title = pane.locator('[data-facet-column="genre"] [data-facet-fold]');
  const drag = async () => {
    const from = await title.boundingBox();
    const to = await pane.locator('[data-facet-column="decade"]').boundingBox();
    if (!from || !to) throw new Error('筛选栏没有画出来');
    await page.mouse.move(from.x + 20, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 20, to.y + 8, { steps: 8 });
    await expect(pane.locator('[data-facet-column="decade"]')).toHaveAttribute(
      'data-drop',
      'before',
    );
  };
  await drag();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(await order()).toBe('decade,genre,artist,album');
  await expect(title).toHaveAttribute('aria-expanded', 'true');
  await drag();
  await page.mouse.up();
  await expect.poll(order).toBe('genre,decade,artist,album');
  await expect(title).toHaveAttribute('aria-expanded', 'true');
  await title.click();
  await expect(title).toHaveAttribute('aria-expanded', 'false');
  expect(songs.errors).toEqual([]);
});

test('窄窗：搜索收成图标，筛选栏收进抽屉，Esc 关闭回到筛选键', async ({ page }) => {
  const songs = await openSongs(page);
  await page.setViewportSize({ width: 600, height: 800 });
  await expect(songs.view.locator('[data-songs-header]')).toHaveAttribute('data-tier', 'narrow');
  const toggle = songs.view.locator('[data-filter-toggle]');
  await toggle.click();
  const drawer = page.getByRole('dialog', { name: '筛选', exact: true });
  await drawer
    .locator('[data-facet-column="genre"]')
    .getByRole('option', { name: /^Trip-Hop/ })
    .click();
  await expect(songs.subtitle).toContainText('4 首');
  await expect(drawer).toBeVisible();
  // 指针刚离开的星级还开着提示时，第一次 Esc 关的是提示
  await expect(async () => {
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0, { timeout: 500 });
  }).toPass();
  await expect(toggle).toBeFocused();
  expect(songs.errors).toEqual([]);
});

test('专辑格是链接，单击进那张专辑的详情页', async ({ page }) => {
  const songs = await openSongs(page);
  await songs.row('Angel').getByRole('button', { name: 'Mezzanine' }).click();
  await expect(page.locator('[data-page="album"]')).toBeVisible();
  await expect(page.locator('[data-page="songs"]')).toHaveCount(0);
  expect(songs.errors).toEqual([]);
});

test('每行左边是所在专辑的封面缩略图，同一张专辑的几首只取一次地址', async ({ page }) => {
  const songs = await openSongs(page);
  const art = songs.row('Angel').locator('[data-column-id="art"] [data-song-art]');
  await expect(art.locator('img')).toBeVisible();
  const cells = await songs
    .row('Angel')
    .locator('[role="gridcell"]')
    .evaluateAll((all) => all.map((cell) => cell.getAttribute('data-column-id')));
  expect(cells.indexOf('art')).toBe(cells.indexOf('title') - 1);
  await expect(songs.row('Teardrop').locator('[data-song-art] img')).toBeVisible();
  const asked = songs.host
    .callsTo('artwork.getFb2kUrlByPath')
    .filter((params) => String(params['path']).includes('Mezzanine'));
  expect(asked).toHaveLength(1);
  expect(songs.errors).toEqual([]);
});

test('视图面板换行密度：行高与缩略图边长跟着变，落盘', async ({ page }) => {
  const songs = await openSongs(page);
  const row = songs.row('Angel');
  const height = async () => (await row.boundingBox())?.height ?? 0;
  expect(await height()).toBeCloseTo(40, 2);
  await songs.view.locator('[data-songs-view]').click();
  await page.getByRole('tab', { name: '宽松' }).click();
  await page.keyboard.press('Escape');
  await expect.poll(height).toBeCloseTo(56, 2);
  const art = await row.locator('[data-song-art]').boundingBox();
  expect(art?.height).toBeCloseTo(48, 2);
  const saved = await page.evaluate(() => localStorage.getItem('default-theme.songs.v1'));
  expect(JSON.parse(saved ?? '{}')).toMatchObject({ density: 'comfortable' });
  expect(songs.errors).toEqual([]);
});

test('右键多选的几首：说明行写已选几首与共同的艺术家，转到专辑去右键的那一首', async ({ page }) => {
  const songs = await openSongs(page);
  await songs.row('Angel').click();
  await songs.row('Teardrop').click({ modifiers: ['Shift'] });
  await songs.row('Teardrop').click({ button: 'right' });
  const menu = page.locator('[data-track-menu]');
  await expect(menu.locator('[data-menu-caption]')).toContainText('已选 2 首');
  await expect(menu.locator('[data-menu-caption]')).toContainText('Massive Attack');
  await menu.locator('[data-action="go-to-album"]').click();
  await expect(page.locator('[data-page="album"]')).toBeVisible();
  expect(songs.errors).toEqual([]);
});

test('显示统计列时统计组件检查失败：横幅说明并可重试，检查通过后横幅撤掉', async ({ page }) => {
  const songs = await openSongs(page, {
    configure: (host) => host.answer('config.getComponents', hostFailure('OPERATION_FAILED')),
  });
  await songs.view.locator('[data-songs-view]').click();
  await page.locator('[data-action="columns"]').click();
  await page.getByRole('menuitemcheckbox', { name: '播放次数' }).click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  const notice = songs.view.locator('[data-songs-notice="stats"]');
  await expect(notice).toContainText('播放统计组件检查失败');
  songs.host.answer('config.getComponents', {
    success: true,
    count: 1,
    components: [{ name: 'Playback Statistics', filename: 'foo_playcount.dll', version: '3.1' }],
  });
  await notice.getByRole('button', { name: '重试' }).click();
  await expect(notice).toHaveCount(0);
  expect(songs.errors).toEqual([]);
});

test('勾上文件名、文件夹与作曲：前两列从路径取，作曲向宿主现算，只问画在屏上的行', async ({
  page,
}) => {
  const songs = await openSongs(page, {
    configure: (host) =>
      host.answer('titleformat.evalBatch', (params) => {
        const pattern = String(params['pattern']);
        const list: unknown = params['paths'];
        const paths = Array.isArray(list) ? list.map(String) : [];
        if (!pattern.includes('%composer%')) return hostFailure('OPERATION_FAILED');
        return {
          success: true as const,
          pattern,
          total: paths.length,
          successCount: paths.length,
          errorCount: 0,
          results: paths.map((path) => ({
            path,
            success: true,
            result: `作曲 ${path.split(/[\\/]/).pop() ?? ''}`,
          })),
        };
      }),
  });
  await songs.view.locator('[data-songs-view]').click();
  await page.locator('[data-action="columns"]').click();
  for (const name of ['文件名', '文件夹', '作曲'])
    await page.getByRole('menuitemcheckbox', { name, exact: true }).click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  const cell = (id: string) => songs.grid.locator(`[role="gridcell"][data-column-id="${id}"]`);
  await expect(cell('fileName').first()).toHaveText(/\.(flac|mp3)$/);
  await expect(cell('folder').first()).toHaveText(/\S/);
  await expect(cell('composer').first()).toHaveText(/^作曲 .+\.(flac|mp3)$/);
  const asked = songs.host
    .callsTo('titleformat.evalBatch')
    .filter((call) => String(call['pattern']).includes('%composer%'));
  expect(asked.map((call) => call['pattern'])).toEqual(['[%composer%]']);
  expect(songs.errors).toEqual([]);
});

test('「更多」键的菜单盖在键上；双击键不会选中第一项，关掉后焦点回到键上', async ({ page }) => {
  const songs = await openSongs(page);
  const key = songs.view.locator('[data-songs-more]');
  await key.dblclick();
  const menu = page.locator('.fui-MenuPopover');
  await expect(menu.getByRole('menuitem').first()).toBeVisible();
  await expect
    .poll(() => menu.evaluate((node) => node.getAnimations({ subtree: true }).length))
    .toBe(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // 几何本身就是被测行为：菜单与键重叠，而不是落在键的下方
  const [at, box] = [await key.boundingBox(), await menu.boundingBox()];
  expect(box!.y).toBeLessThan(at!.y + at!.height);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(key).toBeFocused();
  expect(songs.errors).toEqual([]);
});
