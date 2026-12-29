import { expect, test, type Locator, type Page } from '@playwright/test';
import { LIBRARY_VIEW_PLAYLIST } from '../../src/playback/libraryView.ts';
import { openPlayer, type PlayerPage } from '../fixtures/playerPage.ts';
import {
  answerLargeQueue,
  playingAt,
  QUEUE_LIST_GUID,
  queueScroller,
} from '../fixtures/rightCardPage.ts';
import { makeTrack } from '../fixtures/tracks.ts';

// 预设场景中预设 1「分栏」的几何：封面列与侧栏的位置、封面边长、侧栏收起时的居中、右上角的侧栏键与「更多」菜单中的侧栏开关，
// 以及当前封面的共享名称只有一个。用例只测量元素框的位置与大小，不检查观感

const SCENE_KEY = 'default-theme.immersive.scene.v1';
const COLLAPSE_KEY = 'default-theme.immersive.collapseWithoutLyrics.v1';
const ENTRY = "import '/tests/fixtures/immersiveHarnessEntry.ts';";
const LYRICS = '[00:01]第一句\n[00:05]第二句\n[00:09]第三句';

async function openPresets(
  page: Page,
  options: {
    readonly width?: number;
    readonly height?: number;
    readonly lyrics?: boolean;
  } = {},
): Promise<PlayerPage> {
  // 本文件中「没有歌词时自动居中」的几条用例依赖「无歌词时收起侧栏」开启，该偏好缺省为关
  await page.addInitScript(
    ([scene, collapse]) => {
      localStorage.setItem(scene, 'presets');
      localStorage.setItem(collapse, 'on');
    },
    [SCENE_KEY, COLLAPSE_KEY] as const,
  );
  await page.route('**/src/main.tsx', (route) =>
    route.fulfill({ status: 200, contentType: 'text/javascript', body: ENTRY }),
  );
  const player = await openPlayer(page, { width: options.width ?? 1280 });
  if (options.height)
    await page.setViewportSize({ width: options.width ?? 1280, height: options.height });
  player.host.answer(
    'lyrics.get',
    options.lyrics === false
      ? { success: true, available: false, path: '' }
      : {
          success: true,
          available: true,
          source: 'embedded',
          path: '',
          lyrics: LYRICS,
          synced: true,
        },
  );
  // 启动时那次读取歌词返回缺省的失败应答，换曲后才会重新读取
  const next = makeTrack({ path: 'file://E:/Music/Other/02 Other.flac', title: 'Other' });
  player.state.track = next;
  await player.host.emit('playback:trackChanged', next);
  await page.waitForFunction(() => '__immersive' in window);
  await page.evaluate(() => {
    const harness: unknown = Reflect.get(window, '__immersive');
    const open = typeof harness === 'object' && harness ? Reflect.get(harness, 'open') : null;
    if (typeof open !== 'function') throw new Error('试验页没有挂上 __immersive.open');
    Reflect.apply(open, harness, []);
  });
  await expect(page.locator('[data-scene="presets"] [data-preset="split"]')).toBeVisible();
  // 进入视图的过渡带缩放，播完后元素框才是排版值。播完前测得的是缩放中的框，如 399.86 与 400 之差
  await page.evaluate(async () => {
    const view = document.querySelector('[data-scene="presets"]')?.closest('section');
    const playing = view?.getAnimations() ?? [];
    await Promise.all(playing.map((animation) => animation.finished.catch(() => undefined)));
  });
  return player;
}

const element = (page: Page, name: string): Locator =>
  page.locator(`[data-scene-element="${name}"]`);

/** 右上角的侧栏键：没亮的点了展开侧栏并切到那一页，亮着的点了收起侧栏 */
const sidebarKey = (page: Page, name: '歌词' | '队列' | '历史'): Locator =>
  element(page, 'sidebar-keys').getByRole('button', { name, exact: true });

async function box(locator: Locator) {
  const rect = await locator.boundingBox();
  if (!rect) throw new Error('元素没有框');
  return rect;
}

test('封面列的件都不超出封面宽，从上到下依次是封面、信息、进度、传输行', async ({ page }) => {
  await openPresets(page);
  const cover = await box(element(page, 'cover'));
  const rows = ['info', 'progress', 'transport'];
  let top = cover.y + cover.height;
  for (const name of rows) {
    const rect = await box(element(page, name));
    expect(rect.x).toBeGreaterThanOrEqual(cover.x - 1);
    expect(rect.x + rect.width).toBeLessThanOrEqual(cover.x + cover.width + 1);
    expect(rect.y).toBeGreaterThanOrEqual(top - 1);
    top = rect.y;
  }
});

test('封面列整组的上沿与高度是算出来的：封面上沿、传输行下沿与队列页的列上下对齐，三种窗高都是整数像素', async ({
  page,
}) => {
  await openPresets(page);
  await sidebarKey(page, '队列').click();
  const sizes = [
    { width: 1280, height: 800, top: 103, stack: 594 },
    { width: 960, height: 600, top: 65, stack: 471 },
    { width: 800, height: 440, top: 69, stack: 302 },
  ] as const;
  for (const { width, height, top, stack } of sizes) {
    await page.setViewportSize({ width, height });
    await expect
      .poll(async () => (await box(element(page, 'cover'))).y, { message: `${width} × ${height}` })
      .toBe(top);
    // 队列页刚切换进来时有上移 20 px 的页内过渡，播完后才位于排版位置
    await expect
      .poll(async () => (await box(element(page, 'queue'))).y, {
        message: `${width} × ${height} 队列页的列上沿`,
      })
      .toBe(top);
    const column = await box(element(page, 'queue'));
    const transport = await box(element(page, 'transport'));
    expect(column.height, `${width} × ${height} 队列页的列高`).toBe(stack);
    expect(transport.y + transport.height, `${width} × ${height} 传输行下沿`).toBe(top + stack);
  }
});

test('窗高跨过字号档的界限：曲目信息元素原地换档，不重新挂载', async ({ page }) => {
  await openPresets(page);
  const info = element(page, 'info');
  await expect(info).toHaveAttribute('data-size', 'large');
  await info.evaluate((node) => Reflect.set(node, 'keptAcrossResize', true));
  await page.setViewportSize({ width: 1280, height: 600 });
  await expect(info).toHaveAttribute('data-size', 'medium');
  expect(await info.evaluate((node) => Reflect.get(node, 'keptAcrossResize'))).toBe(true);
  await page.setViewportSize({ width: 1280, height: 440 });
  await expect(info).toHaveAttribute('data-size', 'small');
  expect(await info.evaluate((node) => Reflect.get(node, 'keptAcrossResize'))).toBe(true);
});

/** 打开「更多」键的菜单并点击侧栏开关。菜单项是「展开侧栏」还是「收起侧栏」，取决于当前是否居中 */
async function toggleSidebar(page: Page, name: '展开侧栏' | '收起侧栏') {
  await element(page, 'more').getByRole('button').click();
  await page.getByRole('menuitem', { name }).click();
}

test('没有歌词时自动居中：侧栏收起，封面列在整宽里居中，侧栏的键仍在、都没亮，更多菜单里是「展开侧栏」', async ({
  page,
}) => {
  await openPresets(page, { lyrics: false });
  await expect(element(page, 'lyrics')).toHaveCount(0);
  const cover = await box(element(page, 'cover'));
  expect(cover.x + cover.width / 2).toBeCloseTo(640, 0);
  await expect(element(page, 'sidebar-keys')).toBeVisible();
  await expect(element(page, 'sidebar-keys').locator('[aria-pressed="true"]')).toHaveCount(0);
  await element(page, 'more').getByRole('button').click();
  await expect(page.getByRole('menuitem', { name: '展开侧栏' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: '收起侧栏' })).toHaveCount(0);
});

test('点队列键：侧栏换成队列页，歌词栏撤掉；再点亮着的键：侧栏收起，再点又展开', async ({
  page,
}) => {
  await openPresets(page);
  await sidebarKey(page, '队列').click();
  await expect(element(page, 'queue')).toBeVisible();
  // 沉浸视图中的滚动区不显示滚动条
  for (const name of ['queue']) {
    const width = await element(page, name).evaluate(
      (node) => getComputedStyle(node).scrollbarWidth,
    );
    expect(width).toBe('none');
  }
  await expect(element(page, 'lyrics')).toHaveCount(0);
  await sidebarKey(page, '历史').click();
  await expect(element(page, 'history')).toBeVisible();
  expect(
    await element(page, 'history').evaluate((node) => getComputedStyle(node).scrollbarWidth),
  ).toBe('none');
  const history = sidebarKey(page, '历史');
  await expect(history).toHaveAttribute('aria-pressed', 'true');
  await history.click();
  await expect(element(page, 'history')).toHaveCount(0);
  await expect(history).toHaveAttribute('aria-pressed', 'false');
  await history.click();
  await expect(element(page, 'history')).toBeVisible();
});

/** 打开队列页：正在播放的是名为 `name` 的 `total` 首列表中的第 `index` 首（缺省为第 30 首），侧栏切换为队列页 */
async function openQueueAtCurrent(
  page: Page,
  total = 200,
  index = 30,
  name?: string,
): Promise<PlayerPage> {
  const player = await openPresets(page);
  answerLargeQueue(player.host, total, 0, name);
  player.host.answer('playback.getCurrentTrackIndex', {
    success: true,
    found: true,
    playlist: 0,
    playlistGuid: QUEUE_LIST_GUID,
    index,
  });
  // 只有「播放跟随光标」关闭时才能推算「接下来」。启动时读到的是缺省的失败应答，须由事件通知关闭状态
  await player.host.waitForListener('playback:followCursorChanged');
  await player.host.emit('playback:followCursorChanged', { enabled: false });
  player.state.track = makeTrack({
    path: `file://E:/Music/queue/${index}.flac`,
    title: `曲目 ${index}`,
  });
  await player.host.emit('playback:trackChanged', playingAt(player.state.track, index));
  await sidebarKey(page, '队列').click();
  return player;
}

// 键在粘住的节头里，拿到焦点时浏览器不能把列表滚走。不用 `click()`：它点之前会自己把元素滚到可见处
test('「接下来」节头里的「更多」用键盘打开菜单，队列不滚动', async ({ page }) => {
  await openQueueAtCurrent(page, 200, 30, LIBRARY_VIEW_PLAYLIST);
  const scroller = queueScroller(page);
  const key = page.locator('[data-queue-head="upnext"]').getByRole('button', { name: '更多' });
  await expect(key).toBeVisible();
  const before = await scroller.evaluate((box) => box.scrollTop);
  expect(before).toBeGreaterThan(0);
  await key.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: '清空接下来的曲目' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(key).toBeFocused();
  expect(await scroller.evaluate((box) => box.scrollTop)).toBe(before);
});

// 节头粘住时的位置是被测行为：滚过它原来的位置后，它停在渐隐带下沿不动
test('队列页往下滚：「接下来」的节头粘在渐隐带下沿，自己不淡出', async ({ page }) => {
  await openQueueAtCurrent(page);
  const head = page.locator('[data-scene-element="queue"] [data-queue-head="upnext"]');
  const top = async () => (await head.boundingBox())?.y;
  await expect(head).toBeVisible();
  await queueScroller(page).evaluate((box) => {
    box.scrollTop += 2000;
  });
  await expect.poll(top).toBeDefined();
  const stuck = await top();
  await queueScroller(page).evaluate((box) => {
    box.scrollTop += 300;
  });
  await expect.poll(top).toBe(stuck);
  expect(await head.evaluate((node) => Number(getComputedStyle(node).opacity))).toBe(1);
});

// 节头粘住时自带层级，编辑面板与它重叠的那一块仍要由面板接指针
test('队列页上打开编辑面板：粘住的「接下来」节头不盖住面板', async ({ page }) => {
  await openQueueAtCurrent(page);
  const head = page.locator('[data-scene-element="queue"] [data-queue-head="upnext"]');
  await expect(head).toBeVisible();
  await page.locator('[data-settings-key]').click();
  const panel = page.locator('[data-edit-panel]');
  await expect(panel).toBeVisible();
  const [under, over] = [await box(head), await box(panel)];
  const at = { x: under.x + under.width - 8, y: under.y + under.height / 2 };
  expect(at.x, '节头的右端在面板底下').toBeGreaterThan(over.x);
  expect(at.y, '节头的右端在面板底下').toBeLessThan(over.y + over.height);
  await expect
    .poll(() =>
      page.evaluate(
        ({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-edit-panel]') != null,
        at,
      ),
    )
    .toBe(true);
});

// 队列只有几首且都能放进列中时，「接下来」的节头已在顶上就不能再滚。前面还有已播放的曲目时，可滚动的距离等于那一段的高度
test('队列页内容比列短：没有前面的曲目时不能滚动', async ({ page }) => {
  await openQueueAtCurrent(page, 4, 0);
  const scroller = queueScroller(page);
  await expect(page.locator('[data-scene-element="queue"] [data-kind]').first()).toBeVisible();
  await expect.poll(() => scroller.evaluate((box) => box.scrollHeight - box.clientHeight)).toBe(0);
});

test('队列页内容比列短：前面有曲目时，能滚的量就是那一段的高度，当前曲目置顶后滚到底', async ({
  page,
}) => {
  await openQueueAtCurrent(page, 4, 2);
  const scroller = queueScroller(page);
  const earlier = page.locator('[data-scene-element="queue"] [data-queue-earlier]');
  await expect(earlier).toBeVisible();
  const height = await earlier.evaluate((node) =>
    node instanceof HTMLElement ? node.offsetHeight : 0,
  );
  await expect
    .poll(() => scroller.evaluate((box) => box.scrollHeight - box.clientHeight))
    .toBe(height);
  await expect.poll(() => scroller.evaluate((box) => box.scrollTop)).toBe(height);
});

interface TreeLayer {
  readonly width: number;
  readonly height: number;
}

/** 关键帧对象中除渐隐属性以外自带的键 */
const KEYFRAME_META = new Set(['offset', 'computedOffset', 'easing', 'composite']);

// 渐隐动画能与滚动一起在合成线程上计算，取决于三个前提，而不是某个视觉数值：滚动容器本身是合成滚动，
// `opacity` 只由一个动画控制，`opacity` 与 `filter` 不写在同一个动画里。任何一条不满足，动画都会回到主线程，
// 主线程繁忙时跟不上滚动，滚动区的裁切线处会露出未渐隐的内容。因此用例直接断言这三个前提，不测量像素
test('队列页上下渐隐：滚动容器是合成滚动，每张卡的 opacity 只由一个滚动时间线动画管', async ({
  page,
}) => {
  await openQueueAtCurrent(page);
  const card = page.locator('[data-scene-element="queue"] [data-kind="upnext"]').first();
  await expect(card).toBeVisible();
  const animations = await card.evaluate((node) =>
    node.getAnimations().map((animation) => ({
      scrollDriven: animation.timeline?.constructor.name === 'ViewTimeline',
      properties: [
        ...new Set(
          (animation.effect instanceof KeyframeEffect
            ? animation.effect.getKeyframes()
            : []
          ).flatMap((frame) => Object.keys(frame)),
        ),
      ],
    })),
  );
  const written = animations.map((animation) => ({
    ...animation,
    properties: animation.properties.filter((name) => !KEYFRAME_META.has(name)),
  }));
  expect(written.every((animation) => animation.scrollDriven)).toBe(true);
  expect(written.every((animation) => animation.properties.length === 1)).toBe(true);
  expect(written.filter((animation) => animation.properties[0] === 'opacity')).toHaveLength(1);

  // 滚动容器是合成滚动：渲染进程中有一个图层，大小等于它的可视宽度与滚动高度
  const scroller = queueScroller(page);
  const size = await scroller.evaluate((box) => ({
    width: box.clientWidth,
    height: box.scrollHeight,
  }));
  const cdp = await page.context().newCDPSession(page);
  let layers: readonly TreeLayer[] = [];
  cdp.on('LayerTree.layerTreeDidChange', (event: { layers?: TreeLayer[] }) => {
    if (event.layers) layers = event.layers;
  });
  await cdp.send('LayerTree.enable');
  await scroller.evaluate((box) => {
    box.scrollTop += 1;
  });
  await expect
    .poll(() =>
      layers.some(
        (layer) =>
          Math.round(layer.width) === size.width && Math.abs(layer.height - size.height) <= 1,
      ),
    )
    .toBe(true);
});

test('队列页往上滚后出现定位键，点它滚回前面的曲目整段藏在上方的位置，键随即藏起', async ({
  page,
}) => {
  const player = await openQueueAtCurrent(page);
  const locate = page.locator('[data-scene-element="queue"] [data-queue-locate]');
  // 前面一段整体位于上方时，滚动位置等于这一段的高度。这一段平时不可见，不渲染任何行，只由高度撑开
  const earlierHeight = () =>
    page.evaluate(
      () => document.querySelector<HTMLElement>('[data-queue-earlier]')?.offsetHeight ?? 0,
    );
  const gap = async () => {
    const top = await queueScroller(page).evaluate((box) => box.scrollTop);
    return Math.round(top - (await earlierHeight()));
  };
  await expect.poll(earlierHeight).toBeGreaterThan(0);
  await expect.poll(gap).toBe(0);
  await expect(locate).toHaveAttribute('data-queue-locate', 'hidden');

  await queueScroller(page).evaluate((box) => {
    box.scrollTop -= 300;
  });
  await expect.poll(gap).toBe(-300);
  await expect(locate).toHaveAttribute('data-queue-locate', 'shown');
  await locate.locator('button').click();
  await expect.poll(gap).toBe(0);
  await expect(locate).toHaveAttribute('data-queue-locate', 'hidden');
  expect(player.errors).toEqual([]);
});

test('右侧卡开着队列，进沉浸视图在队列页滚到远处再退出：右侧卡的行还在，不是一屏占位行', async ({
  page,
}) => {
  // 「接下来」的读取窗口只有一份，同一时刻只服务一个正在显示的列表。沉浸视图遮住右侧卡时，右侧卡不占用读取窗口，
  // 退出视图后须重新读取
  const player = await openQueueAtCurrent(page, 3000);
  await stepHistory(page, 'back');
  // 试验页没有后端，启动遮罩一直存在，会遮住右侧卡的键
  await page.evaluate(() => document.getElementById('server-loading')?.remove());
  await page.locator('[data-right-card-key="queue"]').click();
  const cardRows = () =>
    page.evaluate(
      () =>
        document.querySelectorAll('[data-right-card] [data-queue-row][data-kind="upnext"]').length,
    );
  await expect.poll(cardRows).toBeGreaterThan(0);
  await stepHistory(page, 'forward');
  const inView = element(page, 'queue');
  await expect(inView).toBeVisible();
  const farRows = () =>
    inView.evaluate((root) => {
      const box = root.querySelector('[data-queue-page]')?.parentElement;
      if (box) box.scrollTop = 80000;
      return root.querySelectorAll('[data-queue-row][data-kind="upnext"]').length;
    });
  await expect.poll(farRows).toBeGreaterThan(0);
  await stepHistory(page, 'back');
  await expect(page.locator('[data-right-card]')).toBeVisible();
  await expect.poll(cardRows).toBeGreaterThan(0);
  expect(player.errors).toEqual([]);
});

/** 经试验页提供的 `__immersive.back()` 与 `forward()` 后退或前进，与鼠标侧键使用同一路径 */
async function stepHistory(page: Page, direction: 'back' | 'forward') {
  await page.evaluate((name) => {
    const harness: unknown = Reflect.get(window, '__immersive');
    const step = typeof harness === 'object' && harness ? Reflect.get(harness, name) : null;
    if (typeof step !== 'function') throw new Error(`试验页没有挂上 __immersive.${name}`);
    Reflect.apply(step, harness, []);
  }, direction);
}

test('后退离开视图再前进回来：侧栏的页与展开方式回到离开前的样子', async ({ page }) => {
  await openPresets(page);
  await sidebarKey(page, '队列').click();
  await expect(element(page, 'queue')).toBeVisible();
  await stepHistory(page, 'back');
  await expect(page.locator('[data-scene="presets"]')).toBeHidden();
  await stepHistory(page, 'forward');
  await expect(element(page, 'queue')).toBeVisible();
  await expect(element(page, 'lyrics')).toHaveCount(0);
  await toggleSidebar(page, '收起侧栏');
  await expect(element(page, 'queue')).toHaveCount(0);
  await stepHistory(page, 'back');
  await expect(page.locator('[data-scene="presets"]')).toBeHidden();
  await stepHistory(page, 'forward');
  await expect(element(page, 'sidebar-keys')).toBeVisible();
  await expect(element(page, 'queue')).toHaveCount(0);
  await element(page, 'more').getByRole('button').click();
  await expect(page.getByRole('menuitem', { name: '展开侧栏' })).toBeVisible();
});

test('没有歌词时从更多菜单展开侧栏：歌词栏出来，画说明与「搜索在线歌词」；再收起回到居中', async ({
  page,
}) => {
  await openPresets(page, { lyrics: false });
  await expect(element(page, 'lyrics')).toHaveCount(0);
  await toggleSidebar(page, '展开侧栏');
  const column = element(page, 'lyrics');
  await expect(column).toBeVisible();
  await expect(column.getByRole('status')).toBeVisible();
  await expect(column.getByRole('button', { name: '搜索在线歌词' })).toBeVisible();
  await toggleSidebar(page, '收起侧栏');
  await expect(element(page, 'lyrics')).toHaveCount(0);
});

test('窗宽不到 700 退居中：没有歌词栏与侧栏的键，菜单里也没有侧栏开关', async ({ page }) => {
  await openPresets(page, { width: 960, height: 600 });
  await page.setViewportSize({ width: 640, height: 600 });
  await expect(element(page, 'lyrics')).toHaveCount(0);
  await expect(element(page, 'sidebar-keys')).toHaveCount(0);
  await element(page, 'more').getByRole('button').click();
  await expect(page.getByRole('menuitem', { name: /侧栏/ })).toHaveCount(0);
});

test('当前封面的共享名字整页只有一个', async ({ page }) => {
  await openPresets(page);
  const holders = await page.evaluate(
    () =>
      [...document.querySelectorAll<HTMLElement>('*')].filter(
        (node) => getComputedStyle(node).viewTransitionName === 'scene-cover',
      ).length,
  );
  expect(holders).toBe(1);
});

test('控制层的键：设置键与退出键是 36 的正圆，侧栏键的托盘也是 36 高，没有被挤扁；中线同在 y = 38', async ({
  page,
}) => {
  await openPresets(page);
  const tray = page.locator('[data-key-tray]');
  const keys = [
    tray.filter({ has: page.locator('[data-settings-key]') }),
    element(page, 'sidebar-keys'),
    tray.filter({ has: page.getByRole('button', { name: '退出沉浸' }) }),
  ];
  for (const key of keys) await expect(key).toBeVisible();
  const rects = await Promise.all(keys.map((key) => box(key)));
  expect(rects[0]?.width).toBe(36);
  expect(rects[2]?.width).toBe(36);
  for (const rect of rects) {
    expect(rect.height).toBe(36);
    expect(rect.y + rect.height / 2).toBeCloseTo(38, 0);
  }
});

test('视图过渡进行时接着点别的页面键：每一下都有效，停在最后点的那一页', async ({ page }) => {
  await openPresets(page);
  const places = await Promise.all(
    (['队列', '历史', '歌词'] as const).map((name) => box(sidebarKey(page, name))),
  );
  for (const [index, key] of places.entries()) {
    // 后两下都要落在前一次过渡的途中
    if (index > 0) await page.locator('html[data-scene-transition]').waitFor({ state: 'attached' });
    await page.mouse.click(key.x + key.width / 2, key.y + key.height / 2);
  }
  await expect(sidebarKey(page, '歌词')).toHaveAttribute('aria-pressed', 'true');
  await expect(element(page, 'lyrics')).toBeVisible();
});

test('视图盖住标题栏时撤掉最大化键的矩形，右上角悬停不弹贴靠布局；退出后补报', async ({ page }) => {
  const player = await openPresets(page);
  const calls = () => player.calls('window.setMaximizeButtonRegion');
  await expect.poll(() => calls().at(-1)).toEqual({});
  const before = calls().length;
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-scene="presets"]')).toHaveCount(0);
  await expect.poll(() => calls().length).toBeGreaterThan(before);
  expect(calls().at(-1)).toHaveProperty('region');
});

test('悬停进度线：线上出竖标、线不变粗，上方弹出那一刻的时间与歌词，移开后收起', async ({
  page,
}) => {
  await openPresets(page);
  const progress = element(page, 'progress');
  const slider = progress.locator('[role="slider"]');
  const marker = progress.locator('[data-seek-preview]');
  const groove = progress.locator('[data-seek-fill]').locator('..');
  const track = await box(slider);
  const thickness = (await box(groove)).height;
  await expect(marker).not.toHaveAttribute('data-visible', 'true');
  // 曲目长 175 s，歌词分别从 1、5、9 s 开始：悬停在 7 s 处对应第二句
  const x = track.x + track.width * (7 / 175);
  await page.mouse.move(x, track.y + track.height / 2);
  // 只找沉浸视图弹出的气泡：主窗口播放栏的预览为淡入淡出常驻页面，静止时不可见，同样带这个标记
  const popover = page.getByRole('tooltip').locator('[data-seek-lyrics]');
  await expect(popover).toContainText('第二句');
  await expect(page.getByRole('tooltip')).toContainText('0:07');
  expect((await box(page.getByRole('tooltip'))).y, '弹在线的上方').toBeLessThan(track.y);
  await expect(marker).toHaveAttribute('data-visible', 'true');
  const tick = await box(marker);
  expect(tick.x + tick.width / 2).toBeCloseTo(x, 0);
  expect((await box(groove)).height, '线不变粗').toBe(thickness);
  await page.mouse.move(track.x + track.width / 2, 10);
  await expect(marker).not.toHaveAttribute('data-visible', 'true');
  await expect(popover).toHaveCount(0);
});

test('键盘在进度线上移动时，滑块的说明指向页面里真有的元素', async ({ page }) => {
  await openPresets(page);
  const slider = element(page, 'progress').locator('[role="slider"]');
  await slider.focus();
  await page.keyboard.press('ArrowRight');
  const id = await slider.getAttribute('aria-describedby');
  expect(id).toBeTruthy();
  await expect(page.locator(`[id="${id}"]`)).toHaveCount(1);
});

test('进度线的命中区只有线上下各 8：时间行不接指针，元素的总高不变', async ({ page }) => {
  await openPresets(page);
  const progress = element(page, 'progress');
  const slider = progress.locator('[role="slider"]');
  const marker = progress.locator('[data-seek-preview]');
  const hit = await box(slider);
  expect(hit.height, '线 6 加上下各 8').toBe(22);
  expect((await box(progress)).height, '含下面的时间行').toBe(44);
  const x = hit.x + hit.width / 2;
  // 命中区下沿以内仍会触发，下沿以外（时间行）不触发
  await page.mouse.move(x, hit.y + hit.height - 2);
  await expect(marker).toHaveAttribute('data-visible', 'true');
  await page.mouse.move(x, hit.y + hit.height + 6);
  await expect(marker).not.toHaveAttribute('data-visible', 'true');
});

async function changeTitle(player: PlayerPage, title: string, n: number): Promise<void> {
  const next = makeTrack({ path: `file://E:/Music/Other/0${n} Long.flac`, title });
  player.state.track = next;
  await player.host.emit('playback:trackChanged', next);
}

test('传送带的两份字：开头有空白或整条从右向左书写，次份仍接在首份后面、第一个字的位置恰差一圈', async ({
  page,
}) => {
  const player = await openPresets(page);
  const parts = element(page, 'info').locator('[data-conveyor] > span > span');
  const sample = () =>
    parts.evaluateAll((nodes) => {
      // 第一个看得见的字的左缘；首份行首的空白不占位，次份在间隔之后的空白占位
      const glyph = (node: Element) => {
        const text = node.firstChild;
        const at = text?.textContent?.search(/\S/) ?? 0;
        if (!text || at < 0) return 0;
        const range = document.createRange();
        range.setStart(text, at);
        range.setEnd(text, at + 1);
        return range.getBoundingClientRect().left;
      };
      const [lead, , tail] = nodes;
      if (!lead || !tail) return null;
      return {
        loop: tail.getBoundingClientRect().left - lead.getBoundingClientRect().left,
        leadWidth: lead.getBoundingClientRect().width,
        shift: glyph(tail) - glyph(lead),
      };
    });
  const filler =
    'a very long track title that cannot possibly fit in the cover column of the preset';
  const titles = [
    `  ${filler}`,
    'هذا عنوان طويل جدا لأغنية تستخدم لاختبار التمرير المتصل بين البداية والنهاية أيضا وأكثر',
    '1. هذا عنوان طويل جدا لأغنية تستخدم لاختبار التمرير المتصل بين البداية والنهاية أيضا',
  ];
  for (const [index, title] of titles.entries()) {
    await changeTitle(player, title, index + 3);
    await expect(parts).toHaveCount(3);
    // 换曲有文字交换的过渡，等首份换成这一首再量
    await expect(parts.first()).toHaveText(title.trim());
    const measured = await sample();
    expect(measured, title).not.toBeNull();
    // 一圈比一份字宽，才是首份、间隔、次份依次向右排
    expect.soft(measured?.loop, title).toBeGreaterThan(measured?.leadWidth ?? Infinity);
    // 两份的第一个字相距恰好是一圈，位移一圈后次份才落在首份的位置上
    expect.soft(measured?.shift, title).toBeCloseTo(measured?.loop ?? Infinity, 1);
  }
});

test('曲名放不下时按传送带滚：后面接一份相同的字，停顿后滚一圈回到原点；放得下时只有一份', async ({
  page,
}) => {
  const player = await openPresets(page);
  const change = (title: string, n: number) => changeTitle(player, title, n);
  const clip = element(page, 'info').locator('[data-conveyor]');
  await change(
    'A very long track title that cannot possibly fit in the cover column of the preset',
    3,
  );
  await expect(clip).toHaveCount(1);
  const parts = clip.locator('> span > span');
  await expect(parts).toHaveCount(3);
  await expect(parts.nth(2)).toHaveAttribute('aria-hidden', 'true');
  const rest = await parts.evaluateAll((nodes) => {
    const [lead, , tail] = nodes.map((node) => node.getBoundingClientRect());
    return { origin: lead?.left ?? 0, loop: (tail?.left ?? 0) - (lead?.left ?? 0) };
  });
  // 停顿 3 s 后才开始滚动
  const inner = clip.locator('> span');
  await expect
    .poll(() => inner.evaluate((node) => node.getAnimations().length), { timeout: 8000 })
    .toBeGreaterThan(0);
  // 跳到滚动结束前的瞬间：第二份文字正好位于第一份的初始位置
  const end = await inner.evaluate((node) => {
    const animation = node.getAnimations()[0];
    const timing = animation?.effect?.getComputedTiming();
    animation?.pause();
    if (animation && timing) animation.currentTime = Number(timing.duration) - 0.01;
    const tail = node.children[2]?.getBoundingClientRect();
    return { tail: tail?.left ?? 0, duration: Number(timing?.duration) };
  });
  expect(end.tail).toBeCloseTo(rest.origin, 0);
  // 28 号字的滚动速度为 36 × 28 ÷ 13 像素每秒
  expect(end.duration).toBeCloseTo((rest.loop / ((36 * 28) / 13)) * 1000, -2);
  await change('Short', 4);
  await expect(clip).toHaveCount(0);
});

test('窗口小于最小尺寸、分栏整幅缩小时，传送带滚完一圈第二份仍落在第一份原来的位置', async ({
  page,
}) => {
  const player = await openPresets(page, { width: 320, height: 300 });
  await changeTitle(
    player,
    'A very long track title that cannot possibly fit in the cover column of the preset',
    3,
  );
  const clip = element(page, 'info').locator('[data-conveyor]');
  await expect(clip).toHaveCount(1);
  // 整幅缩放过：屏幕上量到的宽小于排版宽
  const scale = await clip.evaluate(
    (node) => node.getBoundingClientRect().width / node.clientWidth,
  );
  expect(scale).toBeLessThan(0.9);
  const inner = clip.locator('> span');
  const origin = await inner
    .locator('> span')
    .first()
    .evaluate((node) => node.getBoundingClientRect().left);
  await expect
    .poll(() => inner.evaluate((node) => node.getAnimations().length), { timeout: 8000 })
    .toBeGreaterThan(0);
  const tail = await inner.evaluate((node) => {
    const animation = node.getAnimations()[0];
    animation?.pause();
    const duration = Number(animation?.effect?.getComputedTiming().duration);
    if (animation) animation.currentTime = duration - 0.01;
    return node.children[2]?.getBoundingClientRect().left ?? 0;
  });
  expect(tail).toBeCloseTo(origin, 0);
});

test('收起侧栏：侧栏朝正中线缩着收起，播完再卸；再展开放大回来；侧栏不进视图过渡层', async ({
  page,
}) => {
  await openPresets(page);
  const phased = page.locator('[data-preset="split"] [data-phase]');
  // 挂载时已打开的侧栏不计为进场
  await expect(phased).toHaveCount(0);
  await toggleSidebar(page, '收起侧栏');
  await expect(phased).toHaveAttribute('data-phase', 'leave');
  const leaving = await phased.evaluate((node) => {
    const style = getComputedStyle(node);
    return {
      inert: node.hasAttribute('inert'),
      position: style.position,
      pointerEvents: style.pointerEvents,
      animation: style.animationName,
      duration: style.animationDuration,
      // 缩放原点位于栏宽的 1/11 处，即窗口的中线
      origin: Number.parseFloat(style.transformOrigin) / node.getBoundingClientRect().width,
    };
  });
  expect(leaving.inert).toBe(true);
  expect(leaving.position).toBe('absolute');
  expect(leaving.pointerEvents).toBe('none');
  expect(leaving.animation).toContain('side-shrink');
  expect(leaving.animation).toContain('side-fade-out');
  // 位移与缩放 500 ms，淡出 334 ms，两个时长都是按 0.5 倍速放慢后的值
  expect(seconds(leaving.duration)).toEqual([0.5, 0.334]);
  expect(leaving.origin).toBeCloseTo(1 / 11, 1);
  // 侧栏是页面中的活动元素，过渡层中没有它的名称
  expect(
    await page.evaluate(() =>
      document.getAnimations().some((animation) => {
        const target = animation.effect instanceof KeyframeEffect ? animation.effect : null;
        return target?.pseudoElement?.includes('scene-side') ?? false;
      }),
    ),
  ).toBe(false);
  // 动画播完后才卸载
  await expect(phased).toHaveCount(0, { timeout: 3000 });
  await expect(element(page, 'lyrics')).toHaveCount(0);

  await toggleSidebar(page, '展开侧栏');
  await expect(element(page, 'lyrics')).toBeVisible();
  await expect(phased).toHaveAttribute('data-phase', 'enter');
  const entering = await phased.evaluate((node) => {
    const style = getComputedStyle(node);
    return { animation: style.animationName, duration: style.animationDuration };
  });
  expect(entering.animation).toContain('side-grow');
  expect(seconds(entering.duration)).toEqual([0.5, 0.166]);
});

/** 把计算得到的一组动画时长（秒）舍入到毫秒：`calc(250ms / 0.3)` 的结果不是整毫秒 */
function seconds(durations: string): number[] {
  return durations.split(',').map((value) => Math.round(Number.parseFloat(value) * 1000) / 1000);
}

test('居中时点另一页的键展开侧栏：只起一次视图过渡，封面列的滑动不被打断', async ({ page }) => {
  await page.addInitScript(() => {
    const original = document.startViewTransition.bind(document);
    Reflect.set(window, '__transitionStarts', 0);
    Reflect.set(document, 'startViewTransition', (update: () => void) => {
      Reflect.set(window, '__transitionStarts', Reflect.get(window, '__transitionStarts') + 1);
      return original(update);
    });
  });
  const starts = () => page.evaluate(() => Number(Reflect.get(window, '__transitionStarts')));
  await openPresets(page);
  await sidebarKey(page, '歌词').click();
  await expect(element(page, 'lyrics')).toHaveCount(0);
  const before = await starts();
  await sidebarKey(page, '队列').click();
  await expect(element(page, 'queue')).toBeVisible();
  expect(await starts()).toBe(before + 1);
});

/** 记录每次视图过渡从就绪到结束的时长：具名元素在过渡进行中被移除时，浏览器会提前结束整次过渡 */
async function recordTransitions(page: Page): Promise<() => Promise<number[]>> {
  await page.addInitScript(() => {
    const original = document.startViewTransition.bind(document);
    const runs: number[] = [];
    Reflect.set(window, '__transitionRuns', runs);
    Reflect.set(document, 'startViewTransition', (update: () => void) => {
      const transition = original(update);
      transition.ready.then(
        () => {
          const readyAt = performance.now();
          void transition.finished.then(() => runs.push(performance.now() - readyAt));
        },
        () => undefined,
      );
      return transition;
    });
  });
  return () => page.evaluate(() => Reflect.get(window, '__transitionRuns') as number[]);
}

test('悬停着提示点 Coverflow 键：提示气泡中途被移除，视图过渡仍播满，不被提前结束', async ({
  page,
}) => {
  const runs = await recordTransitions(page);
  await openPresets(page);
  const key = page.locator('[data-coverflow-key]');
  await key.hover();
  await expect(page.getByRole('tooltip')).toBeVisible();
  await key.click();
  await expect.poll(async () => (await runs()).length).toBe(1);
  // 过渡的位移时长为 500 ms，被提前结束时测得的时长远小于该值
  expect((await runs())[0]).toBeGreaterThan(400);
});

test('换了布局再按「取消」：编辑面板中途卸下，换回去的视图过渡仍播满', async ({ page }) => {
  const runs = await recordTransitions(page);
  await openPresets(page);
  await page.locator('[data-settings-key]').click();
  const panel = page.locator('[data-edit-panel]');
  await panel.getByText('满幅封面').click();
  await expect(page.locator('[data-preset="bleed"]').first()).toBeVisible();
  await expect.poll(async () => (await runs()).length).toBe(1);
  await panel.locator('[data-edit-cancel]').click();
  await expect(panel).toHaveCount(0);
  await expect.poll(async () => (await runs()).length).toBe(2);
  expect((await runs()).every((ms) => ms > 400)).toBe(true);
});

test('浏览面板开着时换到没有歌词的曲目：侧栏直接收起，封面不从面板上滑过', async ({ page }) => {
  const runs = await recordTransitions(page);
  const player = await openPresets(page);
  await page.keyboard.press('Control+B');
  await expect(page.locator('[data-browser-panel]')).toBeVisible();
  player.host.answer('lyrics.get', { success: true, available: false, path: '' });
  const next = makeTrack({ path: 'file://E:/Music/Other/03 Plain.flac', title: 'Plain' });
  player.state.track = next;
  await player.host.emit('playback:trackChanged', next);
  await expect(element(page, 'lyrics')).toHaveCount(0);
  expect(await runs()).toEqual([]);
});

test('减弱动效：收起的侧栏当帧卸，不留退场', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openPresets(page);
  await toggleSidebar(page, '收起侧栏');
  await expect(element(page, 'lyrics')).toHaveCount(0, { timeout: 500 });
  await expect(page.locator('[data-preset="split"] [data-phase]')).toHaveCount(0);
});

test('没有歌词时点亮着的队列键收起侧栏：退场的栏里还是队列，缩完才卸', async ({ page }) => {
  await openPresets(page, { lyrics: false });
  const phased = page.locator('[data-preset="split"] [data-phase]');
  await sidebarKey(page, '队列').click();
  await expect(element(page, 'queue')).toBeVisible();
  await sidebarKey(page, '队列').click();
  await expect(phased).toHaveAttribute('data-phase', 'leave');
  await expect(phased.locator('[data-scene-element="queue"]')).toHaveCount(1);
  await expect(element(page, 'lyrics')).toHaveCount(0);
  await expect(phased).toHaveCount(0, { timeout: 3000 });
});

test('没有歌词、侧栏展开着时收起：退场的栏里说明还在，缩完才卸', async ({ page }) => {
  await openPresets(page, { lyrics: false });
  const phased = page.locator('[data-preset="split"] [data-phase]');
  await toggleSidebar(page, '展开侧栏');
  await expect(element(page, 'lyrics').getByRole('status')).toBeVisible();
  await toggleSidebar(page, '收起侧栏');
  await expect(phased).toHaveAttribute('data-phase', 'leave');
  await expect(phased.getByRole('status')).toBeVisible();
  await expect(phased).toHaveCount(0, { timeout: 3000 });
});

const toolbar = (page: Page): Locator => page.locator('[data-lyrics-toolbar]');
const tool = (page: Page, name: string): Locator => page.locator(`[data-lyrics-tool="${name}"]`);

test('歌词工具条：宽档放得下全部键，窗宽 1280 与宽档下限 1251 都没有键被挤出条外，字号块收窄、校正块保持原宽', async ({
  page,
}) => {
  await openPresets(page);
  for (const width of [1280, 1251]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(toolbar(page).locator('[data-form]')).toHaveAttribute('data-form', 'wide');
    await expect
      .poll(async () => {
        const bar = await box(toolbar(page));
        const last = await box(tool(page, 'settings'));
        return Math.round(bar.x + bar.width - (last.x + last.width));
      })
      .toBeGreaterThanOrEqual(0);
    const font = await box(toolbar(page).getByRole('group', { name: '歌词缩放' }));
    const timing = await box(toolbar(page).getByRole('group', { name: '时间校正' }));
    expect(timing.width, String(width)).toBeCloseTo(163, 0);
    expect(font.width, String(width)).toBeGreaterThanOrEqual(100);
    const slider = await box(
      toolbar(page).getByRole('group', { name: '歌词缩放' }).getByRole('slider'),
    );
    expect(slider.width, String(width)).toBeGreaterThanOrEqual(36);
  }
});

test('歌词工具条：对齐键轮换居左、居中、居右，歌词栏跟着变，键名带当前对齐', async ({ page }) => {
  await openPresets(page);
  const align = tool(page, 'align');
  const lyrics = element(page, 'lyrics').locator('[data-lyrics-align]').first();
  await expect(align).toHaveAccessibleName('文字对齐：居左');
  await expect(lyrics).toHaveAttribute('data-lyrics-align', 'left');
  await align.click();
  await expect(align).toHaveAccessibleName('文字对齐：居中');
  await expect(lyrics).toHaveAttribute('data-lyrics-align', 'center');
  await align.click();
  await expect(align).toHaveAccessibleName('文字对齐：居右');
  await expect(lyrics).toHaveAttribute('data-lyrics-align', 'right');
  await align.click();
  await expect(lyrics).toHaveAttribute('data-lyrics-align', 'left');
});

test('歌词工具条：歌词没有译文和音译时两个开关都在，都置灰', async ({ page }) => {
  await openPresets(page);
  for (const name of ['translation', 'romanization'])
    await expect(tool(page, name)).toHaveAttribute('aria-disabled', 'true');
});

test('歌词工具条：缩放块两端的 A− 与 A+ 每次 5%，滑块与滚轮调的是同一个值', async ({ page }) => {
  await openPresets(page);
  const group = toolbar(page).getByRole('group', { name: '歌词缩放' });
  await expect(group).toContainText('100%');
  await group.getByRole('button', { name: '增大字号' }).click();
  await expect(group).toContainText('105%');
  await group.getByRole('button', { name: '减小字号' }).click();
  await group.getByRole('button', { name: '减小字号' }).click();
  await expect(group).toContainText('95%');
  await group.getByRole('slider').focus();
  await page.keyboard.press('ArrowRight');
  await expect(group).toContainText('100%');
  // 向上滚动增大，向下滚动减小，每格 5%
  const rect = await box(group);
  await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await page.mouse.wheel(0, -100);
  await expect(group).toContainText('105%');
  await page.mouse.wheel(0, 100);
  await expect(group).toContainText('100%');
});

test('歌词工具条：校正块的步进与恢复键', async ({ page }) => {
  await openPresets(page);
  const group = toolbar(page).getByRole('group', { name: '时间校正' });
  await expect(group).toContainText('0 s');
  await group.getByRole('button', { name: '延后 0.5 秒' }).click();
  await expect(group).toContainText('+0.5 s');
  await group.getByRole('button', { name: '提前 0.1 秒' }).click();
  await expect(group).toContainText('+0.4 s');
  await group.getByRole('button', { name: '恢复原时间' }).click();
  await expect(group).toContainText('0 s');
});

test('歌词工具条：搜索展开成输入框，第一次 Esc 只收起搜索，第二次才离开视图', async ({ page }) => {
  await openPresets(page);
  await tool(page, 'search').click();
  const query = toolbar(page).getByRole('searchbox', { name: '搜索关键词' });
  await expect(query).toBeFocused();
  await expect(page.locator('[data-lyrics-toolbar-results]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(query).toHaveCount(0);
  await expect(page.locator('[data-scene="presets"]')).toBeVisible();
  await expect(tool(page, 'search')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-scene="presets"]')).toHaveCount(0);
});

test('歌词工具条：窗宽 700 时字号与校正收成图标键，点开是小面板，Esc 先收面板', async ({
  page,
}) => {
  await openPresets(page, { width: 700, height: 600 });
  await expect(toolbar(page).getByRole('group', { name: '歌词缩放' })).toHaveCount(0);
  await expect(tool(page, 'font')).toBeVisible();
  await expect(tool(page, 'timing')).toBeVisible();
  await tool(page, 'font').click();
  const panel = page.getByRole('dialog', { name: '歌词缩放' });
  await expect(panel.getByRole('slider')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(page.locator('[data-scene="presets"]')).toBeVisible();
});

test('歌词工具条：歌词设置键离开沉浸视图', async ({ page }) => {
  await openPresets(page);
  await tool(page, 'settings').click();
  await expect(page.locator('[data-scene="presets"]')).toHaveCount(0);
});

test('歌词工具条：收起成单个图标，再展开；收起后键都不可达', async ({ page }) => {
  await openPresets(page);
  const bar = toolbar(page).locator('[data-state]');
  await expect(bar).toHaveAttribute('data-state', 'open');
  await tool(page, 'collapse').click();
  await expect(bar).toHaveAttribute('data-state', 'collapsed');
  await expect.poll(async () => (await box(bar)).width).toBeCloseTo(40, 0);
  await expect.poll(async () => (await box(bar)).height).toBeCloseTo(40, 0);
  await expect(tool(page, 'expand')).toBeFocused();
  await expect(tool(page, 'search')).not.toBeFocused();
  await tool(page, 'expand').click();
  await expect(bar).toHaveAttribute('data-state', 'open');
  await expect.poll(async () => (await box(bar)).width).toBeCloseTo(0.55 * 1280 - 112, 0);
  await expect.poll(async () => (await box(bar)).height).toBeCloseTo(72, 0);
});

test('歌词工具条：存档里是收起的，进视图就是单个图标，点开能展开', async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem('default-theme.immersive.lyricsToolbarCollapsed.v1', 'on'),
  );
  await openPresets(page);
  const bar = toolbar(page).locator('[data-state]');
  await expect(bar).toHaveAttribute('data-state', 'collapsed');
  await expect.poll(async () => (await box(bar)).width).toBeCloseTo(40, 0);
  await tool(page, 'expand').click();
  await expect(bar).toHaveAttribute('data-state', 'open');
});
