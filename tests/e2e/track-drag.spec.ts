import { expect, test, type Locator, type Page } from '@playwright/test';
import { libraryAnswers, SAMPLE_ALBUMS } from '../fixtures/albumLibrary.ts';
import { FakePlaylists, makePlaylist } from '../fixtures/fakePlaylists.ts';
import { listParam } from '../fixtures/hostAnswers.ts';
import { openOnlineHarness } from '../fixtures/onlinePage.ts';
import { collectPageErrors, installPageHost, type PageHost } from '../fixtures/pageHost.ts';
import { albumTracks, openPlaylist } from '../fixtures/playlistPage.ts';

/** 重复挪动的间隔，毫秒。真实的拖动停着不动时也一直报，久不报页面就当作已经取消 */
const DRAG_INTERVALS = [50];

/** 按住 `from` 拖起来，走浏览器自己的拖动 */
async function lift(page: Page, from: Locator) {
  await from.scrollIntoViewIfNeeded();
  const box = await from.boundingBox();
  if (!box) throw new Error('要拖的元素没有画出来');
  const x = box.x + Math.min(box.width / 2, 160);
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 12, y + 6, { steps: 4 });
  let jitter = 0;
  return {
    /** 停在 `target` 上直到 `shown` 成立；`at` 是落在它高度的几分之几 */
    rest: (target: Locator, shown: () => Promise<void>, at = 0.5) =>
      expect(async () => {
        const over = await target.boundingBox();
        if (!over) throw new Error('要拖到的元素没有画出来');
        jitter = 1 - jitter;
        await page.mouse.move(
          over.x + Math.min(over.width / 2, 160) + jitter,
          over.y + over.height * at,
        );
        await shown();
      }).toPass({ intervals: DRAG_INTERVALS }),
    drop: () => page.mouse.up(),
  };
}

const highlighted = (target: Locator) => () =>
  expect(target).toHaveAttribute('data-drop-over', { timeout: 100 });

test('拖歌曲行：在同一张列表里是挪位置，页头上不接，拖到侧栏的另一张上加到末尾并可撤销 @smoke', async ({
  page,
}) => {
  const { host, lists, guid, view, row, entry, errors } = await openPlaylist(page, 'Mix');
  const line = page.locator('[data-table-drop-line]');
  const moving = await lift(page, row('Mix 2'));
  await moving.rest(row('Mix 5'), () => expect(line).toBeVisible({ timeout: 100 }), 0.75);
  await expect(page.locator('[data-file-drop-hint]')).toHaveCount(0);
  await moving.drop();
  await expect
    .poll(() => host.callsTo('playlist.reorder'))
    .toMatchObject([{ playlistGuid: guid, newOrder: [0, 2, 3, 4, 1, 5, 6, 7, 8, 9, 10, 11] }]);
  await expect(line).toHaveCount(0);

  const refused = await lift(page, row('Mix 3'));
  await refused.rest(row('Mix 4'), () => expect(line).toBeVisible({ timeout: 100 }));
  await refused.rest(view.getByRole('heading', { level: 1 }), () =>
    expect(line).toHaveCount(0, { timeout: 100 }),
  );
  await refused.drop();

  // 选中两行一起拖
  await row('Mix 7').click();
  await row('Mix 8').click({ modifiers: ['Shift'] });
  const adding = await lift(page, row('Mix 8'));
  await adding.rest(entry('Default'), highlighted(entry('Default')));
  await adding.drop();
  const toast = page.locator('[data-app-toast="undo-sent"]');
  await expect(toast).toContainText('已添加 2 首到「Default」');
  const inserted = host.callsTo('playlist.insertTracks');
  expect(inserted).toHaveLength(1);
  expect(inserted[0]).toMatchObject({ playlistGuid: lists.guid('Default') });
  await toast.getByText('撤销').click();
  await expect.poll(() => host.callsTo('playlist.removeTracks')).toMatchObject([{ items: [3, 4] }]);
  expect(host.callsTo('playlist.reorder')).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('拖分组标题带走整组；自动播放列表能拖出，不能在自己里面挪', async ({ page }) => {
  const { host, group, row, entry, errors } = await openPlaylist(
    page,
    'Mix',
    albumTracks('Mix', 4, 3),
  );
  const whole = await lift(page, group('Album 2 | Artist 2'));
  await expect(page.locator('[data-track-drag-card]')).toContainText('Album 2');
  await whole.rest(
    group('Album 4 | Artist 4'),
    () => expect(page.locator('[data-table-drop-line]')).toBeVisible({ timeout: 100 }),
    0.25,
  );
  await whole.drop();
  await expect
    .poll(() => host.callsTo('playlist.reorder'))
    .toMatchObject([{ newOrder: [0, 1, 2, 6, 7, 8, 3, 4, 5, 9, 10, 11] }]);

  await entry('Smart').click();
  await expect(row('Smart 1')).toBeVisible();
  const out = await lift(page, row('Smart 1'));
  await out.rest(row('Smart 3'), () =>
    expect(page.locator('[data-table-drop-line]')).toHaveCount(0, { timeout: 100 }),
  );
  await out.rest(entry('Default'), highlighted(entry('Default')));
  await out.drop();
  await expect.poll(() => host.callsTo('playlist.insertTracks')).toHaveLength(1);
  expect(host.callsTo('playlist.reorder')).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('拖专辑封面：落在页面上什么都不做，落在「新建」上用专辑名建一张；多选时整批加入', async ({
  page,
}) => {
  const errors = collectPageErrors(page);
  const host = await installPageHost(page, { answers: libraryAnswers(SAMPLE_ALBUMS) });
  const lists = new FakePlaylists(
    host,
    [makePlaylist(0, 'Default', { isActive: true, trackCount: 1 })],
    (event, payload) => host.emit(event, payload),
  );
  await page.goto('/');
  const tile = page.locator('[data-album-tile]').first();
  await expect(tile).toBeVisible();
  const create = page.locator('[data-drop-target="new"]');
  const nowhere = await lift(page, tile);
  await nowhere.rest(create, highlighted(create));
  await nowhere.rest(page.getByRole('heading', { level: 1 }), () =>
    expect(create).not.toHaveAttribute('data-drop-over', { timeout: 100 }),
  );
  await nowhere.drop();
  await expect(page.locator('[data-album-dropdown]')).toHaveCount(0);

  const drag = await lift(page, tile);
  await drag.rest(create, highlighted(create));
  await drag.drop();
  await expect.poll(() => lists.items.length).toBe(2);
  const name = lists.items[1]?.name ?? '';
  expect(SAMPLE_ALBUMS.map((album) => album.name)).toContain(name);
  await expect(page.locator('[data-app-toast="undo-sent"]')).toContainText(`到「${name}」`);
  const inserted = () => host.callsTo('playlist.insertTracks');
  expect(inserted()).toHaveLength(1);

  // 只做一次带 Ctrl 的点击：可拖动的元素上连做两次，Playwright 之后的点击到不了页面
  const second = page.locator('[data-album-tile]').nth(1);
  await tile.click();
  await second.click({ modifiers: ['Control'] });
  await expect(tile).toHaveAttribute('aria-selected', 'true');
  await expect(second).toHaveAttribute('aria-selected', 'true');
  const both = await lift(page, tile);
  await both.rest(create, highlighted(create));
  await both.drop();
  await expect.poll(() => inserted().length).toBe(2);
  const [single = [], pair = []] = inserted().map((call) => listParam(call, 'handles'));
  expect(pair.slice(0, single.length)).toEqual(single);
  expect(pair.length).toBeGreaterThan(single.length);
  expect(lists.items[2]?.name).toBe(`${name} 等 2 张`);
  expect(errors).toEqual([]);
});

test('队列没打开时，拖着歌停在队列键上打开队列，直接落在键上加入队列，松手后收起', async ({
  page,
}) => {
  const { host, row, errors } = await openPlaylist(page, 'Mix');
  const key = page.locator('[data-right-card-key="queue"]');
  const panel = page.locator('[data-form="overlay"]');
  const drag = await lift(page, row('Mix 2'));
  await drag.rest(key, highlighted(key));
  await drag.rest(key, () => expect(panel).toBeVisible({ timeout: 100 }));
  await expect(panel.locator('[data-queue-page]')).toBeVisible();
  await drag.drop();
  await expect.poll(() => host.callsTo('queue.insertNext')).toHaveLength(1);
  await expect(panel).toHaveCount(0);
  expect(errors).toEqual([]);
});

/** 在线结果试验页里没有队列与侧栏，临时放两个落点 */
async function addDropTargets(page: Page) {
  await page.evaluate(() => {
    for (const [index, target] of ['queue', 'new'].entries()) {
      const zone = document.createElement('div');
      zone.id = `drop-${target}`;
      zone.dataset['dropTarget'] = target;
      Object.assign(zone.style, {
        position: 'fixed',
        bottom: '0',
        left: `${index * 220}px`,
        width: '200px',
        height: '80px',
        zIndex: '10000',
      });
      document.body.append(zone);
    }
  });
  return { queue: page.locator('#drop-queue'), create: page.locator('#drop-new') };
}

const queuedIds = (host: PageHost) =>
  host
    .callsTo('queue.insertNext')
    .map((call) =>
      listParam(call, 'paths').map((path) => /\/stream\/\w+\/(\w+)\./.exec(String(path))?.[1]),
    );

test('在线曲目：拖选中的一行带走整批，只能加入队列，拖到「新建」上不接', async ({ page }) => {
  const errors = collectPageErrors(page);
  const host = await openOnlineHarness(page, { category: 'tracks' });
  const rows = page.locator('[data-online-track]');
  await rows.nth(0).click();
  await rows.nth(2).click({ modifiers: ['Shift'] });
  const { queue, create } = await addDropTargets(page);
  const drag = await lift(page, rows.nth(1));
  await drag.rest(queue, highlighted(queue));
  await drag.rest(create, () =>
    expect(queue).not.toHaveAttribute('data-drop-over', { timeout: 100 }),
  );
  await expect(create).not.toHaveAttribute('data-drop-over');
  await drag.rest(queue, highlighted(queue));
  await drag.drop();
  await expect.poll(() => queuedIds(host)).toEqual([['1000', '1001', '1002']]);

  // 拖没选中的一行只带它自己，并选中它。从曲名上起拖也一样，不会去单曲页
  const single = await lift(page, rows.nth(4).getByRole('button').first());
  await single.rest(queue, highlighted(queue));
  await single.drop();
  await expect.poll(() => queuedIds(host).at(-1)).toEqual(['1004']);
  await expect(rows.nth(4)).toHaveAttribute('aria-selected', 'true');
  await expect(rows.nth(1)).toHaveAttribute('aria-selected', 'false');
  expect(errors).toEqual([]);
});

for (const [name, query, selector, count] of [
  // 专辑与歌单在松手后取曲目；歌单只取第一页
  ['专辑封面', { category: 'albums' }, '[data-online-tile]', 14],
  ['歌单封面', { category: 'playlists' }, '[data-online-tile]', 20],
  ['专辑页的曲目', { list: 'album:5000' }, '[data-online-track]', 1],
  ['艺人的热门歌曲', { list: 'artist:3000' }, '[data-online-top-track]', 1],
  ['视频卡', { bl: 'package' }, '[data-online-video]', 1],
] as const)
  test(`在线音乐的${name}能拖进队列`, async ({ page }) => {
    const errors = collectPageErrors(page);
    const host = await openOnlineHarness(page, query);
    if ('bl' in query) {
      await page.locator('[data-search-source]').click();
      await page.locator('[data-search-source-option="bl"]').click();
    }
    const from = page.locator(selector).first();
    await expect(from).toBeVisible();
    const { queue } = await addDropTargets(page);
    const drag = await lift(page, from);
    await drag.rest(queue, highlighted(queue));
    await drag.drop();
    await expect.poll(() => queuedIds(host).map((ids) => ids.length)).toEqual([count]);
    expect(errors).toEqual([]);
  });

test('在线艺人不能拖', async ({ page }) => {
  await openOnlineHarness(page, { category: 'artists' });
  await expect(page.locator('[data-online-tile]').first()).toHaveAttribute('draggable', 'false');
});
