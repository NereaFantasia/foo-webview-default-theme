import { expect, test, type Page } from '@playwright/test';
import { VOLUME_MEMORY_MS } from '../../src/playback/volume/volumeControl.ts';
import { positionOf } from '../../src/playback/volumeScale.ts';
import { boxOf, openPlayer, PLAYING_TRACK } from '../fixtures/playerPage.ts';

// 底部通栏（播放栏的缺省形态）：标题栏里没有播放的件；通栏横在窗口最下面，上一行时间与进度线，下一行
// 封面与曲名、居中的控制组、右边的几个键；按宽度收键；停止时整条收掉。观感只能实机看

const bar = (page: Page) => page.locator('[data-player-bar]');
const barKey = (page: Page, name: string) => bar(page).locator(`[data-player-key="${name}"]`);
const keysIn = (page: Page, scope: string) =>
  page
    .locator(`${scope} [data-player-key]`)
    .evaluateAll((keys) => keys.map((key) => key.getAttribute('data-player-key')));
const slider = (page: Page) => bar(page).getByRole('slider', { name: '播放进度' });

test('缺省是底部通栏：标题栏没有播放的件，通栏贴着窗口底边铺满整宽', async ({ page }) => {
  const { errors } = await openPlayer(page);
  expect(await keysIn(page, 'header')).toEqual([]);
  await expect(page.locator('[data-now-playing]')).toHaveCount(0);
  await expect(page.locator('[data-player-capsule]')).toHaveCount(0);
  const box = await boxOf(page, '[data-player-bar]');
  expect(box).toMatchObject({ x: 0, width: 1280 });
  expect(box.y + box.height).toBe(800);
  // 侧边栏与内容区都止于通栏的上沿
  const main = await boxOf(page, 'main');
  expect(main.y + main.height).toBe(box.y);
  const aside = await boxOf(page, 'aside');
  expect(aside.y + aside.height).toBe(box.y);
  expect(await keysIn(page, '[data-player-bar]')).toEqual([
    'seek',
    'cover',
    'shuffle',
    'previous',
    'play',
    'next',
    'repeat',
    'output',
    'mute',
    'volume-slider',
    'desktopLyrics',
    'mini',
    'immersive',
  ]);
  expect(errors).toEqual([]);
});

test('播放键在窗口正中，曲名与艺人写在通栏里', async ({ page }) => {
  const { errors } = await openPlayer(page);
  const play = await boxOf(page, '[data-player-bar] [data-player-key="play"]');
  expect(Math.abs(play.x + play.width / 2 - 640)).toBeLessThanOrEqual(1);
  await expect(bar(page)).toContainText(PLAYING_TRACK.title);
  await expect(bar(page)).toContainText(PLAYING_TRACK.artist);
  expect(errors).toEqual([]);
});

test('键调到对应的命令，播放键的名字跟着宿主报的状态 @smoke', async ({ page }) => {
  const { host, state, calls, errors } = await openPlayer(page);
  await expect(barKey(page, 'play')).toHaveAccessibleName('暂停');
  await barKey(page, 'previous').click();
  await expect.poll(() => calls('playback.previous').length).toBe(1);
  await barKey(page, 'next').click();
  await expect.poll(() => calls('playback.next').length).toBe(1);
  state.state = 'paused';
  await barKey(page, 'play').click();
  await expect.poll(() => calls('playback.playOrPause').length).toBe(1);
  await expect(barKey(page, 'play')).toHaveAccessibleName('播放');
  state.state = 'playing';
  await host.emit('playback:paused', { paused: false });
  await expect(barKey(page, 'play')).toHaveAccessibleName('暂停');
  await barKey(page, 'mute').click();
  await expect.poll(() => calls('playback.toggleMute').length).toBe(1);
  await expect(barKey(page, 'output')).toBeEnabled();
  await expect(barKey(page, 'output')).toHaveAccessibleName('输出设备');
  await expect(barKey(page, 'mini')).toBeEnabled();
  await expect(barKey(page, 'mini')).toHaveAccessibleName('迷你播放器');
  expect(errors).toEqual([]);
});

test('进度线两头写播到的时间与总长；点哪跳哪，时间先写点到的位置，再跟着宿主报的进度 @smoke', async ({
  page,
}) => {
  const { host, calls, errors } = await openPlayer(page);
  const clocks = bar(page).locator('[data-seek-clock]');
  await expect(clocks).toHaveText(['0:42', '4:00']);
  const box = await slider(page).boundingBox();
  if (!box) throw new Error('进度线没画出来');
  await page.mouse.click(box.x + box.width / 4, box.y + box.height / 2);
  await expect.poll(() => calls('playback.setPosition').length).toBe(1);
  expect(Number(calls('playback.setPosition')[0]?.['position'])).toBeCloseTo(60, 0);
  await expect(clocks.first()).toHaveText('1:00');
  await host.emit('playback:timeHighRes', { hostTime: Date.now(), position: 125 });
  await expect(clocks.first()).toHaveText('2:05');
  expect(errors).toEqual([]);
});

test('键盘寻轨的预览只随按键出现：停手约 1.5 秒或按 Esc 收起，焦点留在进度线上；Tab 进来不出', async ({
  page,
}) => {
  await page.clock.install();
  const { errors } = await openPlayer(page);
  // 气泡或占用控制区的歌词预览，都写着目标处的时间
  const preview = page
    .locator('.fui-Tooltip__content, [data-seek-takeover][data-visible]')
    .filter({ hasText: /\d:\d\d/ });
  const box = await slider(page).boundingBox();
  if (!box) throw new Error('进度线没画出来');
  // 点过进度线后指针仍停在上面
  await page.mouse.click(box.x + box.width / 4, box.y + box.height / 2);
  await page.keyboard.press('ArrowRight');
  await expect(preview).toBeVisible();
  await page.clock.fastForward(1600);
  await expect(preview).toHaveCount(0);
  await expect(slider(page)).toBeFocused();

  await page.keyboard.press('ArrowRight');
  await expect(preview).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(preview).toHaveCount(0);
  await expect(slider(page)).toBeFocused();

  await page.mouse.move(box.x + box.width / 4, box.y - 300);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(slider(page)).toBeFocused();
  // 断言预览不会出现：先把可能的展开等待推过去
  await page.clock.fastForward(500);
  await expect(preview).toHaveCount(0);

  // 窄窗里预览是气泡（Fluent Tooltip），显示着的气泡先在文档上接走 Esc，照样收起、焦点不动。
  // 等待上限短于停手收起的 1.5 秒，收起只能来自 Esc
  await page.setViewportSize({ width: 600, height: 800 });
  await slider(page).focus();
  await page.keyboard.press('ArrowRight');
  await expect(preview).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(preview).toHaveCount(0, { timeout: 500 });
  await expect(slider(page)).toBeFocused();
  expect(errors).toEqual([]);
});

test('悬停进度条：时间跟着指针，歌词占用播放控制区；前奏里控制组照常可用', async ({ page }) => {
  const { errors } = await openPlayer(page, {
    configure: (host) =>
      host.answer('lyrics.get', {
        success: true,
        available: true,
        source: 'embedded',
        path: '',
        lyrics: '[00:30]第一句\n[02:00]第二句',
        synced: true,
      }),
  });
  const box = await slider(page).boundingBox();
  if (!box) throw new Error('进度线没画出来');
  const at = (seconds: number) =>
    page.mouse.move(box.x + (box.width * seconds) / 240, box.y + box.height / 2, { steps: 3 });
  const tip = page.getByRole('tooltip');
  const takeover = bar(page).locator('[data-seek-takeover][data-visible]');

  await at(60.5);
  await expect(tip).toHaveText('1:00');
  await expect(takeover).toContainText('第一句');
  await expect(bar(page).locator('[data-seek-preview]')).toHaveAttribute('data-visible', 'true');
  await at(180.5);
  await expect(tip).toHaveText('3:00');
  await expect(takeover).toContainText('第二句');

  await at(12.5);
  await expect(tip).toHaveText('0:12');
  await expect(takeover).toHaveCount(0);
  await page.mouse.move(box.x + box.width / 2, 200);
  await expect(tip).toHaveCount(0);
  await expect(bar(page).locator('[data-seek-preview]')).not.toHaveAttribute(
    'data-visible',
    'true',
  );
  expect(errors).toEqual([]);
});

test('没有时长的流：不写总长、不画滑块；左边的时间进位时线不挪位', async ({ page }) => {
  const { host, state, errors } = await openPlayer(page, {
    state: { track: { ...PLAYING_TRACK, duration: 0 }, canSeek: false },
  });
  const clocks = bar(page).locator('[data-seek-clock]');
  await expect(clocks).toHaveText(['0:42', '']);
  const long = { ...PLAYING_TRACK, path: 'file://E:/Music/long.flac', duration: 720 };
  state.track = long;
  state.canSeek = true;
  state.position = 599;
  await host.emit('playback:trackChanged', long);
  await expect(clocks).toHaveText(['9:59', '12:00']);
  const before = await slider(page).boundingBox();
  await host.emit('playback:timeHighRes', { hostTime: Date.now(), position: 600 });
  await expect(clocks.first()).toHaveText('10:00');
  expect(await slider(page).boundingBox()).toEqual(before);
  expect(errors).toEqual([]);
});

test('通栏里的乱序键与循环键单击按名字发命令', async ({ page }) => {
  const { calls, errors } = await openPlayer(page);
  await barKey(page, 'shuffle').click();
  await expect.poll(() => calls('playback.setPlaybackOrder')).toEqual([{ name: 'shuffle-tracks' }]);
  await barKey(page, 'repeat').click();
  await expect
    .poll(() => calls('playback.setPlaybackOrder'))
    .toEqual([{ name: 'shuffle-tracks' }, { name: 'repeat-playlist' }]);
  expect(errors).toEqual([]);
});

for (const [width, keys] of [
  [900, ['seek', 'cover', 'shuffle', 'previous', 'play', 'next', 'repeat', 'volume']],
  [390, ['seek', 'cover', 'shuffle', 'previous', 'play', 'next', 'repeat', 'volume']],
] as const) {
  test(`${width} 宽：通栏照样在底部，按宽度收键，卡片不给胶囊让位`, async ({ page }) => {
    const { errors } = await openPlayer(page, { width });
    expect(await boxOf(page, '[data-player-bar]')).toMatchObject({
      y: 800 - 88,
      width,
      height: 88,
    });
    expect(await keysIn(page, '[data-player-bar]')).toEqual(keys);
    await expect(page.locator('[data-capsule]')).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

test('窄窗的音量键朝上长成音量浮层，指针留在原处也能用滚轮调音量', async ({ page }) => {
  const { calls, errors } = await openPlayer(page, { width: 900 });
  const volumeKey = barKey(page, 'volume');
  await volumeKey.click();
  const popover = page.locator('[data-volume-popover]');
  await expect(popover).toBeVisible();
  await popover.evaluate((element) =>
    Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)),
  );
  const keyBox = await boxOf(page, '[data-player-bar] [data-player-key="volume"]');
  const popBox = await boxOf(page, '[data-volume-popover]');
  expect(Math.abs(popBox.y + popBox.height - keyBox.y - keyBox.height)).toBeLessThanOrEqual(1);
  await page.mouse.wheel(0, 100);
  await expect.poll(() => calls('playback.setVolume').length).toBe(1);
  await popover.getByRole('button', { name: '静音' }).click();
  await expect.poll(() => calls('playback.toggleMute').length).toBe(1);
  await page.keyboard.press('Escape');
  await expect(popover).toHaveCount(0);
  await expect(volumeKey).toBeFocused();
  expect(errors).toEqual([]);
});

test('音量的提示写数值：宽窗悬停音量条出当前值，滚轮时跟着调到的值；窄窗的音量键同样', async ({
  page,
}) => {
  const { calls, errors } = await openPlayer(page);
  const tooltip = page.getByRole('tooltip');
  const now = Math.round(positionOf(-20, 'perceptual'));
  await barKey(page, 'volume-slider').hover();
  await expect(tooltip).toHaveText(String(now));
  await page.mouse.wheel(0, -100);
  await expect.poll(() => calls('playback.setVolume').length).toBe(1);
  await expect(tooltip).toHaveText(String(now + 1));

  // 宿主的音量没动，隔过「连着滚」的记忆再到窄窗的音量键上：先写宿主报的值，往下滚一格写调到的值
  await page.waitForTimeout(VOLUME_MEMORY_MS + 100);
  await page.setViewportSize({ width: 900, height: 800 });
  await barKey(page, 'volume').hover();
  await expect(tooltip).toHaveText(String(now));
  await page.mouse.wheel(0, 100);
  await expect.poll(() => calls('playback.setVolume').length).toBe(2);
  await expect(tooltip).toHaveText(String(now - 1));
  expect(errors).toEqual([]);
});

test('曲名与艺人放得下时不渐隐，只有真截断了才在右缘渐隐', async ({ page }) => {
  const { host, state, errors } = await openPlayer(page);
  const maskOf = (text: string) =>
    bar(page)
      .locator('span')
      .filter({ hasText: text })
      .evaluateAll((spans) => {
        // 渐隐在裁切层上，它外面还有排布整行的层
        const clip = spans.find((span) => getComputedStyle(span).overflow === 'hidden');
        return clip ? getComputedStyle(clip).maskImage : 'missing';
      });
  // 通栏左边一列有 500 多宽，这两行都放得下：字盒与字一样宽，末尾不该被淡掉
  expect(await maskOf(PLAYING_TRACK.title)).toBe('none');
  expect(await maskOf(PLAYING_TRACK.artist)).toBe('none');

  const long = { ...PLAYING_TRACK, title: 'RAVE LAUNCHER MK.II '.repeat(8).trim() };
  state.track = long;
  await host.emit('playback:edited', long);
  await expect(bar(page)).toContainText('RAVE LAUNCHER MK.II');
  await expect.poll(() => maskOf('RAVE LAUNCHER MK.II')).toContain('linear-gradient');
  expect(await maskOf(PLAYING_TRACK.artist)).toBe('none');
  expect(errors).toEqual([]);
});

test('停止时整条收掉，侧边栏与内容区伸到窗口底边；再起播时通栏回来', async ({ page }) => {
  const { host, state, errors } = await openPlayer(page);
  state.state = 'stopped';
  state.track = null;
  await host.emit('playback:stopped', { reason: 'user' });
  await expect(bar(page)).toHaveCount(0);
  const main = await boxOf(page, 'main');
  expect(main.y + main.height).toBe(800);
  const aside = await boxOf(page, 'aside');
  expect(aside.y + aside.height).toBe(800);

  state.state = 'playing';
  state.track = PLAYING_TRACK;
  await host.emit('playback:trackChanged', PLAYING_TRACK);
  await expect(bar(page)).toContainText(PLAYING_TRACK.title);
  const box = await boxOf(page, '[data-player-bar]');
  expect(box.y + box.height).toBe(800);
  expect(errors).toEqual([]);
});

test('没有当前曲目时启动：不出通栏，导航键照旧在', async ({ page }) => {
  const { errors } = await openPlayer(page, { state: { state: 'stopped', track: null } });
  await expect(page.locator('[data-nav="back"]')).toBeVisible();
  await expect(bar(page)).toHaveCount(0);
  expect(await keysIn(page, 'header')).toEqual([]);
  expect(errors).toEqual([]);
});

test('跨档时焦点跟到功能相同的件上：音量滑条与音量键互认，别的卸下的键落在播放键', async ({
  page,
}) => {
  const { errors } = await openPlayer(page);
  await barKey(page, 'volume-slider').focus();
  await page.setViewportSize({ width: 900, height: 800 });
  await expect(barKey(page, 'volume')).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(barKey(page, 'volume-slider')).toBeFocused();

  // 沉浸键收掉时，进沉浸视图的还有封面
  await barKey(page, 'immersive').focus();
  await page.setViewportSize({ width: 900, height: 800 });
  await expect(barKey(page, 'cover')).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 800 });

  await barKey(page, 'mini').focus();
  await page.setViewportSize({ width: 900, height: 800 });
  await expect(barKey(page, 'play')).toBeFocused();
  // 循环键各档都在，窗口收到最窄时焦点原地不动
  await barKey(page, 'repeat').focus();
  await page.setViewportSize({ width: 600, height: 800 });
  await expect(barKey(page, 'repeat')).toBeFocused();
  expect(errors).toEqual([]);
});

test('浮层开着时跨档：焦点从浮层跟到宽窗的同名件上', async ({ page }) => {
  const { errors } = await openPlayer(page, { width: 900 });
  await barKey(page, 'volume').click();
  const popover = page.locator('[data-volume-popover]');
  await expect(popover.getByRole('button', { name: '静音' })).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(popover).toHaveCount(0);
  await expect(barKey(page, 'mute')).toBeFocused();

  await page.setViewportSize({ width: 900, height: 800 });
  await barKey(page, 'shuffle').click({ button: 'right' });
  await expect(page.getByRole('menuitemradio').first()).toBeFocused();
  // 乱序键各档都在：窗口收到最窄，它的菜单照样开着，焦点还在菜单里
  await page.setViewportSize({ width: 600, height: 800 });
  await expect(page.getByRole('menuitemradio').first()).toBeFocused();
  expect(errors).toEqual([]);
});

test('焦点在通栏里时播放停止，通栏收掉、焦点落在 ⋯', async ({ page }) => {
  const { host, state, errors } = await openPlayer(page);
  for (const name of ['seek', 'cover']) {
    state.state = 'playing';
    state.track = PLAYING_TRACK;
    await host.emit('playback:trackChanged', PLAYING_TRACK);
    await barKey(page, name).focus();
    state.state = 'stopped';
    state.track = null;
    await host.emit('playback:stopped', { reason: 'user' });
    await expect(bar(page)).toHaveCount(0);
    await expect(page.locator('[data-menu="main"]')).toBeFocused();
  }
  expect(errors).toEqual([]);
});
