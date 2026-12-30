import { expect, test, type Page } from '@playwright/test';
import { PLAYER_EXPAND_KEY, PLAYER_LYRICS_KEY } from '../../src/theme/playerBarStyle.ts';
import { DESKTOP_LYRICS_VIEW_KEY } from '../../src/lyrics/desktop/desktopLyricsLink.ts';
import type { PageHost } from '../fixtures/pageHost.ts';
import { answerLargeQueue } from '../fixtures/rightCardPage.ts';
import {
  choosePlayerBar,
  openPlayer,
  PLAYING_TRACK,
  switchPreference,
} from '../fixtures/playerPage.ts';

// 顶部悬浮栏：主视图从窗口顶边开始，播放栏是导航行里的一条长条，悬停或点击展开成卡片，导航行放不下时换成胶囊

const player = (page: Page) => page.locator('[data-overhead-player]');
const title = (page: Page) => player(page).locator('[data-now-playing-trigger]');

const store = (page: Page, key: string, value: string) =>
  page.addInitScript(([name, saved]) => localStorage.setItem(name, saved), [key, value] as const);

const withLyrics = (host: PageHost) =>
  host.answer('lyrics.get', {
    success: true,
    available: true,
    source: 'embedded',
    path: '',
    lyrics:
      '[00:10.00]唱过的一句\n[00:40.00]正在唱的一句\n[00:40.00]这一句的译文\n[03:00.00]还没唱的一句',
    synced: true,
  });

test('底栏、悬浮栏、顶部悬浮栏来回换：播放栏进了主视图各栏才各成一面，标题栏高度重报给宿主', async ({
  page,
}) => {
  const { host, errors } = await openPlayer(page, { width: 1440, harness: true });
  const panels = page.locator('[data-panels]');
  const heights = () => host.callsTo('window.setTitlebarHeight');
  await expect(page.locator('[data-player-bar]')).toBeVisible();
  await expect(panels).toHaveCount(0);

  await switchPreference(page, 'player-bar', 'capsule');
  await expect(page.locator('[data-player-capsule]')).toContainText(PLAYING_TRACK.title);
  await expect(panels).toHaveCount(1);
  await expect.poll(heights).toEqual([{ height: 60 }, { height: 68 }]);

  await switchPreference(page, 'player-bar', 'overhead');
  await expect(player(page)).toContainText(PLAYING_TRACK.title);
  await expect(page.locator('[data-player-bar], [data-player-capsule]')).toHaveCount(0);
  await expect(panels).toHaveCount(1);

  await switchPreference(page, 'player-bar', 'bottom');
  await expect(page.locator('[data-player-bar]')).toBeVisible();
  await expect(player(page)).toHaveCount(0);
  await expect(panels).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('指针停在曲名上展开成卡片，移开后收起', async ({ page }) => {
  await choosePlayerBar(page, 'overhead');
  const { errors } = await openPlayer(page, { width: 1440 });
  await title(page).hover();
  await expect(player(page)).toHaveAttribute('data-open');
  // 长条里也有一条，展开后排在前面
  await expect(player(page).getByRole('slider', { name: '播放进度' })).toHaveCount(2);
  await expect(player(page).getByRole('slider', { name: '播放进度' }).last()).toBeVisible();
  await page.mouse.move(700, 700);
  await expect(player(page)).not.toHaveAttribute('data-open');
  expect(errors).toEqual([]);
});

test('等待展开时按下右键：长条不展开，松开出菜单', async ({ page }) => {
  await page.clock.install();
  await choosePlayerBar(page, 'overhead');
  const { errors } = await openPlayer(page, { width: 1440 });
  await title(page).hover();
  await page.mouse.down({ button: 'right' });
  await page.clock.runFor(2000);
  await expect(player(page)).not.toHaveAttribute('data-open');
  await page.mouse.up({ button: 'right' });
  await expect(page.getByRole('menu')).toBeVisible();
  await expect(player(page)).not.toHaveAttribute('data-open');
  expect(errors).toEqual([]);
});

test('设成点击展开：点曲名展开，指针移开不收，按 Esc 收起', async ({ page }) => {
  await page.clock.install();
  await choosePlayerBar(page, 'overhead');
  await store(page, PLAYER_EXPAND_KEY, 'click');
  const { errors } = await openPlayer(page, { width: 1440 });
  await title(page).click();
  await expect(player(page)).toHaveAttribute('data-open');
  await page.mouse.move(700, 700);
  await page.clock.runFor(2000);
  await expect(player(page)).toHaveAttribute('data-open');
  await page.keyboard.press('Escape');
  await expect(player(page)).not.toHaveAttribute('data-open');
  expect(errors).toEqual([]);
});

test('窄窗的卡片里点开音量浮层：滚轮一格只调一次，指针移进浮层卡片不收，点别处收起', async ({
  page,
}) => {
  await choosePlayerBar(page, 'overhead');
  const { host, errors } = await openPlayer(page, { width: 1280 });
  await title(page).hover();
  await expect(player(page)).toHaveAttribute('data-open');
  const key = player(page).locator('[data-player-key="volume"]:not([inert] *)');
  await key.click();
  const flyout = page.locator('[data-volume-popover]');
  await expect(flyout).toBeVisible();
  const volumes = () => host.callsTo('playback.setVolume').length;
  // 静音键一行与设备一行各有自己的滚轮处理，顶部悬浮栏整条也接滚轮
  await flyout.getByRole('button', { name: '静音' }).hover();
  await page.mouse.wheel(0, 100);
  await expect.poll(volumes).toBe(1);
  await flyout.locator('[data-player-key="output"]').hover();
  await page.mouse.wheel(0, 100);
  await expect.poll(volumes).toBe(2);
  await expect(player(page)).toHaveAttribute('data-open');
  await page.mouse.click(300, 600);
  await expect(flyout).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('卡片右上角写着下一首，点一下切过去', async ({ page }) => {
  await choosePlayerBar(page, 'overhead');
  await store(page, PLAYER_EXPAND_KEY, 'click');
  const { host, errors } = await openPlayer(page, {
    width: 1440,
    configure: (target) => answerLargeQueue(target, 20),
  });
  await title(page).click();
  const next = player(page).getByRole('button', { name: '接下来' });
  await expect(next).toContainText('曲目 1');
  await next.click();
  await expect.poll(() => host.callsTo('playback.next')).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('长条的进度线：停在上面、拖到曲名上松手都不展开卡片，点击与拖动跳到对应位置，方向键挪 5 秒', async ({
  page,
}) => {
  await choosePlayerBar(page, 'overhead');
  const { host, errors } = await openPlayer(page, { width: 1440 });
  const line = player(page).getByRole('slider');
  const box = await line.boundingBox();
  if (!box) throw new Error('进度线没有画出来');
  const x = (fraction: number) => box.x + box.width * fraction;
  const y = box.y + box.height - 2;
  const duration = Number(await line.getAttribute('aria-valuemax'));
  const targets = () =>
    host
      .callsTo('playback.setPosition')
      .map(({ position }) => Math.round((Number(position) / duration) * 100));
  await page.clock.install();
  await page.mouse.move(x(0.5), y);
  await page.clock.runFor(1000);
  await expect(player(page)).not.toHaveAttribute('data-open');
  // 时间标签就在指针下方：经过它离开，标签照样收起
  const tip = page.getByRole('tooltip');
  const tag = await tip.boundingBox();
  if (!tag) throw new Error('时间标签没有画出来');
  await page.mouse.move(tag.x + tag.width / 2, tag.y + tag.height / 2, { steps: 8 });
  await page.clock.runFor(500);
  await page.mouse.move(700, 700, { steps: 8 });
  await page.clock.runFor(500);
  await expect(tip).toHaveCount(0);
  await page.mouse.click(x(0.5), y);
  await expect.poll(targets).toEqual([50]);
  await page.mouse.move(x(0.2), y);
  await page.mouse.down();
  await page.mouse.move(x(0.8), box.y - 10, { steps: 3 });
  await page.mouse.up();
  await expect.poll(targets).toEqual([50, 80]);
  await page.mouse.move(x(0.78), box.y - 12);
  await page.clock.runFor(1000);
  await expect(player(page)).not.toHaveAttribute('data-open');
  await line.press('ArrowLeft');
  await expect.poll(targets).toHaveLength(3);
  expect(errors).toEqual([]);
});

test('长条上任意处滚轮调音量，在它的菜单里滚动不调；中键点音量键静音', async ({ page }) => {
  await choosePlayerBar(page, 'overhead');
  await store(page, 'default-theme.player-expand.v1', 'click');
  const { host, errors } = await openPlayer(page, { width: 1440 });
  const volumes = () => host.callsTo('playback.setVolume').length;
  await title(page).hover();
  await page.mouse.wheel(0, -100);
  await expect.poll(volumes).toBe(1);
  await player(page).locator('[data-player-key="volume"]').click({ button: 'middle' });
  await expect.poll(() => host.callsTo('playback.toggleMute')).toHaveLength(1);
  await expect(page.locator('[data-volume-popover]')).toHaveCount(0);
  await title(page).click({ button: 'right' });
  const item = page.getByRole('menuitemcheckbox', { name: '在播放栏下显示歌词' });
  await item.hover();
  await page.mouse.wheel(0, -100);
  await item.click();
  await title(page).click();
  await expect(player(page)).toHaveAttribute('data-open');
  await page.mouse.wheel(0, -100);
  await expect.poll(volumes).toBe(2);
  expect(errors).toEqual([]);
});

test('设置里关掉跟随节拍发光，长条与卡片都不亮', async ({ page }) => {
  await choosePlayerBar(page, 'overhead');
  const { errors } = await openPlayer(page, { width: 1440 });
  const light = player(page).locator('[data-beat-light]');
  await expect(light).toHaveCount(1);
  await store(page, 'default-theme.player-display.v1', JSON.stringify({ spectrum: false }));
  await page.reload();
  await expect(title(page)).toBeVisible();
  await expect(light).toHaveCount(0);
  await title(page).hover();
  await expect(player(page)).toHaveAttribute('data-open');
  await expect(player(page).locator('canvas')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('从右键菜单打开长条下的歌词，显示正在唱的一句，右侧卡停在歌词页时收起', async ({ page }) => {
  await choosePlayerBar(page, 'overhead');
  const { errors } = await openPlayer(page, {
    width: 1440,
    configure: withLyrics,
  });
  const line = player(page).locator('[data-strip-lyrics]');
  await title(page).click({ button: 'right' });
  await page.getByRole('menuitemcheckbox', { name: '在播放栏下显示歌词' }).click();
  await expect(line).toHaveText('正在唱的一句这一句的译文');
  await page.locator('[data-right-card-key="lyrics"]').click();
  await expect(line).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('桌面歌词开着：长条下显示歌词时它隐藏，关掉长条下的歌词后再出现', async ({ page }) => {
  await choosePlayerBar(page, 'overhead');
  await store(page, PLAYER_LYRICS_KEY, 'on');
  const { host, errors } = await openPlayer(page, {
    width: 1440,
    config: { 'defaultTheme.desktopLyrics': { open: true } },
    configure: (target) => {
      withLyrics(target);
      target.answer('window.createPopup', { success: true, windowId: 'desktopLyrics' });
    },
  });
  const hidden = () =>
    host
      .callsTo('state.set')
      .filter(({ key }) => key === DESKTOP_LYRICS_VIEW_KEY)
      .map(({ value }) => (value as { hidden?: boolean }).hidden)
      .at(-1);
  await expect(player(page).locator('[data-strip-lyrics]')).toContainText('正在唱的一句');
  await expect.poll(hidden).toBe(true);
  await title(page).click({ button: 'right' });
  await page.getByRole('menuitemcheckbox', { name: '在播放栏下显示歌词' }).click();
  await expect.poll(hidden).toBe(false);
  expect(errors).toEqual([]);
});

test('导航行放不下时换成胶囊，变宽后回到导航行', async ({ page }) => {
  await choosePlayerBar(page, 'overhead');
  const { errors } = await openPlayer(page, { width: 1440 });
  await expect(player(page)).toBeVisible();
  await page.setViewportSize({ width: 1020, height: 800 });
  await expect(page.locator('[data-player-capsule]')).toContainText(PLAYING_TRACK.title);
  await expect(player(page)).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 800 });
  await expect(player(page)).toBeVisible();
  await expect(page.locator('[data-player-capsule]')).toHaveCount(0);
  expect(errors).toEqual([]);
});
