import { expect, test, type Page } from '@playwright/test';
import {
  DESKTOP_LYRICS_LINES_KEY,
  DESKTOP_LYRICS_VIEW_KEY,
  desktopLyricsViewJson,
  parseDesktopLyricsMessage,
  type DesktopLyricsView,
} from '../../src/lyrics/desktop/desktopLyricsLink.ts';
import { DEFAULT_LYRICS_DISPLAY } from '../../src/lyrics/lyricsDisplay.ts';
import { collectPageErrors, installPageHost } from '../fixtures/pageHost.ts';

test.use({ screenshot: 'off' });

const VIEW: DesktopLyricsView = {
  labels: {
    previous: '上一首',
    play: '播放',
    pause: '暂停',
    next: '下一首',
    earlier: '提前 0.1 秒',
    later: '延后 0.1 秒',
    resetTime: '恢复原时间',
    smaller: '缩小字号',
    larger: '放大字号',
    lock: '锁定',
    unlock: '解锁',
    more: '更多',
    close: '关闭',
  },
  locked: false,
  align: 'center',
  singleMotion: 'depth',
  multiMotion: { blur: false, scale: true, hidePassedLines: false, alignPosition: 0.5 },
  mode: 'multi',
  multilineSize: null,
  singleWidth: null,
  fontSize: 26,
  translationFontSize: 16,
  font: '',
  fontWeight: null,
  uiFont: '',
  cjkFont: '',
  sung: '#78d7ce',
  unsung: null,
  tint: null,
  plate: true,
  plateOpacity: 0.7,
  glow: null,
  showTranslation: true,
  showRomanization: false,
  offset: 0,
  title: '窗口尺寸',
  album: '示例专辑',
  hidden: false,
  menu: false,
  process: {
    optimize: DEFAULT_LYRICS_DISPLAY.optimize,
    maskMode: DEFAULT_LYRICS_DISPLAY.maskMode,
    maskChar: DEFAULT_LYRICS_DISPLAY.maskChar,
    overscan: DEFAULT_LYRICS_DISPLAY.overscan,
  },
};

/** 每句两秒，一句接一句 */
const LINES = {
  id: 'lines',
  lines: Array.from({ length: 12 }, (_, i) => ({
    words: [{ word: `歌词第${i + 1}行`, startTime: i * 2000, endTime: (i + 1) * 2000 }],
    translatedLyric: `译文第${i + 1}行`,
    romanLyric: '',
    startTime: i * 2000,
    endTime: (i + 1) * 2000,
    isBG: false,
    isDuet: false,
  })),
};

const MULTI_SIZE = { width: 560, height: 428 };

async function openPopup(
  page: Page,
  patch: Partial<DesktopLyricsView> = {},
  lines: { readonly id: string; readonly lines: typeof LINES.lines | null } = LINES,
) {
  const errors = collectPageErrors(page);
  await page.setViewportSize(MULTI_SIZE);
  await page.addInitScript(() => {
    Object.defineProperties(screen, {
      availLeft: { value: 0 },
      availTop: { value: 0 },
      availWidth: { value: 1920 },
      availHeight: { value: 1080 },
    });
  });
  const host = await installPageHost(page);
  const origin = { x: 400, y: 300 };
  host.answer('state.get', (params) => ({
    success: true,
    exists: true,
    value:
      params['key'] === DESKTOP_LYRICS_VIEW_KEY
        ? desktopLyricsViewJson({ ...VIEW, ...patch })
        : params['key'] === DESKTOP_LYRICS_LINES_KEY
          ? lines
          : null,
  }));
  // 停在第二句中间，换句不受机器快慢影响
  host.answer('playback.getState', {
    success: true,
    state: 'paused',
    canSeek: true,
    canPause: true,
  });
  host.answer('playback.getPosition', () => ({
    success: true,
    position: 3,
    duration: 120,
    path: '',
    subsong: 0,
    hostTime: Date.now(),
  }));
  host.answer('window.getBounds', () => ({ success: true, ...origin, ...page.viewportSize()! }));
  for (const method of [
    'window.setMinSize',
    'window.setResizable',
    'window.startResize',
    'window.setPosition',
    'window.setClickThrough',
    'window.setClickThroughExcludeRegions',
    'window.clearClickThroughExcludeRegions',
  ] as const)
    host.answer(method, { success: true, windowId: 'popup-1' });
  host.answer('window.sendMessage', { success: true });
  host.answer('window.setBounds', async (params) => {
    await page.setViewportSize({
      width: Number(params['width']),
      height: Number(params['height']),
    });
    return { success: true, windowId: 'popup-1' };
  });
  await page.goto('/desktop-lyrics.html?windowId=popup-1');
  await expect(windowRoot(page)).toBeVisible();
  const setView = (next: Partial<DesktopLyricsView>) =>
    host.emit('state:changed', {
      key: DESKTOP_LYRICS_VIEW_KEY,
      previousValue: null,
      sourceWindowId: 'main',
      value: desktopLyricsViewJson({ ...VIEW, ...next }),
    });
  const commands = () =>
    host.callsTo('window.sendMessage').map((p) => parseDesktopLyricsMessage(p['message']));
  return { host, errors, setView, commands };
}

const windowRoot = (page: Page) => page.locator('[data-mode]');
const line = (page: Page, text: string) =>
  page.locator('[data-scroll-stage] [data-focus-text]').filter({ hasText: text });

test('多行：点一行跳转，按住拖动是挪窗口，不跳转', async ({ page }) => {
  const { host, errors, commands } = await openPopup(page);
  const target = line(page, '歌词第3行');
  await expect(target).toBeVisible();
  await target.click();
  const seeks = () => commands().filter((command) => command?.type === 'seek');
  await expect.poll(seeks).toEqual([{ type: 'seek', id: 'lines', seconds: 4 }]);

  const rect = await target.boundingBox();
  if (!rect) throw new Error('缺少歌词行');
  const from = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 30, { steps: 6 });
  await page.mouse.up();
  await expect
    .poll(() => host.callsTo('window.setPosition').at(-1))
    .toMatchObject({ x: 460, y: 330 });
  expect(seeks()).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('工具栏在指针移上来后出现：字号、锁定与菜单发给主窗口，右键也弹菜单', async ({ page }) => {
  const { errors, commands } = await openPopup(page);
  const toolbar = page.getByRole('toolbar');
  await expect(toolbar).toBeHidden();
  await page.mouse.move(280, 200);
  await expect(toolbar).toBeVisible();
  await page.getByRole('button', { name: '放大字号' }).click();
  await page.getByRole('button', { name: '更多' }).click();
  await expect.poll(() => commands().filter((one) => one?.type === 'menu')).toHaveLength(1);
  expect(commands()).toContainEqual({ type: 'font', delta: 2 });
  await page.mouse.click(280, 200, { button: 'right' });
  await expect
    .poll(() => commands().at(-1))
    .toEqual({ type: 'menu', at: { x: 400 + 282, y: 300 + 202 } });
  await page.getByRole('button', { name: '锁定' }).click();
  await expect.poll(() => commands().at(-1)).toEqual({ type: 'lock', locked: true });
  expect(errors).toEqual([]);
});

test('工具栏校正歌词时间：加减 0.1 秒，点当前值恢复；没有逐句歌词时不可用', async ({ page }) => {
  const { host, errors, commands, setView } = await openPopup(page, { offset: 0.3 });
  await page.mouse.move(280, 200);
  const current = page.getByRole('button', { name: '+0.3 s' });
  await expect(current).toBeVisible();
  await page.getByRole('button', { name: '延后 0.1 秒' }).click();
  await expect.poll(() => commands().at(-1)).toEqual({ type: 'offset', delta: 0.1 });
  await page.getByRole('button', { name: '提前 0.1 秒' }).click();
  await expect.poll(() => commands().at(-1)).toEqual({ type: 'offset', delta: -0.1 });
  await current.click();
  await expect.poll(() => commands().at(-1)).toEqual({ type: 'offset', delta: null });
  await setView({ offset: -0.2 });
  await expect(page.getByRole('button', { name: '−0.2 s' })).toBeEnabled();
  await host.emit('state:changed', {
    key: DESKTOP_LYRICS_LINES_KEY,
    previousValue: null,
    sourceWindowId: 'main',
    value: { id: 'none', lines: null },
  });
  await expect(page.getByRole('button', { name: '延后 0.1 秒' })).toBeDisabled();
  expect(errors).toEqual([]);
});

test('锁定后整窗穿透，停留一会儿只露出解锁键', async ({ page }) => {
  const { host, errors, commands } = await openPopup(page, { locked: true });
  await expect
    .poll(() => host.callsTo('window.setClickThrough').at(-1))
    .toMatchObject({ enabled: true });
  const unlock = page.getByRole('button', { name: '解锁' });
  await expect(unlock).toBeHidden();
  await expect(page.getByRole('toolbar')).toHaveCount(0);
  await host.emit('window:hoverStateChanged', { windowId: 'popup-1', hovering: true });
  await expect(unlock).toBeVisible();
  await expect.poll(() => host.callsTo('window.setClickThroughExcludeRegions')).toHaveLength(1);
  await unlock.click();
  await expect.poll(() => commands().at(-1)).toEqual({ type: 'lock', locked: false });
  expect(errors).toEqual([]);
});

test('换成单句：只显示当前一句，窗口改成单句的尺寸，只能拖左右两边；换回来恢复多行', async ({
  page,
}) => {
  const { host, errors, setView } = await openPopup(page);
  await expect(line(page, '歌词第2行')).toBeVisible();
  const single = { mode: 'single', plate: false, fontSize: 36, multilineSize: MULTI_SIZE } as const;
  await setView(single);
  const stage = page.locator('[data-focus-stage]');
  await expect(stage).toContainText('歌词第2行');
  await expect(stage).not.toContainText('歌词第3行');
  await expect.poll(() => page.viewportSize()?.width).toBe(920);
  await page.mouse.move(460, 130);
  await expect(page.getByRole('toolbar')).toBeVisible();
  await expect(page.locator('[data-edge]')).toHaveCount(2);
  const edge = await page.locator('[data-edge="right"]').boundingBox();
  if (!edge) throw new Error('缺少右边的手柄');
  await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
  await page.mouse.down();
  await expect
    .poll(() => host.callsTo('window.startResize'))
    .toEqual([expect.objectContaining({ edge: 'right' })]);
  await page.mouse.up();

  await setView({ multilineSize: MULTI_SIZE });
  await expect.poll(() => page.viewportSize()).toEqual(MULTI_SIZE);
  await expect(line(page, '歌词第3行')).toBeVisible();
  expect(errors).toEqual([]);
});

test('没有带时间轴的歌词时显示一行「标题 - 专辑」', async ({ page }) => {
  const { errors } = await openPopup(page, { mode: 'single' }, { id: 'none', lines: null });
  const stage = page.locator('[data-focus-stage]');
  await expect(stage).toContainText('窗口尺寸 - 示例专辑');
  await expect(stage.locator('[data-sub]')).toHaveCount(0);
  expect(errors).toEqual([]);
});
