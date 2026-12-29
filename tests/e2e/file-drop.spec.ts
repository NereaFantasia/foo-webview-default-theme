import { expect, test, type Locator, type Page } from '@playwright/test';
import { LIBRARY_VIEW_PLAYLIST } from '../../src/playback/libraryView.ts';
import type { FakeHost } from '../fixtures/fakeHost.ts';
import { makePlaylist, makeRow } from '../fixtures/fakePlaylists.ts';
import { openPlaylist } from '../fixtures/playlistPage.ts';
import { openLargeQueue, queueScroller } from '../fixtures/rightCardPage.ts';
import { openSidebar } from '../fixtures/sidebarPage.ts';

const FILE = 'E:\\Drop\\a.flac';

/** 拖入一个文件时宿主的应答；`added` 在宿主加入时调用，答加入前的行数 */
function answerFile(host: FakeHost, added: () => number) {
  host.answer('dnd.getPathsAsync', {
    success: true,
    sessionId: 's1',
    paths: [FILE],
    resolvedPaths: [null],
    source: 'external',
  });
  host.answer('discovery.getInputFormats', {
    success: true,
    count: 1,
    fileTypes: [{ index: 0, name: 'FLAC', mask: '*.FLAC' }],
  });
  host.answer('playlist.addPaths', (params) => {
    const countBefore = added();
    return {
      success: true,
      playlist: 0,
      playlistGuid: String(params['playlistGuid']),
      requestedPaths: 1,
      addedCount: 1,
      invalidCount: 0,
      countBefore,
      totalCount: countBefore + 1,
    };
  });
}

/** 在视口的这一点上发一次带文件的拖动事件 */
function drag(page: Page, type: 'dragover' | 'drop', at: { x: number; y: number }) {
  return page.evaluate(
    ({ type, x, y }) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File(['x'], 'a.flac'));
      document.elementFromPoint(x, y)?.dispatchEvent(
        new DragEvent(type, {
          bubbles: true,
          cancelable: true,
          dataTransfer,
          clientX: x,
          clientY: y,
        }),
      );
    },
    { type, ...at },
  );
}

/** 重发拖动经过的间隔，毫秒。缺省的间隔会拉长到一秒，久于页面当作拖动已取消的时长 */
const DRAG_INTERVALS = [50];

/** 停在这一点上直到 `shown` 成立：真实的拖动停着不动时宿主也一直报，久不报页面就当作已经取消 */
function hover(page: Page, at: { x: number; y: number }, shown: () => Promise<void>) {
  return expect(async () => {
    await drag(page, 'dragover', at);
    await shown();
  }).toPass({ intervals: DRAG_INTERVALS });
}

// 落点的几何是被测行为：指针在一行的上半插到它前面，在列表下方的空白处加到末尾
test('文件拖到播放列表页的两行之间插在那里，拖到空白处加到末尾', async ({ page }) => {
  const env = await openPlaylist(
    page,
    'Mix',
    Array.from({ length: 3 }, (_, row) => makeRow('Mix', row)),
  );
  const list = env.lists.items.find((item) => item.guid === env.guid);
  if (!list) throw new Error('没有这张列表');
  answerFile(env.host, () => {
    const rows = env.lists.tracksOf(list);
    const row = makeRow('Mix', rows.length, { path: FILE, title: `拖入 ${rows.length - 2}` });
    env.lists.setTracks(env.guid, [...rows, row]);
    return rows.length;
  });
  const line = page.locator('[data-table-drop-line]');
  const hint = page.locator('[data-file-drop-hint]');
  const second = await env.row('Mix 2').boundingBox();
  if (!second) throw new Error('第二行没有画出来');
  const between = { x: second.x + 60, y: second.y + second.height * 0.25 };
  await hover(page, between, () => expect(line).toBeVisible({ timeout: 200 }));
  await expect(hint).toHaveCount(0);
  await drag(page, 'drop', between);
  await expect(line).toHaveCount(0);
  await expect
    .poll(() => env.host.callsTo('playlist.reorder'))
    .toMatchObject([{ playlistGuid: env.guid, newOrder: [0, 3, 1, 2] }]);

  const blank = { x: second.x + 60, y: (page.viewportSize()?.height ?? 0) - 60 };
  await hover(page, blank, () => expect(line).toBeVisible({ timeout: 200 }));
  await expect(hint).toHaveCount(0);
  await drag(page, 'drop', blank);
  await expect.poll(() => env.host.callsTo('playlist.addPaths')).toHaveLength(2);
  await expect(page.locator('[data-app-toast="undo-sent"]')).toBeVisible();
  expect(env.host.callsTo('playlist.reorder')).toHaveLength(1);
  expect(env.errors).toEqual([]);
});

test('文件拖到「接下来」的最上面成为下一首，拖到别的页面上加到队列末尾', async ({ page }) => {
  const { host, errors } = await openLargeQueue(page, 3, 0, LIBRARY_VIEW_PLAYLIST);
  answerFile(host, () => 4);
  const rows = page.locator('[data-queue-section="upnext"] [data-queue-row]');
  await expect(rows).toHaveCount(3);
  const box = await rows.first().boundingBox();
  if (!box) throw new Error('接下来不可见');
  const top = { x: box.x + 90, y: box.y + 6 };
  const upNext = page.locator('[data-queue-section="upnext"] [role="listbox"]');
  await hover(page, top, async () => {
    await expect(upNext).toHaveAttribute('data-drop-gap', 'open', { timeout: 200 });
    await expect(upNext).not.toHaveAttribute('data-drop-end', { timeout: 200 });
  });
  await drag(page, 'drop', top);
  await expect(upNext).not.toHaveAttribute('data-drop-gap');
  await expect
    .poll(() => host.callsTo('playlist.reorder'))
    .toMatchObject([{ newOrder: [0, 4, 1, 2, 3] }]);

  const elsewhere = { x: 500, y: 400 };
  await hover(page, elsewhere, () =>
    expect(page.locator('[data-file-drop-hint="queue"]')).toBeVisible({ timeout: 200 }),
  );
  await drag(page, 'drop', elsewhere);
  await expect.poll(() => host.callsTo('playlist.addPaths')).toHaveLength(2);
  expect(host.callsTo('playlist.reorder')).toHaveLength(1);
  expect(errors).toEqual([]);
});

const atEnd = (element: HTMLElement) =>
  element.scrollHeight - element.clientHeight - element.scrollTop < 2;

// 滚动的位置是被测行为：停在只加到末尾的地方时列表滚到末尾，离开后回到原处
test('文件停在长列表的页头上时滚到末尾并画出位置，移开后回到原处，松手后停在新加的行', async ({
  page,
}) => {
  const env = await openPlaylist(
    page,
    'Mix',
    Array.from({ length: 80 }, (_, row) => makeRow('Mix', row)),
  );
  const list = env.lists.items.find((item) => item.guid === env.guid);
  if (!list) throw new Error('没有这张列表');
  answerFile(env.host, () => {
    const rows = env.lists.tracksOf(list);
    env.lists.setTracks(env.guid, [
      ...rows,
      makeRow('Mix', rows.length, { path: FILE, title: '拖入的' }),
    ]);
    void env.host.emit('playlist:itemsAdded', {
      playlist: list.index,
      playlistGuid: env.guid,
      start: rows.length,
      count: 1,
      contentVersion: env.lists.versionOf(env.guid),
    });
    return rows.length;
  });
  const heading = await env.view.getByRole('heading', { level: 1 }).boundingBox();
  const first = await env.row('Mix 1').boundingBox();
  if (!heading || !first) throw new Error('页面没有画出来');
  const header = { x: heading.x + 10, y: heading.y + 10 };
  const line = page.locator('[data-table-drop-line]');
  const lastRow = env.row('Mix 80');
  await hover(page, header, async () => {
    await expect(lastRow).toBeInViewport({ timeout: 100 });
    await expect(line).toBeInViewport({ timeout: 100 });
  });
  await expect(page.locator('[data-file-drop-hint]')).toHaveCount(0);

  await hover(page, { x: first.x + 60, y: first.y + 4 }, () =>
    expect(env.row('Mix 1')).toBeInViewport({ timeout: 100 }),
  );
  await hover(page, header, () => expect(lastRow).toBeInViewport({ timeout: 100 }));
  await drag(page, 'drop', header);
  await expect(env.row('拖入的')).toBeInViewport({ ratio: 0.9 });
  expect(env.host.callsTo('playlist.reorder')).toEqual([]);
  expect(env.errors).toEqual([]);
});

test('文件停在别的页面上时队列滚到末尾并画线，拖进「接下来」后回到原处', async ({ page }) => {
  const { errors } = await openLargeQueue(page, 300, 0, LIBRARY_VIEW_PLAYLIST);
  const scroller = queueScroller(page);
  const upNext = page.locator('[data-queue-section="upnext"] [role="listbox"]');
  const before = await scroller.evaluate((element) => element.scrollTop);
  await hover(page, { x: 500, y: 400 }, () =>
    expect.poll(() => scroller.evaluate(atEnd), { timeout: 100 }).toBe(true),
  );
  await expect(upNext).toHaveAttribute('data-drop-end');
  await expect(page.locator('[data-file-drop-hint="queue"]')).toBeVisible();
  const box = await scroller.boundingBox();
  if (!box) throw new Error('队列不可见');
  await hover(page, { x: box.x + 90, y: box.y + box.height / 2 }, () =>
    expect
      .poll(() => scroller.evaluate((element) => element.scrollTop), { timeout: 100 })
      .toBe(before),
  );
  await expect(upNext).toHaveAttribute('data-drop-gap', 'open');
  await expect(upNext).not.toHaveAttribute('data-drop-end');
  expect(errors).toEqual([]);
});

/** 用浏览器自己的拖动通道拖着文件：各监听之间会先重绘，与真实的拖动一样 */
async function nativeDrag(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const data = { items: [], files: [FILE], dragOperationsMask: 1 };
  const send = (type: 'dragEnter' | 'dragOver' | 'drop', at: { x: number; y: number }) =>
    cdp.send('Input.dispatchDragEvent', { type, ...at, data });
  const center = async (target: Locator) => {
    const box = await target.boundingBox();
    if (!box) throw new Error('要拖到的元素没有画出来');
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  /** 停在它上面直到 `shown` 成立 */
  const rest = async (target: Locator, shown: () => Promise<void>) => {
    await send('dragEnter', await center(target));
    await expect(async () => {
      // 浮层正在滑入，每次重取位置
      await send('dragOver', await center(target));
      await shown();
    }).toPass({ intervals: DRAG_INTERVALS });
  };
  return {
    rest,
    async drop(target: Locator) {
      const at = await center(target);
      await send('dragOver', at);
      await send('drop', at);
    },
  };
}

for (const [form, prefs, entrance, popup] of [
  ['图标态', { rail: true }, 'foobar2000 播放列表', '[data-playlist-flyout]'],
  ['藏起来', { rail: false, hidden: true }, '显示侧边栏', '[data-sidebar-overlay]'],
] as const) {
  test(`侧边栏${form}时，文件停在「${entrance}」上弹出列表，落在其中一张上就加到那张`, async ({
    page,
  }) => {
    const lists = [
      makePlaylist(0, 'Default', { isActive: true, trackCount: 3 }),
      makePlaylist(1, 'Mix', { trackCount: 4 }),
    ];
    await page.addInitScript(
      (saved) => localStorage.setItem('default-theme.sidebar.v1', saved),
      JSON.stringify(prefs),
    );
    const { host, errors } = await openSidebar(page, lists, false);
    answerFile(host, () => 4);
    const drags = await nativeDrag(page);
    const panel = page.locator(popup);
    const mix = panel.locator('[data-playlist-entry]').filter({ hasText: 'Mix' });
    await drags.rest(page.getByRole('button', { name: entrance, exact: true }), () =>
      expect(mix).toBeVisible({ timeout: 100 }),
    );
    // 窗口矮时列表在可见区外，拖进来之后自己滚出来
    await drags.rest(panel, () => expect(mix).toBeInViewport({ ratio: 1, timeout: 100 }));
    const hint = page.locator(`[data-file-drop-hint="${lists[1]?.guid}"]`);
    await drags.rest(mix, () => expect(hint).toBeVisible({ timeout: 100 }));
    await drags.drop(mix);
    await expect
      .poll(() => host.callsTo('playlist.addPaths'))
      .toMatchObject([{ playlistGuid: lists[1]?.guid, paths: [FILE] }]);
    await expect(panel).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}
