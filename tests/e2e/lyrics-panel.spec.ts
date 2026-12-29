import { expect, test, type Page } from '@playwright/test';
import { openBrowserPreview } from '../fixtures/browserPreview.ts';
import { openPlayer, type PlayerPage } from '../fixtures/playerPage.ts';
import { makeTrack } from '../fixtures/tracks.ts';
import { hostFailure } from '../fixtures/hostAnswers.ts';
import { chooseOption, expectOption } from '../fixtures/settingsPage.ts';
import { openRightCardPage } from '../fixtures/rightCardPage.ts';

test.use({ screenshot: 'off' });

const LOCAL = '[00:01]前奏\n[00:40]第一句\n[00:40]第一句译文\n[00:45]第二句\n[00:50]尾句';
const panel = (page: Page) => page.locator('[data-lyrics-panel]');
const key = (page: Page) => page.locator('[data-right-card-key="lyrics"]');
const lyricsPlayer = (page: Page) => panel(page).locator('.amll-lyric-player');
/** 设置页「歌词」分区的内容：分区页或此刻的子页 */
const lyricsSettings = (page: Page) => page.locator('[data-lyrics-settings]');

async function openLyrics(page: Page, text: string | null = LOCAL, width = 1280) {
  const env = await openPlayer(page, {
    width,
    configure: (host) =>
      host.answer(
        'lyrics.get',
        text === null
          ? { success: true, available: false, path: '' }
          : {
              success: true,
              available: true,
              source: 'embedded',
              path: '',
              lyrics: text,
              synced: text.startsWith('['),
            },
      ),
  });
  await key(page).click();
  await expect(panel(page).locator('[data-lyrics-status]')).toHaveAttribute(
    'data-lyrics-status',
    text ? 'ready' : 'missing',
  );
  return env;
}

/** 换到另一首，歌词随之重新读取 */
async function changeTrack(env: PlayerPage, title: string) {
  env.state.track = makeTrack({ path: `file://E:/${title}.flac`, title });
  await env.host.emit('playback:trackChanged', env.state.track);
}

/** 点子页标题里的「歌词」回到分区页；给了 `subpage` 再点它的导航卡进那个子页 */
async function lyricsSectionPage(page: Page, subpage?: string) {
  const title = page.locator('#settings-lyrics-title');
  await title.getByRole('button', { name: '歌词', exact: true }).click();
  await expect(title).toHaveText('歌词');
  if (subpage === undefined) return;
  await lyricsSettings(page).getByRole('button', { name: subpage, exact: true }).click();
  await expect(title).toContainText(subpage);
}

async function openLyricsSettings(page: Page) {
  await panel(page).hover();
  await panel(page).getByRole('button', { name: '更多' }).click();
  await page.getByRole('menuitem', { name: '歌词设置', exact: true }).click();
}

function onlineReplies(env: PlayerPage) {
  env.host.answer('http.get', (params) => {
    const url = new URL(String(params['url']));
    const track = env.state.track;
    const data =
      url.hostname === 'lrclib.net' && track
        ? [
            {
              id: 1,
              trackName: track.title,
              artistName: track.artist,
              albumName: track.album,
              duration: track.duration,
              syncedLyrics: '[00:40]在线第一句\n[00:45]在线第二句',
            },
          ]
        : url.hostname === 'music.163.com'
          ? { code: 200, result: { songs: [] } }
          : { status: 200, candidates: [] };
    return {
      success: true,
      status: 200,
      headers: {},
      body: url.hostname === 'raw.githubusercontent.com' ? '' : JSON.stringify(data),
      responseType: 'text',
    };
  });
}

for (const scheme of ['light', 'dark'] as const) {
  test(`${scheme}：本地同步歌词、译文与点击跳转，切回队列仍可用 @smoke`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const env = await openLyrics(page);
    await expect(lyricsPlayer(page)).toBeVisible();
    // 控件静止 1.5 秒就收起，收起后没有可访问名：播放器出现得慢时要先唤出来
    await panel(page).hover();
    await expect(panel(page).locator('[data-lyrics-source]')).toHaveAccessibleName('内嵌歌词');
    await expect(key(page)).toHaveAttribute('aria-pressed', 'true');
    if (scheme === 'light') await expect(lyricsPlayer(page)).toHaveCSS('mix-blend-mode', 'normal');
    await lyricsPlayer(page).getByText('第一句', { exact: true }).click();
    await expect
      .poll(() => env.host.callsTo('playback.setPosition').at(-1))
      .toEqual({ position: 40 });
    await expect(lyricsPlayer(page).getByText('第一句译文', { exact: true })).toBeVisible();
    await openRightCardPage(page, 'queue');
    await expect(panel(page)).toHaveCount(0);
    await openRightCardPage(page, 'lyrics');
    await expect(lyricsPlayer(page)).toBeVisible();
    expect(env.host.callsTo('http.get')).toHaveLength(0);
    expect(env.errors).toEqual([]);
  });
}

test('本地无词时默认不联网，启用后取词并保存，关闭后撤掉在线内容', async ({ page }) => {
  const env = await openLyrics(page, null);
  onlineReplies(env);
  await expect(panel(page).getByRole('switch', { name: '在线歌词' })).not.toBeChecked();
  expect(env.host.callsTo('http.get')).toHaveLength(0);
  // 启用之前，页面上写明会发送什么
  await expect(panel(page).getByText('不发送文件路径')).toBeVisible();
  await panel(page).getByRole('button', { name: '搜索在线歌词' }).click();
  await expect(panel(page).getByRole('switch', { name: '在线歌词' })).toBeFocused();
  await expect(panel(page).locator('[data-lyrics-source]')).toHaveAccessibleName('LRCLIB');
  await expect(lyricsPlayer(page).getByText('在线第一句', { exact: true })).toBeVisible();
  await expect
    .poll(() => env.host.config.get('defaultTheme.online.lyrics'))
    .toMatchObject({
      version: 1,
      enabled: true,
      sources: ['netease', 'kugou', 'ttmlDb', 'lrclib', 'lrcmux'],
    });
  expect(JSON.stringify(env.host.callsTo('http.get'))).not.toContain('E:/Music');
  await panel(page).getByRole('switch', { name: '在线歌词' }).uncheck();
  await expect(panel(page)).toContainText('没有找到本地歌词');
  await expect(lyricsPlayer(page)).toHaveCount(0);
  expect(env.errors).toEqual([]);
});

test('读取失败可重试，纯文本可滚动，换曲后旧应答不串词', async ({ page }) => {
  const env = await openLyrics(page);
  env.host.answer('lyrics.get', hostFailure('OPERATION_FAILED'));
  await changeTrack(env, '读不出的曲目');
  await expect(panel(page)).toContainText('本地歌词读取失败');
  env.host.answer('lyrics.get', {
    success: true,
    available: true,
    path: '',
    source: 'file',
    lyrics: Array.from({ length: 40 }, (_, i) => `纯文本第${i}行`).join('\n'),
    synced: false,
  });
  await panel(page).getByRole('button', { name: '重试', exact: true }).click();
  await expect(panel(page).locator('[data-lyrics-source]')).toHaveAccessibleName('歌词文件');
  await expect(page.locator('[data-right-card]')).toBeFocused();
  await expect(panel(page).getByText('纯文本第0行', { exact: true })).toBeVisible();
  const held = env.host.hold('lyrics.get');
  const before = env.host.callsTo('lyrics.get').length;
  await changeTrack(env, '前一首');
  await expect.poll(() => env.host.callsTo('lyrics.get').length).toBe(before + 1);
  await changeTrack(env, '新曲目');
  await expect.poll(() => env.host.callsTo('lyrics.get').length).toBe(before + 2);
  held.respond(1, {
    success: true,
    available: true,
    path: '',
    source: 'file',
    lyrics: '新曲目的歌词',
    synced: false,
  });
  await expect(panel(page).getByText('新曲目的歌词', { exact: true })).toBeVisible();
  held.respond(0, {
    success: true,
    available: true,
    path: '',
    source: 'file',
    lyrics: '过期歌词',
    synced: false,
  });
  await expect(panel(page)).not.toContainText('过期歌词');
  expect(env.errors).toEqual([]);
});

test('未连接宿主时保留重试入口，不显示永久加载状态', async ({ page }) => {
  await openBrowserPreview(page);
  await key(page).click();
  await expect(panel(page)).toContainText('未连接 foobar2000');
  await expect(panel(page).getByRole('switch', { name: '在线歌词' })).toBeDisabled();
  const retry = panel(page).getByRole('button', { name: '重试', exact: true });
  await expect(retry).toBeEnabled();
  await retry.click();
  await expect(page.locator('[data-right-card]')).toBeFocused();
});

test('保存失败不回滚联网开关，可重试保存', async ({ page }) => {
  const env = await openLyrics(page, null);
  onlineReplies(env);
  env.host.answer('config.set', hostFailure('OPERATION_FAILED'));
  await panel(page).getByRole('switch', { name: '在线歌词' }).check();
  await expect(panel(page)).toContainText('设置已生效，但未能保存');
  await expect(panel(page).getByRole('switch', { name: '在线歌词' })).toBeChecked();
  env.host.answer('config.set', (params) => ({ success: true, key: String(params['key']) }));
  await panel(page).getByRole('button', { name: '重试保存' }).click();
  await expect(panel(page)).toContainText('已保存');
  expect(env.errors).toEqual([]);
});

test('暂停和恢复同步到播放器，不可跳转时点行不跳，停播后清空歌词', async ({ page }) => {
  const env = await openLyrics(page);
  const player = lyricsPlayer(page);
  await expect(player).toHaveClass(/playing/);
  env.state.state = 'paused';
  await env.host.emit('playback:stateChanged', {
    hostTime: Date.now(),
    state: 'paused',
    position: 42,
    duration: 240,
    canSeek: true,
  });
  await expect(player).not.toHaveClass(/playing/);
  env.state.state = 'playing';
  env.state.canSeek = false;
  await env.host.emit('playback:stateChanged', {
    hostTime: Date.now(),
    state: 'playing',
    position: 42,
    duration: 240,
    canSeek: false,
  });
  await expect(player).toHaveClass(/playing/);
  await player.getByText('第二句', { exact: true }).click();
  expect(env.host.callsTo('playback.setPosition')).toHaveLength(0);
  env.state.state = 'stopped';
  env.state.track = null;
  await env.host.emit('playback:stopped', { reason: 'user' });
  await expect(panel(page)).toContainText('没有正在播放的曲目');
  await expect(panel(page).locator('[data-lyrics-source]')).toHaveCount(0);
  expect(env.errors).toEqual([]);
});

test('拖宽歌词面板时长句重新分行，正在播放的逐字高亮不中断', async ({ page }) => {
  const words = [...'拖动面板检查换行后的逐字高亮']
    .map((word, index) => `<00:${34 + index}.00>${word}`)
    .join('');
  const env = await openLyrics(page, `[00:34.00]${words}<00:59.00>\n[01:00]下一行`, 1440);
  const line = lyricsPlayer(page).locator('[class*="_lyricMainLine"]:not([aria-hidden])').first();
  const breaks = line.locator('br');
  const dim = line.locator('..').locator('[class*="_lyricMainLine"][aria-hidden="true"]');
  await expect(breaks.first()).toBeAttached();
  const before = await breaks.count();
  await expect(dim.locator('br')).toHaveCount(before);
  const highlight = await line.evaluateHandle((element) =>
    element
      .getAnimations({ subtree: true })
      .find(
        ({ effect }) =>
          effect instanceof KeyframeEffect &&
          effect
            .getKeyframes()
            .some((frame) => Object.keys(frame).some((key) => key.startsWith('maskPosition'))),
      ),
  );
  await expect.poll(() => highlight.evaluate((animation) => animation?.playState)).toBe('running');
  const handle = page.getByRole('separator', { name: '调整面板宽度' });
  const bounds = await handle.boundingBox();
  if (!bounds) throw new Error('歌词分栏手柄没有显示');
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 160, y);
  await expect.poll(() => breaks.count()).toBeLessThan(before);
  await expect(dim.locator('br')).toHaveCount(await breaks.count());
  await page.mouse.move(x, y);
  await expect(breaks).toHaveCount(before);
  await expect(dim.locator('br')).toHaveCount(before);
  await page.mouse.up();
  expect(await highlight.evaluate((animation) => animation?.playState)).toBe('running');
  await highlight.dispose();
  expect(env.errors).toEqual([]);
});

test('窄窗与减弱动效：面板不越界，模糊关闭，Esc 返回入口焦点', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' });
  const env = await openLyrics(page, LOCAL, 720);
  const player = lyricsPlayer(page);
  await expect(player).toBeVisible();
  await expect(player.locator('..')).toHaveAttribute('data-reduced-motion', 'true');
  await expect
    .poll(() =>
      player.locator('[class*="lyricLine"]').evaluateAll((elements) =>
        elements.every((element) => {
          const filter = getComputedStyle(element).filter;
          return filter === 'none' || filter === 'blur(0px)';
        }),
      ),
    )
    .toBe(true);
  const box = await panel(page).boundingBox();
  if (!box) throw new Error('歌词面板未显示');
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(720);
  expect(box.height).toBeGreaterThan(300);
  await panel(page).evaluate((element) => {
    const input = document.createElement('input');
    input.dataset['escapeProbe'] = '';
    element.append(input);
    input.focus();
  });
  await page.keyboard.press('Escape');
  await expect(panel(page)).toBeVisible();
  await panel(page)
    .locator('[data-escape-probe]')
    .evaluate((input) => input.remove());
  await panel(page).getByRole('switch', { name: '在线歌词' }).focus();
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  await expect(key(page)).toBeFocused();
  expect(env.errors).toEqual([]);
});

for (const scheme of ['light', 'dark'] as const) {
  test(`${scheme}：整区控件静止一点五秒隐藏，歌词边缘渐隐且排版稳定`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const env = await openLyrics(page);
    await expect(page.locator('[data-right-card] > [data-page]')).toHaveCSS('transform', 'none');
    await page.clock.install();
    const card = page.locator('[data-right-card]');
    const controls = card.locator('[data-lyrics-preview-controls]');
    const body = panel(page).locator('[data-lyrics-status]');
    await panel(page).hover();
    const before = await lyricsPlayer(page).boundingBox();
    await expect(controls).toHaveCount(2);
    for (const control of await controls.all()) await expect(control).toHaveCSS('opacity', '1');
    const inset = await body.evaluate((element) => getComputedStyle(element).clipPath);
    expect(inset).not.toBe('inset(0px)');
    await expect(body).toHaveCSS('mask-image', /linear-gradient.*rgba.*0\)/);
    await page.clock.fastForward(1000);
    await expect(card).toHaveAttribute('data-controls-visible', 'true');
    await page.clock.fastForward(700);
    for (const control of await controls.all()) {
      await expect(control).toHaveCSS('opacity', '0');
      await expect(control).toHaveAttribute('inert', '');
    }
    await expect(body).toHaveCSS('clip-path', 'inset(0px)');
    await expect(body).toHaveCSS('mask-image', /linear-gradient.*rgba.*0\)/);
    expect(await lyricsPlayer(page).boundingBox()).toEqual(before);
    const bounds = await card.boundingBox();
    if (!bounds) throw new Error('预览区域不可见');
    await page.mouse.move(bounds.x + 3, bounds.y + 3);
    await expect(card).toHaveAttribute('data-controls-visible', 'true');
    await expect(body).toHaveCSS('clip-path', inset);
    expect(await lyricsPlayer(page).boundingBox()).toEqual(before);

    // 前面几步核对可能已经用掉 1.5 秒，挪动指针重新计时；坐标不变的移动不算
    await page.mouse.move(bounds.x + 6, bounds.y + 6);
    await card.getByRole('button', { name: '更多', exact: true }).click();
    await page.clock.fastForward(3500);
    await expect(card).toHaveAttribute('data-controls-visible', 'true');
    await page.keyboard.press('Escape');
    const online = panel(page).getByRole('switch', { name: '在线歌词' });
    await online.focus();
    await page.clock.fastForward(3500);
    await expect(online).toBeFocused();
    await expect(card).toHaveAttribute('data-controls-visible', 'true');
    expect(env.errors).toEqual([]);
  });
}

test('设置键进入歌词栏目，两档动效与自定义即时生效，字号独立保存', async ({ page }) => {
  const env = await openLyrics(page);
  await openLyricsSettings(page);
  const settings = page.locator('[data-lyrics-settings]');
  await expect(page.locator('[data-page="settings"]')).toBeVisible();
  await expect(page.locator('#settings-lyrics-title')).toBeFocused();
  await expect(
    page
      .getByRole('navigation', { name: '设置分类' })
      .getByRole('button', { name: '歌词', exact: true }),
  ).toBeVisible();
  // 歌词栏的设置键落到主视图歌词子页
  await expect(page.locator('#settings-lyrics-title')).toContainText('主视图歌词');
  const preset = settings.getByRole('combobox', { name: '动效预设' });
  const choosePreset = async (name: string) => {
    await preset.click();
    await page.getByRole('option', { name, exact: true }).click();
  };
  await choosePreset('WinUI 3');
  await expect(lyricsPlayer(page).locator('..')).toHaveAttribute('data-spring', 'off');
  const transition = await lyricsPlayer(page)
    .locator('[class*="lyricLineWrapper"]')
    .first()
    .evaluate((element) => {
      const style = getComputedStyle(element);
      const properties = style.transitionProperty.split(',').map((part) => part.trim());
      return {
        properties,
        duration: style.transitionDuration.split(',')[properties.indexOf('transform')]?.trim(),
      };
    });
  expect(transition.properties).toContain('opacity');
  expect(transition.duration).toBe('0.5s');
  await expect
    .poll(() => env.host.config.get('defaultTheme.lyrics.mainMotion'))
    .toMatchObject({ preset: 'winui' });
  const font = settings.getByRole('spinbutton', { name: '字号 (px)' });
  await font.fill('28');
  await font.press('Enter');
  await expect(lyricsPlayer(page)).toHaveCSS('font-size', '28px');
  await lyricsSettings(page).getByRole('switch', { name: '远处歌词模糊' }).check();
  await expect(preset).toHaveText('自定义');
  await choosePreset('AMLL');
  await expect(lyricsPlayer(page).locator('..')).toHaveAttribute('data-spring', 'on');
  await expect(lyricsPlayer(page)).toHaveCSS('font-size', '28px');
  await choosePreset('自定义');
  await expect(lyricsSettings(page).getByRole('switch', { name: '远处歌词模糊' })).toBeChecked();
  await expect(lyricsPlayer(page).locator('..')).toHaveAttribute('data-spring', 'off');
  await font.fill('36');
  await font.press('Enter');
  await expect(lyricsPlayer(page)).toHaveCSS('font-size', '36px');
  await font.focus();
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(settings).toHaveCount(0);
  await expect(panel(page)).toBeVisible();
  expect(env.errors).toEqual([]);
});

// 位置就是这里要保护的行为：提示压到标题栏会盖住窗口三键
test('歌词页右上角的键，悬停提示出在键的下方，不压到标题栏', async ({ page }) => {
  await openLyrics(page);
  await panel(page).hover();
  const search = panel(page).getByRole('button', { name: '搜索歌词' });
  await search.hover();
  const tip = page.getByRole('tooltip');
  await expect(tip).toHaveText('搜索歌词');
  const [key, box] = [await search.boundingBox(), await tip.boundingBox()];
  if (!key || !box) throw new Error('键或提示没有布局');
  expect(box.y).toBeGreaterThanOrEqual(key.y + key.height);
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`歌词设置：分区页的整理与渲染缺省收起，子页的控件在三档宽度内排列：${colorScheme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    const env = await openLyrics(page);
    await openLyricsSettings(page);
    const settings = page.locator('[data-lyrics-settings]');
    await lyricsSectionPage(page);
    for (const name of ['歌词整理', '渲染']) {
      await expect(settings.getByRole('button', { name, exact: true })).toHaveAttribute(
        'aria-expanded',
        'false',
      );
    }
    await settings.getByRole('button', { name: '主视图歌词', exact: true }).click();
    const font = settings.getByRole('spinbutton', { name: '字号 (px)' });
    await expect(font).toBeVisible();
    const control = lyricsSettings(page).getByRole('switch', { name: '远处歌词模糊', exact: true });
    const label = lyricsSettings(page).getByText('远处歌词模糊', { exact: true });
    for (const width of [1280, 900, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBe(width);
      // 换宽度后要重排一阵，标签与开关在同一刻量，重试到落点稳定
      await expect(async () => {
        const [left, right] = [await label.boundingBox(), await control.boundingBox()];
        if (!left || !right) throw new Error('歌词开关没有布局');
        expect(right.x).toBeGreaterThan(left.x + left.width);
        for (const number of [font, settings.getByRole('spinbutton', { name: '对齐位置 (%)' })]) {
          const box = await number.boundingBox();
          if (!box) throw new Error('数字框没有布局');
          expect(box.x + box.width).toBeLessThanOrEqual(width);
        }
      }).toPass({ timeout: 5000 });
    }
    expect(env.errors).toEqual([]);
  });
}

test('全部整理与渲染参数落盘，保存失败保留当前值并可重试', async ({ page }) => {
  const env = await openLyrics(page);
  await openLyricsSettings(page);
  const settings = page.locator('[data-lyrics-settings]');
  // 整理与渲染在分区页，背景人声在主视图歌词子页
  await lyricsSectionPage(page);
  await settings.getByText('歌词整理', { exact: true }).click();
  for (const name of [
    '合并连续空格',
    '行时间对齐逐字时间',
    '同步主唱与背景人声时间',
    '清理短暂的时间重叠',
    '提前显示下一句',
  ])
    await settings.getByRole('switch', { name, exact: true }).uncheck();
  await settings.getByRole('combobox', { name: '屏蔽已标记的不雅用语' }).click();
  await page.getByRole('option', { name: '保留首尾字符', exact: true }).click();
  await settings.getByRole('textbox', { name: '替换字符' }).fill('#');
  await settings.getByText('渲染', { exact: true }).click();
  await settings.getByRole('switch', { name: '自动识别播放跳转' }).uncheck();
  const overscan = settings.getByRole('spinbutton', { name: '屏外渲染距离 (px)' });
  await overscan.fill('500');
  await overscan.press('Enter');
  await settings.getByRole('button', { name: '主视图歌词', exact: true }).click();
  await lyricsSettings(page).getByRole('switch', { name: '背景人声始终放在主唱下方' }).check();
  await expect
    .poll(() => env.host.config.get('defaultTheme.lyrics.mainView'))
    .toMatchObject({ backgroundLast: true });
  await expect
    .poll(() => env.host.config.get('defaultTheme.lyrics.processing'))
    .toMatchObject({
      autoSeek: false,
      overscan: 500,
      maskMode: 'partial-mask',
      maskChar: '#',
      optimize: {
        normalizeSpaces: false,
        resetLineTimestamps: false,
        syncMainAndBackgroundLines: false,
        cleanUnintentionalOverlaps: false,
        tryAdvanceStartTime: false,
      },
    });
  env.host.answer('config.set', hostFailure('OPERATION_FAILED'));
  await lyricsSettings(page).getByRole('switch', { name: '背景人声始终放在主唱下方' }).uncheck();
  await expect(settings).toContainText('设置已生效，但未能保存');
  env.host.answer('config.set', (params) => ({ success: true, key: String(params['key']) }));
  await settings.getByRole('button', { name: '重试保存' }).click();
  await expect(settings).toContainText('已保存');
  expect(env.errors).toEqual([]);
});

test('主视图与沉浸视图的显示设置各自保存，恢复默认只改所在视图', async ({ page }) => {
  const env = await openLyrics(page);
  await openLyricsSettings(page);
  const size = lyricsSettings(page).getByRole('spinbutton', { name: '字号 (px)' });
  await size.fill('30');
  await size.press('Enter');
  await lyricsSectionPage(page, '沉浸视图歌词');
  const zoom = lyricsSettings(page).getByRole('spinbutton', { name: '歌词缩放 (%)' });
  await zoom.fill('150');
  await zoom.press('Enter');
  await expect
    .poll(() => env.host.config.get('defaultTheme.lyrics.mainView'))
    .toMatchObject({ fontSize: 30 });
  await expect
    .poll(() => env.host.config.get('defaultTheme.lyrics.immersiveView'))
    .toMatchObject({ fontSize: 33 });
  await lyricsSettings(page).getByRole('button', { name: '恢复', exact: true }).click();
  await expect
    .poll(() => env.host.config.get('defaultTheme.lyrics.immersiveView'))
    .toMatchObject({ fontSize: 22 });
  await lyricsSectionPage(page, '主视图歌词');
  await expect(size).toHaveValue('30');
  await expect
    .poll(() => env.host.config.get('defaultTheme.lyrics.mainView'))
    .toMatchObject({ fontSize: 30 });
  expect(env.errors).toEqual([]);
});

test('搜索入口打开候选选择器，选择在线歌词覆盖当前本地词但不写文件', async ({ page }) => {
  const env = await openLyrics(page);
  onlineReplies(env);
  await panel(page).hover();
  await panel(page).getByRole('switch', { name: '在线歌词' }).check();
  await panel(page).getByRole('button', { name: '搜索歌词', exact: true }).click();
  const search = panel(page).locator('[data-lyrics-search]');
  await expect(search.getByRole('textbox')).toHaveCount(1);
  const contentBox = await page.locator('[data-right-card] > [data-page="lyrics"]').boundingBox();
  const searchBox = await search.boundingBox();
  if (!contentBox || !searchBox) throw new Error('歌词搜索区域不可见');
  expect(searchBox.y).toBe(contentBox.y);
  expect(searchBox.y + searchBox.height).toBe(contentBox.y + contentBox.height);
  await expect(page.locator('[data-right-card-key="lyrics"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(panel(page).getByRole('button', { name: '歌词设置' })).toBeHidden();
  const candidate = search.locator('[data-lyrics-candidate]');
  await expect(candidate).toHaveCount(1);
  await expect(candidate).toContainText('LRCLIB');
  const lrclib = env.host
    .callsTo('http.get')
    .find((params) => String(params['url']).includes('lrclib.net'));
  expect(new URL(String(lrclib?.['url'])).searchParams.get('q')).toBe(
    [env.state.track?.title, env.state.track?.artist].filter(Boolean).join(' '),
  );
  await candidate.hover();
  await candidate.getByRole('button', { name: '使用', exact: true }).click();
  await expect(search).toHaveCount(0);
  await expect(panel(page).locator('[data-lyrics-source]')).toHaveAccessibleName('LRCLIB');
  await expect(lyricsPlayer(page).getByText('在线第一句', { exact: true })).toBeVisible();
  expect(env.host.callsTo('lyrics.save')).toHaveLength(0);
  await expect(panel(page).getByRole('button', { name: '搜索歌词', exact: true })).toBeVisible();
  expect(env.errors).toEqual([]);
});

test('搜索结果按格式筛选：筛掉的候选不显示，条数跟着变，再选一次取消', async ({ page }) => {
  const env = await openLyrics(page);
  onlineReplies(env);
  await panel(page).hover();
  await panel(page).getByRole('switch', { name: '在线歌词' }).check();
  await panel(page).getByRole('button', { name: '搜索歌词', exact: true }).click();
  const search = panel(page).locator('[data-lyrics-search]');
  const candidates = search.locator('[data-lyrics-candidate]');
  await expect(candidates).toHaveCount(1);
  const bar = search.locator('[data-lyrics-filter]');
  await expect(bar).toContainText('1 / 1 条');
  const trigger = bar.locator('[data-lyrics-filter-menu="format"]');
  await expect(trigger).toHaveText('歌词格式');
  await trigger.click();
  const word = page.getByRole('menuitemcheckbox', { name: '逐字', exact: true });
  await expect(word).toHaveAttribute('aria-checked', 'false');
  await word.click();
  await expect(word).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await expect(trigger).toHaveText('歌词格式：1');
  // 候选的正文读到之前，内容类筛选暂时保留它。读到正文且是逐行歌词后，筛选将其排除
  await expect(candidates).toHaveCount(0);
  await expect(bar).toContainText('0 / 1 条');
  await expect(search).toContainText('没有符合筛选条件的结果');
  await trigger.click();
  await word.click();
  await expect(word).toHaveAttribute('aria-checked', 'false');
  await page.keyboard.press('Escape');
  await expect(candidates).toHaveCount(1);
  await expect(bar).toContainText('1 / 1 条');
  expect(env.errors).toEqual([]);
});

test('单框搜索处理中文组词、清空和失败，窄窗返回保留预览外壳', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
  const env = await openLyrics(page, LOCAL, 720);
  onlineReplies(env);
  await panel(page).hover();
  await panel(page).getByRole('button', { name: '搜索歌词', exact: true }).click();
  const search = panel(page).locator('[data-lyrics-search]');
  const input = search.getByRole('textbox', { name: '搜索关键词' });
  await expect(input).toBeFocused();
  expect(env.host.callsTo('http.get')).toHaveLength(0);
  await search.getByRole('switch', { name: '在线歌词' }).click();
  await expect(input).toBeFocused();
  await expect(search.locator('[data-lyrics-candidate]')).toHaveCount(1);
  await search.getByRole('button', { name: '清空搜索' }).click();
  await expect(input).toBeFocused();
  await expect(search.locator('[data-lyrics-candidate]')).toHaveCount(0);
  const before = env.host.callsTo('http.get').length;
  await input.dispatchEvent('compositionstart');
  await input.fill('周杰');
  await page.waitForTimeout(500);
  expect(env.host.callsTo('http.get')).toHaveLength(before);
  await input.fill('周杰伦 晴天');
  await input.dispatchEvent('compositionend');
  await expect(search.locator('[data-lyrics-candidate]')).toHaveCount(1);
  env.host.answer('http.get', hostFailure('OPERATION_FAILED'));
  await input.fill('新的关键词');
  await expect(search).toContainText('歌词搜索失败');
  await expect(search).not.toContainText('没有找到匹配的歌词');
  await expect(search).not.toContainText('所选歌词读取失败');
  const box = await search.boundingBox();
  expect(box && box.x >= 0 && box.x + box.width <= 720).toBe(true);
  await input.focus();
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(panel(page)).toBeVisible();
  expect(env.errors).toEqual([]);
});

test('右卡历史独立，候选预览与使用分开', async ({ page }) => {
  const env = await openLyrics(page);
  onlineReplies(env);
  for (const name of ['queue', 'info', 'bio', 'lyrics'] as const)
    await openRightCardPage(page, name);
  await panel(page).getByRole('switch', { name: '在线歌词' }).check();
  await panel(page).getByRole('button', { name: '搜索歌词', exact: true }).click();
  const search = panel(page).locator('[data-lyrics-search]');
  const candidate = search.locator('[data-lyrics-candidate]').first();
  await expect(candidate).toBeVisible();
  await expect(candidate.locator('[data-reading-fill]')).toHaveCount(1);
  await candidate.getByRole('button', { name: '歌词预览', exact: true }).click();
  await expect(panel(page).locator('[data-lyrics-candidate-preview]')).toBeVisible();
  await expect(panel(page)).toContainText('在线第一句');
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(search).toBeVisible();
  await expect(search.getByRole('textbox')).not.toHaveValue('');
  // 前进键只在焦点位于右侧卡内时生效。后退换页后焦点回到页面，因此先把焦点移回卡内
  await search.getByRole('textbox').focus();
  await page.keyboard.press('Alt+ArrowRight');
  await expect(panel(page).locator('[data-lyrics-candidate-preview]')).toBeVisible();
  await panel(page).getByRole('checkbox', { name: '设为本曲目的默认歌词' }).check();
  await panel(page).getByRole('button', { name: '使用歌词', exact: true }).click();
  await expect(panel(page).locator('[data-lyrics-source]')).toHaveAccessibleName('LRCLIB');
  // 设为默认的歌词跟着曲目：换走再换回来，不回到内嵌歌词
  const chosen = env.state.track!;
  await changeTrack(env, '另一首');
  await expect(panel(page).locator('[data-lyrics-source]')).toHaveAccessibleName('内嵌歌词');
  env.state.track = chosen;
  await env.host.emit('playback:trackChanged', chosen);
  await expect(panel(page).locator('[data-lyrics-source]')).toHaveAccessibleName('LRCLIB');
  await expect(page.locator('[data-right-card-back], [data-right-card-forward]')).toHaveCount(0);
  expect(env.host.callsTo('playback.setPosition')).toHaveLength(0);
  expect(env.errors).toEqual([]);
});

test('显示面板与设置同步，校正应用于句首跳转且返回不重播', async ({ page }) => {
  const env = await openLyrics(page);
  await panel(page).getByRole('button', { name: '歌词显示', exact: true }).click();
  const surface = page
    .locator('[data-right-card-surface]')
    .filter({ has: page.getByRole('slider', { name: '字号 (px)', exact: true }) });
  await surface.getByRole('slider').fill('30');
  await surface.getByRole('switch', { name: '显示译文', exact: true }).uncheck();
  await surface.getByRole('button', { name: '歌词设置', exact: true }).click();
  const settings = page.locator('[data-lyrics-settings]');
  await expect(settings.getByRole('spinbutton', { name: '字号 (px)', exact: true })).toHaveValue(
    '30',
  );
  // 点击「歌词设置」时显示浮层自行关闭，不留在歌词栏上
  await expect(surface).toHaveCount(0);
  await panel(page).hover();
  await panel(page).getByRole('button', { name: '更多' }).click();
  await page.getByRole('menuitem', { name: '时间校正', exact: true }).click();
  const timing = panel(page).locator('[data-lyrics-timing]');
  const offset = timing.getByRole('spinbutton', { name: '延后时间 (秒)' });
  await offset.fill('1.5');
  await offset.press('Enter');
  await timing.getByRole('button', { name: '重播当前句' }).click();
  await expect
    .poll(() => env.host.callsTo('playback.setPosition').at(-1))
    .toEqual({ position: 41.5 });
  const count = env.host.callsTo('playback.setPosition').length;
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(panel(page).getByRole('button', { name: '歌词显示', exact: true })).toBeVisible();
  expect(env.host.callsTo('playback.setPosition')).toHaveLength(count);
  expect(env.errors).toEqual([]);
});

test('候选正文请求被隐藏取消后恢复可见会续取', async ({ page }) => {
  const env = await openLyrics(page);
  env.host.answer('http.get', (params) => {
    const url = new URL(String(params['url']));
    const body =
      url.hostname === 'music.163.com'
        ? {
            code: 200,
            result: {
              songs: [
                {
                  id: 7,
                  name: '候选版本',
                  artists: [{ name: '艺人' }],
                  album: { name: '专辑' },
                  duration: 240000,
                },
              ],
            },
          }
        : [];
    return {
      success: true,
      status: 200,
      headers: {},
      body: JSON.stringify(body),
      responseType: 'text',
    };
  });
  await panel(page).getByRole('switch', { name: '在线歌词' }).check();
  await panel(page).getByRole('button', { name: '搜索歌词', exact: true }).click();
  const candidate = panel(page).locator('[data-lyrics-candidate]').filter({ hasText: '候选版本' });
  await expect(candidate).toHaveCount(1);
  const held = env.host.hold('http.get');
  await candidate.getByRole('button', { name: '歌词预览', exact: true }).click();
  await expect.poll(() => held.pending.length).toBe(1);
  const visibility = async (state: 'hidden' | 'visible') =>
    page.evaluate((value) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);
  await visibility('hidden');
  held.respond(0, {
    success: true,
    status: 200,
    headers: {},
    body: JSON.stringify({ code: 200, lrc: { lyric: '[00:01]过期正文' } }),
    responseType: 'text',
  });
  await visibility('visible');
  await expect.poll(() => held.pending.length).toBe(1);
  held.respond(0, {
    success: true,
    status: 200,
    headers: {},
    body: JSON.stringify({ code: 200, lrc: { lyric: '[00:01]恢复后的候选正文' } }),
    responseType: 'text',
  });
  await expect(panel(page)).toContainText('恢复后的候选正文');
  await expect(panel(page)).not.toContainText('过期正文');
  expect(env.errors).toEqual([]);
});

test('候选预览后后退回到搜索页，恢复查询、滚动与候选焦点', async ({ page }) => {
  const env = await openLyrics(page);
  env.host.answer('http.get', (params) => {
    const url = new URL(String(params['url']));
    const query = url.searchParams.get('q') ?? '';
    const body =
      url.hostname === 'lrclib.net'
        ? Array.from({ length: query === 'A' ? 20 : 1 }, (_, index) => ({
            id: index + 1,
            trackName: `${query}候选${index}`,
            artistName: '艺人',
            albumName: '专辑',
            duration: 240,
            syncedLyrics: '[00:01]候选正文',
          }))
        : url.hostname === 'music.163.com'
          ? { code: 200, result: { songs: [] } }
          : [];
    return {
      success: true,
      status: 200,
      headers: {},
      body: JSON.stringify(body),
      responseType: 'text',
    };
  });
  await panel(page).getByRole('switch', { name: '在线歌词' }).check();
  await panel(page).getByRole('button', { name: '搜索歌词', exact: true }).click();
  const search = panel(page).locator('[data-lyrics-search]');
  await search.getByRole('textbox').fill('A');
  await expect(search.locator('[data-lyrics-candidate]')).toHaveCount(20);
  const target = search
    .locator('[data-lyrics-candidate]')
    .nth(15)
    .getByRole('button', { name: '歌词预览', exact: true });
  await target.scrollIntoViewIfNeeded();
  const list = search.locator('[data-lyrics-candidate]').first().locator('..');
  const scroll = await list.evaluate((element) => element.scrollTop);
  expect(scroll).toBeGreaterThan(0);
  await target.click();
  await expect(panel(page).locator('[data-lyrics-candidate-preview]')).toBeVisible();
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(search.getByRole('textbox')).toHaveValue('A');
  await expect(search.locator('[data-lyrics-candidate]')).toHaveCount(20);
  await expect(target).toBeFocused();
  await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBe(scroll);
  expect(env.errors).toEqual([]);
});

test('含空格字体名与译文字号保存，纯文本歌词也用这个字体', async ({ page }) => {
  const env = await openLyrics(page);
  await openLyricsSettings(page);
  const settings = page.locator('[data-lyrics-settings]');
  const family = settings.getByRole('combobox', { name: '歌词字体', exact: true });
  await family.pressSequentially('Noto Sans');
  // 字体名输入完成并离开输入框后才提交，输入过程中不逐键写入 config
  await family.blur();
  await expect(family).toHaveValue('Noto Sans');
  await settings.getByRole('combobox', { name: '译文字号', exact: true }).click();
  await page.getByRole('option', { name: '自定义', exact: true }).click();
  const size = settings.getByRole('spinbutton', { name: '译文字号 (px)', exact: true });
  await size.fill('19');
  await size.press('Enter');
  await expect
    .poll(() => env.host.config.get('defaultTheme.lyrics.mainView'))
    .toMatchObject({ fontFamily: 'Noto Sans', translationFontSize: 19 });
  await expect(lyricsPlayer(page).getByText('第一句译文', { exact: true })).toHaveCSS(
    'font-size',
    '19px',
  );
  env.host.answer('lyrics.get', {
    success: true,
    available: true,
    path: '',
    source: 'file',
    lyrics: '没有时间轴的歌词',
    synced: false,
  });
  await changeTrack(env, '纯文本歌词');
  await expect(panel(page).locator('[data-lyrics-transcript]')).toHaveCSS(
    'font-family',
    /Noto Sans/,
  );
  expect(env.errors).toEqual([]);
});

test('文字对齐：居中与居右即时生效并单独保存', async ({ page }) => {
  const env = await openLyrics(page);
  await openLyricsSettings(page);
  // 歌词设置所在的栏较窄时，对齐是单选，较宽时是页签。用例按实际出现的控件点击与断言
  const choose = (name: string) => chooseOption(page, '文字对齐', name, lyricsSettings(page));
  const selected = (name: string) => expectOption(page, '文字对齐', name, lyricsSettings(page));
  const root = lyricsPlayer(page).locator('..');
  const mainLine = lyricsPlayer(page).locator('[class*="lyricMainLine"]').first();
  const duet = lyricsPlayer(page).locator('[class*="lyricDuetLine"]');
  const plain = lyricsPlayer(page).locator(
    '[class*="_lyricLine"]:not([class*="Wrapper"], [class*="bottomLine"], [class*="lyricDuetLine"])',
  );
  await selected('居左');
  await expect(root).toHaveAttribute('data-lyrics-align', 'left');
  await expect(duet).toHaveCount(0);
  await choose('居中');
  await expect(root).toHaveAttribute('data-lyrics-align', 'center');
  await expect(mainLine).toHaveCSS('text-align', 'center');
  await expect(duet).toHaveCount(0);
  await choose('居右');
  await expect(root).toHaveAttribute('data-lyrics-align', 'right');
  await expect(plain).toHaveCount(0);
  await expect(duet.first()).toBeAttached();
  await expect(mainLine).toHaveCSS('text-align', 'right');
  await expect
    .poll(() => env.host.config.get('defaultTheme.lyrics.mainView'))
    .toMatchObject({
      align: 'right',
    });
  expect(env.errors).toEqual([]);
});

const LONG_TEXT = Array.from({ length: 60 }, (_, index) => `第${index}行歌词`).join('\n');

test('停靠的歌词页滚动区贴着窗口右缘，工具与页脚留在原来的右缘以内', async ({ page }) => {
  const env = await openLyrics(page, LONG_TEXT);
  await panel(page).hover();
  // 几何本身就是被测行为：滚动条要贴着窗口右缘，浮在上面的控件不跟着伸出去
  const edges = await panel(page).evaluate((root) => {
    const transcript = root.querySelector('[data-lyrics-transcript]');
    if (!transcript) throw new Error('没有找到歌词文本');
    return {
      overflow: root.scrollWidth - root.clientWidth,
      scroller: transcript.getBoundingClientRect().right,
      controls: [...root.querySelectorAll('[data-lyrics-preview-controls]')].map(
        (node) => node.getBoundingClientRect().right,
      ),
      window: window.innerWidth,
    };
  });
  expect(edges.overflow).toBeLessThanOrEqual(0);
  expect(edges.scroller).toBe(edges.window);
  expect(edges.controls).toHaveLength(2);
  for (const right of edges.controls) expect(right).toBeLessThan(edges.window);
  // 右上角的托盘在窗口三键下方，两者的点击范围不重叠
  const caption = await page.getByRole('button', { name: '最小化' }).boundingBox();
  const search = await panel(page).getByRole('button', { name: '搜索歌词' }).boundingBox();
  expect(search!.y).toBeGreaterThanOrEqual(caption!.y + caption!.height);
  expect(env.errors).toEqual([]);
});

test('歌词页的滚动条闲置一点五秒隐藏，指针活动或滚动时显示，滚动不唤出控件', async ({ page }) => {
  const env = await openLyrics(page, LONG_TEXT);
  await panel(page).hover();
  const card = page.locator('[data-right-card]');
  const bounds = await card.boundingBox();
  if (!bounds) throw new Error('预览区域不可见');
  await page.mouse.move(bounds.x + 20, bounds.y + 200);
  await expect(card).toHaveAttribute('data-lyrics-scrollbars', 'true');
  await expect(card).not.toHaveAttribute('data-lyrics-scrollbars', 'true', { timeout: 4000 });
  await expect(card).not.toHaveAttribute('data-controls-visible', 'true');
  await panel(page).evaluate((root) => {
    const scroller = root.querySelector('[data-lyrics-transcript]')?.closest('[class*="root"]');
    if (!scroller) throw new Error('没有找到滚动区');
    scroller.scrollTop = 120;
  });
  await expect(card).toHaveAttribute('data-lyrics-scrollbars', 'true');
  await expect(card).not.toHaveAttribute('data-controls-visible', 'true');
  await expect(card).not.toHaveAttribute('data-lyrics-scrollbars', 'true', { timeout: 4000 });
  expect(env.errors).toEqual([]);
});
