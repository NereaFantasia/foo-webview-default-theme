import { expect, test, type Locator, type Page } from '@playwright/test';
import { libraryAnswers } from '../fixtures/albumLibrary.ts';
import { albumRow } from '../fixtures/libraryRows.ts';
import { installFakeQueue, queueTracks } from '../fixtures/fakeQueue.ts';
import {
  openPlayer,
  PLAYING_TRACK,
  type OpenPlayerOptions,
  type PlayerPage,
} from '../fixtures/playerPage.ts';

test('完整窗口的播放栏底边不超出可见区域', async ({ page }) => {
  await openPlayer(page);
  await page
    .locator('main')
    .first()
    .evaluate((node) => {
      const content = document.createElement('div');
      content.style.height = '1400px';
      node.append(content);
    });
  const bar = page.locator('[data-player-bar]');
  await expect(bar).toBeVisible();
  const box = await bar.boundingBox();
  expect(box).not.toBeNull();
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(800);
  await expect(page.locator('[data-full-window]')).toHaveCSS('height', '800px');
});

const LONG: OpenPlayerOptions = {
  state: {
    track: {
      ...PLAYING_TRACK,
      title: 'Luv (sic) Part 3 [feat. Shing02] (Extended Album Version)',
      artist: 'Nujabes feat. Shing02 and Hydeout Productions',
      album: 'Modal Soul Extended Edition',
    },
  },
};

async function openMini(
  page: Page,
  options: OpenPlayerOptions = {},
  via: 'menu' | 'bar' | 'immersive' | 'split' | 'coverflow' = 'menu',
) {
  const player = await openPlayer(page, options);
  let bounds = { x: 180, y: 120, width: options.width ?? 1280, height: 800 };
  let min = { width: 640, height: 400 };
  let max = { width: 0, height: 0 };
  player.host.answer('window.getMode', {
    success: true,
    mode: 'standalone',
    panelMode: false,
    windowId: 'main',
  });
  player.host.answer('window.getBounds', () => ({ success: true, ...bounds }));
  player.host.answer('window.getMinSize', () => ({ success: true, ...min, windowId: 'main' }));
  player.host.answer('window.getMaxSize', () => ({ success: true, ...max, windowId: 'main' }));
  player.host.answer('window.isResizable', { success: true, resizable: true, windowId: 'main' });
  player.host.answer('window.getState', () => ({
    success: true,
    ...bounds,
    maximized: false,
    minimized: false,
    fullscreen: false,
    alwaysOnTop: false,
    focused: true,
    isMaximized: false,
    isMinimized: false,
    isFullscreen: false,
    isAlwaysOnTop: false,
    isFocused: true,
  }));
  player.host.answer('window.setMinSize', (params) => {
    min = { width: Number(params['width']), height: Number(params['height']) };
    return { success: true, ...min, windowId: 'main' };
  });
  player.host.answer('window.setMaxSize', (params) => {
    max = { width: Number(params['width']), height: Number(params['height']) };
    return { success: true, ...max, windowId: 'main' };
  });
  player.host.answer('window.setResizable', (params) => ({
    success: true,
    resizable: params['resizable'] === true,
    windowId: 'main',
  }));
  player.host.answer('window.setBounds', async (params) => {
    bounds = {
      x: Number(params['x'] ?? bounds.x),
      y: Number(params['y'] ?? bounds.y),
      width: Number(params['width'] ?? bounds.width),
      height: Number(params['height'] ?? bounds.height),
    };
    await page.setViewportSize({ width: bounds.width, height: bounds.height });
    return { success: true };
  });
  player.host.answer('window.setFullscreen', (params) => ({
    success: true,
    fullscreen: params['enabled'] === true,
    windowId: 'main',
  }));
  player.host.answer('window.setAlwaysOnTop', { success: true });
  player.host.answer('window.startDrag', { success: true });
  player.host.answer('rating.set', (params) => ({
    success: true,
    path: String(params['path']),
    rating: Number(params['rating']),
    storage: 'stats',
  }));
  await page
    .locator('[data-menu="main"]')
    .evaluate((node) => node.setAttribute('data-retained', 'yes'));
  if (via === 'bar') {
    await page.locator('[data-player-bar] [data-player-key="mini"]').click();
  } else if (via !== 'menu') {
    // 沉浸视图里只能从托盘菜单进
    await page.locator('[data-player-bar] [data-player-key="cover"]').click();
    const view = page.getByRole('region', { name: '正在播放' });
    await expect(view).toBeVisible();
    await expect
      .poll(() => view.evaluate((node) => node.getAnimations().length), { message: '进场播完' })
      .toBe(0);
    if (via === 'coverflow') {
      await page.locator('[data-coverflow-key]').click();
      await expect(page.locator('[data-stage="coverflow"] canvas[data-engine]')).toBeAttached();
    }
    if (via !== 'immersive') {
      await expect(view.locator('.amll-lyric-player').first()).toBeVisible();
    }
    await player.host.emit('tray:menuItemClicked', { id: 'miniPlayer' });
  } else {
    await page.locator('[data-menu="main"]').click();
    await page.getByRole('menuitem', { name: '迷你播放器', exact: true }).click();
  }
  const root = page.locator('[data-mini-player]');
  await expect(root).toBeVisible();
  await expect(root).toHaveAttribute('aria-busy', 'false');
  await expect.poll(() => bounds.width).toBe(348);
  return { ...player, root, bounds: () => bounds };
}

/** 宿主弹出的菜单：记下每次下发的内容。`close` 收起当前这一张，给了编号就先选中那一项 */
function answerMenu({ host }: Pick<PlayerPage, 'host'>) {
  const shown: unknown[] = [];
  host.answer('menu.show', (params) => {
    shown.push(params);
    return { success: true, menuId: `menu-${shown.length}` };
  });
  return {
    shown,
    async close(itemId?: string) {
      const menuId = `menu-${shown.length}`;
      if (itemId) await host.emit('menu:select', { menuId, itemId });
      await host.emit('menu:dismiss', { menuId, reason: itemId ? 'select' : 'outside' });
    },
  };
}

test('同窗进入，指针在播放器上才出评分与窗口键，关闭回到完整界面', async ({ page }) => {
  const x = await openMini(page);
  await expect(x.root.getByText('foobar2000', { exact: true })).toHaveCount(0);
  const mark = x.root.locator('[data-mini-mark]');
  const captions = x.root.getByRole('group', { name: '窗口控制' });
  await page.mouse.move(600, 400);
  await expect(captions).toHaveCSS('opacity', '0');
  await expect(mark).toHaveCSS('opacity', '0');
  await page.mouse.move(10, 60);
  await expect(captions).toHaveCSS('opacity', '1');
  await expect(mark).toHaveCSS('opacity', '1');
  await expect(captions.getByRole('button')).toHaveCount(5);
  await expect(x.root.getByRole('button', { name: '返回完整界面' })).toHaveCount(0);
  await x.root.getByRole('button', { name: '关闭迷你播放器' }).click();
  await expect(x.root).toHaveCount(0);
  await expect.poll(() => x.bounds()).toEqual({ x: 180, y: 120, width: 1280, height: 800 });
  await expect(page.locator('[data-menu="main"]')).toBeVisible();
  const bar = await page.locator('[data-player-bar]').boundingBox();
  expect((bar?.y ?? 0) + (bar?.height ?? 0)).toBeLessThanOrEqual(800);
  expect(x.calls('window.createPopup')).toEqual([]);
  expect(x.errors).toEqual([]);
});

test('设置里关掉「显示评分」时，迷你播放器不画评分星', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('default-theme.player-display.v1', JSON.stringify({ rating: false }));
  });
  const x = await openMini(page);
  await expect(x.root.locator('[data-mini-meta]')).toBeVisible();
  await expect(x.root.locator('[data-now-playing-rating]')).toHaveCount(0);
});

test('播放、音量、进度与评分继续使用已有宿主命令 @smoke', async ({ page }) => {
  const x = await openMini(page);
  await x.root.getByRole('button', { name: '暂停', exact: true }).click();
  await expect.poll(() => x.calls('playback.playOrPause').length).toBe(1);
  await x.root.getByRole('button', { name: '下一首', exact: true }).click();
  await expect.poll(() => x.calls('playback.next').length).toBe(1);
  const seek = x.root.getByRole('slider', { name: '播放进度' });
  await seek.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => x.calls('playback.setPosition').length).toBe(1);
  await seek.hover();
  await expect(page.getByRole('tooltip')).toHaveText('2:00');
  await page.mouse.move(1, 1);
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  const volume = x.root.getByRole('button', { name: '静音', exact: true });
  await volume.hover();
  await expect(page.getByRole('tooltip')).toHaveText(/^\d+$/);
  await page.mouse.wheel(0, -100);
  await expect.poll(() => x.calls('playback.setVolume').length).toBeGreaterThan(0);
  await volume.click();
  await expect.poll(() => x.calls('playback.toggleMute').length).toBe(1);
  await x.root.getByRole('radio', { name: '4', exact: true }).click();
  await expect.poll(() => x.calls('rating.set').length).toBe(1);
  await expect(x.root.getByRole('radio', { name: '4', exact: true })).toBeChecked();
  expect(x.errors).toEqual([]);
});

test('封面在两种排法之间切换，收起后再展开回到上次用的一种', async ({ page }) => {
  const x = await openMini(page);
  const form = async (name: string, next: string) => {
    await x.root.getByRole('button', { name }).click();
    await expect(x.root).toHaveAttribute('data-mini-player', next);
    await expect(x.root).toHaveAttribute('aria-busy', 'false');
  };
  await form('展开封面', 'framed');
  await form('收起控件', 'bleed');
  await form('收起封面', 'compact');
  await form('展开封面', 'bleed');
  await form('展开控件', 'framed');
  expect(x.errors).toEqual([]);
});

test('展开看歌词，换到队列，收起后再展开仍是队列；收起时回到展开之前的形态 @smoke', async ({
  page,
}) => {
  const x = await openMini(page, {
    configure: (host) =>
      host.answer('lyrics.get', {
        success: true,
        available: true,
        source: 'embedded',
        path: '',
        lyrics: '不带时间轴的一句',
        synced: false,
      }),
  });
  const toggle = async (name: string, next: string) => {
    await x.root.getByRole('button', { name, exact: true }).click();
    await expect(x.root).toHaveAttribute('data-mini-player', next);
    await expect(x.root).toHaveAttribute('aria-busy', 'false');
  };
  await toggle('歌词与队列', 'panel');
  await expect(x.root.getByText('不带时间轴的一句')).toBeVisible();
  const menu = answerMenu(x);
  await x.root.getByText('不带时间轴的一句').click({ button: 'right' });
  await expect.poll(() => menu.shown.length).toBe(1);
  await menu.close('translation');
  await expect
    .poll(() => x.host.config.get('defaultTheme.lyrics.miniView'))
    .toMatchObject({ showTranslation: false });
  await x.root.getByRole('button', { name: '队列', exact: true }).click();
  await expect(x.root.locator('[data-mini-page="queue"]')).toBeVisible();
  await toggle('收起歌词与队列', 'compact');
  await expect(x.root.getByRole('button', { name: '队列', exact: true })).toHaveCount(0);
  await toggle('歌词与队列', 'panel');
  await expect(x.root.locator('[data-mini-page="queue"]')).toBeVisible();
  await toggle('收起歌词与队列', 'compact');
  await toggle('展开封面', 'framed');
  await toggle('歌词与队列', 'panel');
  await toggle('收起歌词与队列', 'framed');
  // 播放器挂在 Portal 里，取不到主题根的行内变量；丢了变量时窗口键没有背景模糊，压在封面上看不清
  await expect(x.root.getByRole('group', { name: '窗口控制' })).toHaveCSS(
    'backdrop-filter',
    /blur\(/,
  );
  expect(x.errors).toEqual([]);
});

test('队列里的行右键打开宿主菜单，移除的是那一行；播放历史另有一页', async ({ page }) => {
  const x = await openMini(page);
  const queue = installFakeQueue(x.host, queueTracks('Teardrop', 'Glory Box', 'Accordion'));
  await x.host.emit('playback:queueChanged', {
    origin: 'user_added',
    count: 3,
    contentVersion: '1',
  });
  const menu = answerMenu(x);
  await x.root.getByRole('button', { name: '更多', exact: true }).click();
  await expect.poll(() => menu.shown.length).toBe(1);
  await menu.close('queue');
  await expect(x.root).toHaveAttribute('data-mini-player', 'panel');
  await expect(x.root).toHaveAttribute('aria-busy', 'false');
  // 节头下沿的渐隐要跟得上快滚，前提是滚动容器走合成滚动；无头浏览器里不写也会合成，只能断言这个前提
  await expect(x.root.locator('[data-mini-page="queue"] > div')).toHaveCSS(
    'will-change',
    'scroll-position',
  );
  await x.root
    .locator('[data-queue-row]')
    .filter({ hasText: 'Glory Box' })
    .click({ button: 'right' });
  await expect.poll(() => menu.shown.length).toBe(2);
  expect(menu.shown[1]).toMatchObject({
    items: ['play', 'top', '', 'send-to', '', 'go-to-album', 'go-to-artist', '', 'remove'].map(
      (id) => (id ? { id } : { type: 'separator' }),
    ),
  });
  await menu.close('remove');
  await expect.poll(() => queue.titles()).toEqual(['Teardrop', 'Accordion']);
  await expect(x.root).toBeVisible();
  await x.root.getByRole('button', { name: '播放历史', exact: true }).click();
  await expect(x.root.locator('[data-queue-history]')).toBeVisible();
  expect(x.errors).toEqual([]);
});

test('更多键与右键打开宿主菜单，所选的命令在菜单收起后执行', async ({ page }) => {
  const x = await openMini(page);
  const menu = answerMenu(x);
  const more = x.root.getByRole('button', { name: '更多', exact: true });
  await more.click();
  await expect.poll(() => menu.shown.length).toBe(1);
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await menu.close('order:random');
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(() => x.calls('playback.setPlaybackOrder').length).toBe(1);
  await x.root.locator('[data-mini-cover]').click({ button: 'right' });
  await expect.poll(() => menu.shown.length).toBe(2);
  // 不展开队列也能把正在播放的这一首发到播放列表
  await menu.close('send-to-new');
  await expect.poll(() => x.calls('library.addToPlaylist').length).toBe(1);
  expect(x.calls('playlist.create').at(-1)).toMatchObject({ name: PLAYING_TRACK.title });
  expect(x.calls('library.addToPlaylist')[0]).toMatchObject({ paths: [PLAYING_TRACK.path] });
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  expect(x.errors).toEqual([]);
});

// 定时滚动的两段动画（位移与遮罩）；裁切层上另有一段随滚动位置的静态渐隐，不算
const timedStates = (title: Locator) =>
  title.evaluate((node) =>
    node
      .getAnimations({ subtree: true })
      .filter((animation) => animation.timeline instanceof DocumentTimeline)
      .map((animation) => animation.playState),
  );

test('长标题按传送带滚，悬停暂停，评分保持位置', async ({ page }) => {
  const x = await openMini(page, LONG);
  const title = x.root.locator('[data-primary]');
  const rating = x.root.locator('[data-now-playing-rating]');
  const before = await rating.boundingBox();
  const states = () => timedStates(title);
  await page.mouse.move(10, 60);
  // 先停 3 s 才滚，之后位移与遮罩各一段
  await expect.poll(states, { timeout: 8000 }).toEqual(['running', 'running']);
  await title.evaluate((node) => {
    for (const animation of node.getAnimations({ subtree: true })) {
      if (!(animation.timeline instanceof DocumentTimeline)) continue;
      animation.currentTime = Number(animation.effect?.getComputedTiming().duration) / 2;
    }
  });
  await expect
    .poll(() =>
      title
        .locator('> span')
        .evaluate((node) => new DOMMatrixReadOnly(getComputedStyle(node).transform).m41),
    )
    .toBeLessThan(0);
  expect(await rating.boundingBox()).toEqual(before);
  // 指针进来后窗口键盖住标题的右半，指着左边
  await title.hover({ position: { x: 20, y: 8 } });
  await expect.poll(states).toEqual(['paused', 'paused']);
  await page.mouse.move(10, 60);
  await expect.poll(states).toEqual(['running', 'running']);
  expect(x.errors).toEqual([]);
});

test('减弱动效不自动滚动，键盘能走到窗口键并显示出来', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' });
  const x = await openMini(page, LONG);
  expect(await timedStates(x.root.locator('[data-primary]'))).toEqual([]);
  const restore = x.root.getByRole('button', { name: '关闭迷你播放器' });
  await page.mouse.move(600, 400);
  // 窗口键排在最前：歌词与队列、展开封面、置顶、最小化、关闭
  for (let step = 0; step < 5; step += 1) await page.keyboard.press('Tab');
  await expect(restore).toBeFocused();
  await expect(x.root.getByRole('group', { name: '窗口控制' })).toHaveCSS('opacity', '1');
  await page.keyboard.press('Enter');
  await expect(x.root).toHaveCount(0);
  expect(x.errors).toEqual([]);
});

test('完整视图保留 DOM，迷你模式不响应页面历史和全屏快捷键', async ({ page }) => {
  const x = await openMini(page);
  await page.keyboard.press('F11');
  await page.keyboard.press('Alt+ArrowLeft');
  expect(x.calls('window.toggleFullscreen')).toEqual([]);
  await x.root.getByRole('button', { name: '关闭迷你播放器' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-menu="main"]')).toBeVisible();
  await expect(page.locator('[data-menu="main"]')).toHaveAttribute('data-retained', 'yes');
  expect(x.errors).toEqual([]);
});

test('停止时只留标题与播放控制，网络流以直播标记代替进度', async ({ page }) => {
  const stopped = await openMini(page, { state: { state: 'stopped', track: null } });
  await expect(stopped.root.getByText('未在播放', { exact: true })).toBeVisible();
  await expect(stopped.root.getByRole('slider', { name: '播放进度' })).toHaveCount(0);
  await expect(stopped.root.locator('[data-now-playing-rating]')).toHaveCount(0);
  await expect(stopped.root.getByRole('button', { name: '播放', exact: true })).toBeVisible();
  expect(stopped.errors).toEqual([]);
});

test('网络流显示网络广播与正在直播，不画进度', async ({ page }) => {
  const x = await openMini(page, {
    state: {
      track: {
        ...PLAYING_TRACK,
        title: 'SomaFM · Groove Salad',
        artist: '',
        album: '',
        duration: 0,
      },
    },
  });
  await expect(x.root.getByText('网络广播', { exact: true })).toBeVisible();
  await expect(x.root.getByText('正在直播', { exact: true })).toBeVisible();
  await expect(x.root.getByRole('slider', { name: '播放进度' })).toHaveCount(0);
  expect(x.errors).toEqual([]);
});

test('底部通栏的迷你键进入迷你模式', async ({ page }) => {
  const x = await openMini(page, {}, 'bar');
  await expect(x.root).toHaveAttribute('data-mini-player', 'compact');
  expect(x.errors).toEqual([]);
});

test('按在封面或空白处拖动窗口，按在按键上不拖', async ({ page }) => {
  const x = await openMini(page);
  await x.root.getByRole('button', { name: '下一首', exact: true }).click();
  expect(x.calls('window.startDrag')).toEqual([]);
  await x.root.locator('[data-mini-cover]').hover();
  await page.mouse.down();
  await page.mouse.up();
  await expect.poll(() => x.calls('window.startDrag').length).toBe(1);
  expect(x.errors).toEqual([]);
});

test('菜单的「转到专辑」先退出迷你模式再进专辑页', async ({ page }) => {
  const x = await openMini(page, {
    answers: libraryAnswers([albumRow(PLAYING_TRACK.album, PLAYING_TRACK.albumArtist)]),
  });
  const menu = answerMenu(x);
  await x.root.getByRole('button', { name: '更多', exact: true }).click();
  await expect.poll(() => menu.shown.length).toBe(1);
  await menu.close('go-to-album');
  await expect(x.root).toHaveCount(0);
  await expect(
    page
      .locator('[data-player-bar]')
      .getByRole('button', { name: PLAYING_TRACK.album, exact: true }),
  ).toHaveAttribute('aria-current', 'page');
  expect(x.errors).toEqual([]);
});

test('菜单的「迷你播放器设置」退出迷你模式，打开设置页的那一个分区', async ({ page }) => {
  const x = await openMini(page);
  const menu = answerMenu(x);
  await x.root.getByRole('button', { name: '更多', exact: true }).click();
  await expect.poll(() => menu.shown.length).toBe(1);
  await menu.close('settings');
  await expect(x.root).toHaveCount(0);
  const settings = page.getByRole('region', { name: '设置', exact: true });
  await expect(settings.getByRole('heading', { name: '迷你播放器' })).toBeVisible();
  await settings.getByRole('switch', { name: '跟随节拍发光' }).click();
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('default-theme.mini-player.v1')))
    .toContain('"glow":false');
  await settings.getByRole('button', { name: '迷你播放器歌词' }).click();
  await expect(settings.getByRole('heading', { name: '迷你播放器歌词' })).toBeVisible();
  expect(x.errors).toEqual([]);
});

test('库里没有这张专辑时，菜单的「转到专辑」置灰', async ({ page }) => {
  const x = await openMini(page);
  const menu = answerMenu(x);
  await x.root.getByRole('button', { name: '更多', exact: true }).click();
  await expect.poll(() => menu.shown.length).toBe(1);
  expect(menu.shown[0]).toMatchObject({
    items: expect.arrayContaining([expect.objectContaining({ id: 'go-to-album', enabled: false })]),
  });
  expect(x.errors).toEqual([]);
});

test('从沉浸视图进出迷你播放器：恢复途中视图一直不透明，不露出背后的主窗口', async ({ page }) => {
  const x = await openMini(page, {}, 'immersive');
  const view = page.locator('[data-immersive-view]');
  await expect(view).toBeHidden();
  // 恢复完之前逐帧记视图的最低不透明度
  const lowest = page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        let low = 1;
        const step = () => {
          const node = document.querySelector('[data-immersive-view]');
          if (node) low = Math.min(low, Number(getComputedStyle(node).opacity));
          if (document.querySelector('[data-mini-player]')) requestAnimationFrame(step);
          else resolve(low);
        };
        step();
      }),
  );
  await x.root.hover();
  await x.root.getByRole('button', { name: '关闭迷你播放器', exact: true }).click();
  await expect(x.root).toHaveCount(0);
  expect(await lowest).toBe(1);
  await expect(view).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(view).toHaveCount(0);
  expect(x.errors).toEqual([]);
});

for (const mode of ['split', 'coverflow'] as const) {
  test(`从托盘在 ${mode} 和迷你播放器间往返，换曲后恢复原视图和最新歌词`, async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('default-theme.immersive.scene.v1', 'presets');
      localStorage.setItem('default-theme.immersive.presetLandscape.v1', 'split');
      localStorage.setItem('default-theme.immersive.coverflow.style.v1', 'stairs');
      localStorage.setItem('default-theme.immersive.backdrop.v1', 'off');
    });
    let line = '进入迷你前';
    const x = await openMini(
      page,
      {
        width: 1600,
        configure: (host) =>
          host.answer('lyrics.get', () => ({
            success: true,
            available: true,
            source: 'embedded',
            path: '',
            lyrics: `[00:01]开头\n[00:40]${line}\n[01:10]末尾`,
            synced: true,
          })),
      },
      mode,
    );
    const view = page.locator('[data-immersive-view]');
    const lyrics = view.locator('.amll-lyric-player');
    await expect(view).toBeHidden();
    await expect(lyrics).toHaveCount(0);
    line = '迷你时换到的新曲目';
    const track = {
      ...PLAYING_TRACK,
      path: 'file://E:/Music/Next.flac',
      absolutePath: 'E:/Music/Next.flac',
      handle: 'E:/Music/Next.flac',
      title: '下一首',
    };
    x.state.track = track;
    await x.host.emit('playback:trackChanged', track);
    await x.host.emit('tray:menuItemClicked', { id: 'miniPlayer' });
    await expect(x.root).toHaveCount(0);
    await expect(view).toBeVisible();
    expect(x.bounds()).toMatchObject({ width: 1600, height: 800 });
    await expect(lyrics.first()).toContainText(line);
    await expect(view.locator('[data-stage="coverflow"]')).toHaveCount(
      mode === 'coverflow' ? 1 : 0,
    );
    await x.host.emit('tray:menuItemClicked', { id: 'miniPlayer' });
    await expect(x.root).toHaveAttribute('aria-busy', 'false');
    await expect(lyrics).toHaveCount(0);
    await x.root.hover();
    await x.root.getByRole('button', { name: '关闭迷你播放器', exact: true }).click();
    await expect(x.root).toHaveCount(0);
    expect(x.bounds()).toMatchObject({ width: 1600, height: 800 });
    await expect(lyrics.first()).toContainText(line);
    expect(x.errors).toEqual([]);
  });
}
