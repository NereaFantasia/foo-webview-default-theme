import { expect, test, type Page } from '@playwright/test';
import { readListenEntry } from '../../src/server/listenHistoryProtocol.ts';
import type { MusicStreamFailure } from '../../src/server/musicProtocol.ts';
import { openPlayer } from '../fixtures/playerPage.ts';
import { makeTrack } from '../fixtures/tracks.ts';
import { STANDARD_TILE_SIZE } from '../../src/library/cover-tile/tileGeometry.ts';
import { albumsAnswer } from '../fixtures/albumLibrary.ts';
import { acceptInterject, onlineLog, openOnlineHarness } from '../fixtures/onlinePage.ts';
import { collectPageErrors, installPageHost } from '../fixtures/pageHost.ts';
import { SONG_ALBUMS } from '../fixtures/songsPage.ts';

// 搜索结果在试验页里验证，主窗里的播放失败场景使用独立的本机后端应答

test.use({ screenshot: 'off' });

const results = (page: Page) => page.locator('[data-online-results]');
const rows = (page: Page) => results(page).locator('[data-online-track]');

for (const colorScheme of ['light', 'dark'] as const)
  test(`全部：最佳匹配、各分类一节，曲目可起播（${colorScheme}） @smoke`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    const errors = collectPageErrors(page);
    await openOnlineHarness(page);
    const view = results(page);
    await expect(view.getByRole('heading', { name: '最佳匹配' })).toBeVisible();
    await expect(view.locator('[data-online-best]')).toContainText('Nujabes');
    for (const name of ['艺人', '专辑', '曲目', '歌单', 'MV']) {
      await expect(view.getByRole('heading', { name, exact: true })).toBeVisible();
      await expect(page.getByRole('tab', { name, exact: true })).toBeVisible();
    }
    const row = (title: string) => rows(page).filter({ hasText: title });
    await expect(row('Track 02')).toContainText('VIP');
    await expect(row('Track 03')).toHaveAttribute('data-dimmed', 'true');
    await row('Track 04').dblclick();
    await expect
      .poll(async () => (await onlineLog(page)).find((entry) => isKind(entry, 'play')))
      .toMatchObject({ index: 3, query: 'Nujabes' });
    const play = (await onlineLog(page)).find((entry) => isKind(entry, 'play'));
    expect(play).toMatchObject({ ids: expect.arrayContaining(['1000', '1019']) });
    expect(errors).toEqual([]);
  });

test('曲目分类滚到底接着取，右键入队，多选时播放所选', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openOnlineHarness(page, { category: 'tracks' });
  await expect(page.getByRole('tab', { name: '曲目', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(rows(page).first()).toBeVisible();
  const cursors = async () =>
    (await onlineLog(page)).flatMap((entry) =>
      isKind(entry, 'search') && Reflect.get(entry, 'type') === 'track'
        ? [Reflect.get(entry, 'cursor')]
        : [],
    );
  await expect
    .poll(async () => {
      const seen = await cursors();
      if (seen.length < 3) await results(page).evaluate((el) => el.scrollTo(0, el.scrollHeight));
      return seen;
    })
    .toEqual([null, '20', '40']);
  await expect(page.locator('[data-online-more]')).toHaveCount(0);

  await results(page).evaluate((element) => element.scrollTo(0, 0));
  await rows(page).first().click({ button: 'right' });
  const menu = page.locator('[data-online-menu]');
  await expect(menu).toContainText('Track 01');
  for (const name of ['播放', '下一首播放', '加入队列', '复制标题'])
    await expect(page.getByRole('menuitem', { name, exact: true })).toBeVisible();
  await page.getByRole('menuitem', { name: '下一首播放', exact: true }).click();
  await expect
    .poll(async () => (await onlineLog(page)).find((entry) => isKind(entry, 'queue')))
    .toMatchObject({ ids: ['1000'], next: true });

  await rows(page).nth(0).click();
  await rows(page)
    .nth(2)
    .click({ modifiers: ['Control'] });
  await rows(page).nth(2).click({ button: 'right' });
  await page.getByRole('menuitem', { name: '播放所选', exact: true }).click();
  await expect
    .poll(async () => (await onlineLog(page)).filter((entry) => isKind(entry, 'play')).at(-1))
    .toMatchObject({ ids: ['1000', '1002'], index: 0 });
});

test('「全部」里的图块排成一行，分类页放不下才换行，块间距照封面墙的算法，换列时滑到新位置', async ({
  page,
}) => {
  const errors = collectPageErrors(page);
  await page.setViewportSize({ width: 700, height: 900 });
  await openOnlineHarness(page);
  const albums = results(page).locator('[data-home-section="online-albums"] [data-online-tile]');
  await expect.poll(() => albums.count()).toBeGreaterThan(1);
  const boxes = await albums.evaluateAll((tiles) =>
    tiles.map((tile) => [tile.getBoundingClientRect().top, tile.getBoundingClientRect().height]),
  );
  expect(boxes.every(([, height]) => (height ?? 0) > 0)).toBe(true);
  expect(new Set(boxes.map(([top]) => top)).size).toBe(1);

  // 排法照封面墙的算法：列数取边长最接近目标的那一档，铺满整行。读首块的左缘与边长、头两块的间距，
  // 答与算式差得最多的那一项，差在取整的两像素之内；一行不足两块、或位移还在播读不准时，轮询到排好为止
  const layoutError = (name: string, shape: { size: number; gap: number }) =>
    results(page)
      .getByRole('list', { name })
      .evaluate((element, { size, gap }) => {
        const { left, width } = element.getBoundingClientRect();
        const tiles = [...element.querySelectorAll('[data-online-tile]')].map((tile) =>
          tile.getBoundingClientRect(),
        );
        const row = tiles.filter((tile) => tile.top === tiles[0]?.top);
        const first = row[0];
        const second = row[1];
        if (!first || !second) return 99;
        const perRow = Math.max(1, Math.round((width + gap) / (size + gap)));
        const side = Math.floor((width + gap) / perRow - gap);
        return Math.max(
          Math.abs(first.left - left),
          Math.abs(first.width - side),
          Math.abs(second.left - first.right - gap),
        );
      }, shape);
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.getByRole('tab', { name: '艺人', exact: true }).click();
  await expect(
    results(page).getByRole('list', { name: '艺人' }).locator('[data-online-tile]'),
  ).toHaveCount(12);
  for (const width of [1400, 900, 700]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => layoutError('艺人', { size: 120, gap: 24 })).toBeLessThan(2);
  }
  const artistTops = await results(page)
    .getByRole('list', { name: '艺人' })
    .locator('[data-online-tile]')
    .evaluateAll((tiles) => new Set(tiles.map((tile) => tile.getBoundingClientRect().top)).size);
  expect(artistTops).toBeGreaterThan(1);
  await page.getByRole('tab', { name: '专辑', exact: true }).click();
  for (const width of [2400, 2600]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() => layoutError('专辑', { size: STANDARD_TILE_SIZE, gap: 16 }))
      .toBeLessThan(2);
  }

  // 侧边栏换形态挤出来的换列直接到位，所以先换到同一档侧边栏的宽度，再在这一档里拉窄
  await page.setViewportSize({ width: 1000, height: 900 });
  await page.getByRole('tab', { name: '专辑', exact: true }).click();
  await expect(results(page).getByRole('list', { name: '专辑' })).toBeVisible();
  await page.waitForTimeout(500);
  await page.setViewportSize({ width: 800, height: 900 });
  await expect
    .poll(() =>
      results(page)
        .getByRole('listitem')
        .evaluateAll((cells) => cells.some((cell) => cell.getAnimations().length > 0)),
    )
    .toBe(true);
  expect(errors).toEqual([]);
});

test('悬停专辑图块出播放与更多两枚键：播放起播整张专辑，更多开对象菜单；移走卸掉，艺人没有键', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = collectPageErrors(page);
  await openOnlineHarness(page);
  await page.getByRole('tab', { name: '专辑', exact: true }).click();
  const albums = results(page).getByRole('list', { name: '专辑' }).locator('[data-online-tile]');
  await expect(albums.first()).toBeVisible();
  const play = results(page).locator('[data-tile-play]');
  const more = results(page).locator('[data-tile-more]');
  await expect(play).toHaveCount(0);

  await albums.first().hover();
  await expect(play).toBeVisible();
  await expect(play).toHaveAccessibleName('播放');
  await play.click();
  await expect
    .poll(async () => (await onlineLog(page)).filter((entry) => isKind(entry, 'play')).at(-1))
    .toMatchObject({ index: 0 });

  await albums.first().hover();
  await more.click();
  await expect(page.locator('[data-online-object-menu]')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.mouse.move(0, 0);
  await expect(play).toHaveCount(0);

  await page.getByRole('tab', { name: '艺人', exact: true }).click();
  await results(page)
    .getByRole('list', { name: '艺人' })
    .locator('[data-online-tile]')
    .first()
    .hover();
  await expect(play).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('组件未下载：写体积与许可，点了才下，下完接着搜', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openOnlineHarness(page, { ncm: 'missing' });
  const panel = page.locator('[data-online-empty]');
  await expect(panel).toContainText('在线音乐模块尚未下载');
  await expect(panel).toContainText('17 MB');
  await expect(panel.getByText('ISC, MIT')).toBeHidden();
  await panel.getByText('查看许可').click();
  await expect(panel.getByText('ISC, MIT')).toBeVisible();
  await page.getByRole('button', { name: '下载', exact: true }).click();
  await expect(panel).toContainText('正在下载在线音乐模块');
  await expect(results(page).getByRole('heading', { name: '最佳匹配' })).toBeVisible({
    timeout: 10_000,
  });
});

test('没有结果用整页空态', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openOnlineHarness(page, { results: 'empty' });
  await expect(page.locator('[data-online-empty]')).toContainText('网易云没有「Nujabes」的结果');
});

test('搜索失败用整页空态，重试后出结果', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openOnlineHarness(page, { results: 'fail' });
  await expect(page.locator('[data-online-empty]')).toContainText('网易云搜索失败');
  await page.getByRole('button', { name: '重试', exact: true }).click();
  await expect(results(page).getByRole('heading', { name: '最佳匹配' })).toBeVisible();
});

test('主窗：侧边栏没有在线音乐项；搜索下拉与结果页的在线一区，连不上服务时如实写', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = collectPageErrors(page);
  await installPageHost(page, { answers: { library: { getAlbums: albumsAnswer(SONG_ALBUMS) } } });
  await page.goto('/');
  await expect(page.locator('main')).toBeVisible();
  await expect(page.getByRole('button', { name: '在线音乐', exact: true })).toHaveCount(0);

  const input = page.locator('[data-search-input="sidebar"]:visible');
  await input.click();
  const flyout = page.locator('[data-search-flyout]');
  await input.fill('Nujabes');
  await expect(flyout).toContainText('在线音乐暂不可用');
  await input.press('Enter');
  const search = page.locator('[data-page="search"]');
  // 换类别仍是合看，在线那一区照旧如实写连不上；只看媒体库时没有这一区
  const online = search.locator('[data-online-section]');
  await expect(online).toContainText('在线音乐暂不可用');
  await search.getByRole('tab', { name: '专辑', exact: true }).click();
  await expect(online).toContainText('在线音乐暂不可用');
  await search.locator('[data-search-source]').click();
  // 选项名后面还有个数
  await page.getByRole('menuitemradio', { name: /^媒体库/ }).click();
  await expect(online).toHaveCount(0);
  await expect(search.getByRole('tab', { name: '全部', exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

function isKind(entry: unknown, kind: string): entry is object {
  return typeof entry === 'object' && entry !== null && Reflect.get(entry, 'kind') === kind;
}

test('专辑图块副标题里的艺人名可点，进这位艺人的在线列表页；点文字的空白处同样打开专辑', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openOnlineHarness(page, { category: 'albums' });
  const list = page.locator('[data-page="onlineList"]');
  const tile = results(page).locator('[data-online-tile]').first();
  await tile.getByRole('button', { name: 'Nujabes', exact: true }).click();
  await expect(list.getByRole('heading', { name: 'Nujabes' })).toBeVisible();
  await expect(list.locator('[data-artist-header]')).toBeVisible();

  await page.evaluate(() => {
    const back: unknown = Reflect.get(window, '__onlineBack');
    if (typeof back === 'function') back();
  });
  await results(page).locator('[data-online-tile]').first().getByText('专辑 2000').click();
  await expect(list.getByRole('heading', { name: '专辑 2000' })).toBeVisible();
});

test('结果页合看：媒体库没有结果时不留空区，点页签只换类别，点区标题只看这个平台', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const host = await openOnlineHarness(page, { view: 'page' });
  const search = page.locator('[data-page="search"]');
  const online = search.locator('[data-online-section]');
  const source = search.locator('[data-search-source]');
  const tab = (name: string) => search.getByRole('tab', { name, exact: true });
  for (const name of ['网易云', '艺人', '专辑', '曲目', '歌单', 'MV'])
    await expect(online.getByRole('heading', { name, exact: true })).toBeVisible();
  // 媒体库没读到时照实写明；读到了、确实没有结果才整区收走
  const library = search.getByRole('heading', { name: '媒体库', exact: true });
  await expect(library).toBeVisible();
  host.answer('library.query', { success: true, tracks: [], total: 0 });
  await search.getByRole('button', { name: '重试', exact: true }).click();
  await expect(library).toHaveCount(0);
  await expect(tab('专辑')).toHaveAccessibleDescription('12');

  await tab('专辑').click();
  await expect(source).toHaveText('全部来源');
  await expect(online).toContainText('专辑 2000');
  await online.getByRole('heading', { name: '网易云' }).getByRole('button').click();
  await expect(source).toHaveText('网易云');
  await expect(tab('专辑')).toHaveAttribute('aria-selected', 'true');
  await expect(results(page)).toContainText('专辑 2000');

  // 只看媒体库时，没有结果照实写明，并能转去在线结果
  await source.click();
  await page.getByRole('menuitemradio', { name: '媒体库', exact: true }).click();
  await expect(tab('歌单')).toHaveCount(0);
  await expect(search.getByText('没有匹配结果')).toBeVisible();
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(source).toHaveText('网易云');
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(source).toHaveText('全部来源');
  await expect(tab('专辑')).toHaveAttribute('aria-selected', 'true');
});

test('MV 单独一类，单击插播并打开视频，不换掉播放列表', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const host = await openOnlineHarness(page);
  acceptInterject(host);
  await page.getByRole('tab', { name: 'MV', exact: true }).click();
  await expect(results(page).locator('[data-online-video]')).toHaveCount(3);
  await results(page).getByRole('button', { name: 'MV 2', exact: true }).click();
  await expect(page.locator('[data-online-harness]')).toHaveAttribute('data-place', 'video');
  expect(host.callsTo('queue.insertNext')).toMatchObject([
    { paths: [expect.stringContaining('/mv_7001.m4a')], position: 0 },
  ]);
  expect(host.callsTo('queue.playNow')).toHaveLength(1);
  expect((await onlineLog(page)).filter((entry) => isKind(entry, 'play'))).toEqual([]);
});

test('搜索下拉的在线一区：艺人、专辑、曲目三类一起取，都写种类；单击在线专辑进在线列表页', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openOnlineHarness(page, { view: 'flyout' });
  await page.locator('[data-search-trigger]').click();
  const flyout = page.locator('[data-search-flyout]');
  await flyout.locator('[data-search-input="flyout"]').fill('Nujabes');
  const online = flyout.getByRole('group', { name: '网易云' });
  const option = (text: string) => online.getByRole('option').filter({ hasText: text }).first();
  await expect(option('艺人')).toContainText('Nujabes');
  await expect(option('专辑')).toContainText('专辑 2000');
  await expect(option('Track 01')).toBeVisible();
  await expect(online.getByRole('button', { name: '专辑 12', exact: true })).toBeVisible();
  const searched = (await onlineLog(page))
    .filter((entry) => isKind(entry, 'search'))
    .map((entry) => Reflect.get(entry, 'type'));
  expect(searched).toEqual(['artist', 'album', 'track']);
  // 条数按高度收过，列表刚好放得下，最后一行不被底栏切掉
  const overflow = () =>
    flyout
      .locator('#global-search-suggestions')
      .evaluate(({ parentElement: box }) => (box ? box.scrollHeight - box.clientHeight : null));
  await expect.poll(overflow).toBe(0);
  await option('专辑 2000').click();
  await expect(
    page.locator('[data-page="onlineList"]').getByRole('heading', { name: '专辑 2000' }),
  ).toBeVisible();
});

test('搜索下拉的平台键：换平台后下拉还开着，按新平台出结果，焦点回到搜索框', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openOnlineHarness(page, { view: 'flyout', bl: 'package' });
  await page.locator('[data-search-trigger]').click();
  const flyout = page.locator('[data-search-flyout]');
  const input = flyout.locator('[data-search-input="flyout"]');
  await input.fill('Nujabes');
  await expect(flyout.getByRole('group', { name: '网易云' }).getByRole('option')).not.toHaveCount(
    0,
  );
  await flyout.locator('[data-search-platform]').click();
  // 浮层按这个属性认出按在平台菜单上不算按在外面，缺了它，沉浸视图的浏览面板会跟着收起
  await page.locator('[data-menu-layer] [data-search-platform-option="bl"]').click();
  await expect(flyout.locator('[data-search-platform]')).toHaveAttribute(
    'data-search-platform',
    'bl',
  );
  await expect(flyout.getByRole('group', { name: '哔哩哔哩' }).getByRole('option')).not.toHaveCount(
    0,
  );
  await expect(input).toBeFocused();
});

test('页面向其他站点取图不带 Referer，B 站图片 CDN 才放行封面', async ({ page }) => {
  await installPageHost(page);
  const referers: (string | null)[] = [];
  await page.route('https://i0.hdslb.com/**', async (route) => {
    referers.push(await route.request().headerValue('referer'));
    await route.fulfill({ status: 204 });
  });
  await page.goto('/');
  await page.evaluate(() => {
    new Image().src = 'https://i0.hdslb.com/bfs/archive/cover.jpg';
  });
  await expect.poll(() => referers).toEqual([null]);
});

test('主窗遇到连续认证失败会停止播放，并只记录真正播出的曲目', async ({ page }) => {
  const fixture = await openPlayer(page, { state: { state: 'stopped', track: null, position: 0 } });
  const base = new URL(page.url());
  const port = base.port === '57698' ? 57699 : 57698;
  const origin = `http://127.0.0.1:${port}`;
  const uuid = '00000000-0000-0000-0000-000000000001';
  const failures: MusicStreamFailure[] = [];
  const listens: string[] = [];
  let connected = false;
  await page.route(`${origin}/**`, (route) => {
    const req = route.request();
    const { pathname } = new URL(req.url());
    const send = (json: unknown) =>
      route.fulfill({ headers: { 'Access-Control-Allow-Origin': base.origin }, json });
    const reply = (data: unknown) => send({ protocol: 1, success: true, data });
    if (pathname === '/health')
      return send({
        protocol: 1,
        version: '1.0.0',
        pid: 1,
        installId: uuid,
        sessionId: uuid,
        launchId: uuid,
      });
    if (pathname === '/history/stats') {
      connected = true;
      return send({ count: listens.length, bytes: 0, saved: true });
    }
    if (pathname === '/history/add') {
      const entry = readListenEntry(req.postDataJSON());
      if (entry?.track.kind === 'online') listens.push(entry.track.ref.id);
      return send({ success: true });
    }
    if (pathname === '/history/count') return send({ count: 0 });
    if (pathname === '/history/recent') return send({ entries: [] });
    if (pathname === '/music/failures') {
      const query: unknown = req.postDataJSON();
      const after =
        query && typeof query === 'object' && 'after' in query && typeof query.after === 'number'
          ? query.after
          : 0;
      return reply({
        latest: failures.at(-1)?.seq ?? 0,
        items: failures.filter((f) => f.seq > after),
        sources: [],
      });
    }
    if (pathname === '/music/tracks') return reply([]);
    if (pathname.startsWith('/music/'))
      return send({
        protocol: 1,
        success: false,
        error: { code: 'unsupported', message: '没有资料' },
      });
    return send({ success: true });
  });
  await page.goto(`/?manual-backend=${port}:${'b'.repeat(64)}`);
  await fixture.host.waitForListener('playback:itemPlayed');
  await expect.poll(() => connected).toBe(true);
  const current = (id: string) => {
    const path = `${origin}/music/stream/am/${id}.m4a?q=320k`;
    return makeTrack({ path, handle: path, title: '在线曲目 ' + id, duration: 180 });
  };
  fixture.host.answer('playback.stop', async () => {
    fixture.state.state = 'stopped';
    fixture.state.track = null;
    await fixture.host.emit('playback:stopped', { reason: 'user' });
    return { success: true };
  });
  const open = async (id: string, denied: boolean) => {
    await fixture.host.emit('playback:stopped', { reason: 'starting_another' });
    fixture.state.track = current(id);
    fixture.state.state = 'playing';
    fixture.state.position = 0;
    const now = await page.evaluate(() => Date.now());
    if (denied)
      failures.push({
        seq: Math.max(now, (failures.at(-1)?.seq ?? 0) + 1),
        at: now,
        code: 'authentication',
        ref: { platform: 'am', id },
      });
    await fixture.host.emit('playback:trackChanged', fixture.state.track);
    await fixture.host.emit('playback:stateChanged', {
      state: 'playing',
      position: 0,
      duration: 180,
      canSeek: true,
      hostTime: now,
    });
    await fixture.host.emit('playback:timeHighRes', { position: 0, hostTime: now });
  };
  await fixture.host.emit('playback:starting', { command: 'play', paused: false });
  for (const id of ['1', '2', '3']) await open(id, true);
  await expect(page.locator('[data-app-toast="online-skip"]')).toContainText('已停止播放');
  expect(fixture.state.state).toBe('stopped');
  for (const id of ['1', '2', '3'])
    await fixture.host.emit('playback:itemPlayed', { ...current(id), hostTime: 0 });
  await fixture.host.emit('playback:starting', { command: 'play', paused: false });
  await open('4', false);
  fixture.state.position = 61;
  await fixture.host.emit('playback:timeHighRes', {
    position: 61,
    hostTime: await page.evaluate(() => Date.now()),
  });
  await fixture.host.emit('playback:itemPlayed', { ...current('4'), hostTime: 0 });
  await expect.poll(() => listens).toEqual(['4']);
  expect(fixture.state.state).toBe('playing');
  expect(fixture.errors).toEqual([]);
});
