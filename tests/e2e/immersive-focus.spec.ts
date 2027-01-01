import { expect, test, type Page } from '@playwright/test';
import { enterImmersive } from '../fixtures/immersivePage.ts';
import { openPlayer, type PlayerPage } from '../fixtures/playerPage.ts';
import { makeTrack } from '../fixtures/tracks.ts';

// 沉浸视图的「聚焦歌词」：顶栏的键进出、随播放位置换句、静止后播放栏隐藏、歌词面板、自己的设置

const ENTRY = "import '/tests/fixtures/immersiveHarnessEntry.ts';";
const LYRICS = [
  '[00:01.00]<00:01.00>Every <00:01.50>word <00:02.00>lights<00:03.00>',
  '[00:10.00]<00:10.00>Second <00:11.00>line<00:12.00>',
  '[00:40.00]<00:40.00>Last <00:41.00>line<00:42.00>',
  '[00:50.00]<00:50.00>By <00:51.00>the long shoreline<00:54.00>',
].join('\n');

const layout = (page: Page, id: string) =>
  page.locator(`[data-scene="presets"] [data-preset="${id}"]`);

async function openFocus(page: Page): Promise<PlayerPage> {
  await page.addInitScript(() => {
    localStorage.setItem('default-theme.immersive.scene.v1', 'presets');
    localStorage.setItem('default-theme.immersive.backdrop.v1', 'off');
    localStorage.setItem('default-theme.immersive.presetLandscape.v1', 'bleed');
  });
  await page.route('**/src/main.tsx', (route) =>
    route.fulfill({ status: 200, contentType: 'text/javascript', body: ENTRY }),
  );
  const player = await openPlayer(page, { state: { state: 'paused', position: 2 } });
  player.host.answer('lyrics.get', {
    success: true,
    available: true,
    source: 'embedded',
    path: '',
    lyrics: LYRICS,
    synced: true,
  });
  // 启动时那次读取歌词返回缺省的失败应答，换曲后才会重新读取
  const next = makeTrack({ path: 'file://E:/Music/Other/02 Other.flac', title: 'Other' });
  player.state.track = next;
  await player.host.emit('playback:trackChanged', next);
  await enterImmersive(page);
  await expect(layout(page, 'bleed')).toBeVisible();
  await page.locator('[data-focus-key]').click();
  await expect(layout(page, 'focus')).toBeVisible();
  return player;
}

const seek = async (player: PlayerPage, position: number): Promise<void> => {
  player.state.position = position;
  await player.host.emit('playback:seeked', { position, hostTime: Date.now() });
};
/** 画面上的各句，不含模糊副本与扫亮的那一份 */
const lines = (page: Page) =>
  page.locator('[data-focus-stage] [data-focus-text]:not([data-copy] *)');

test('随播放位置换句，旧句退场后画面上只剩一句；间奏是三个圆点', async ({ page }) => {
  const player = await openFocus(page);
  await seek(player, 2);
  await expect(lines(page)).toHaveText(['Every word lights']);
  await seek(player, 10.5);
  await expect(lines(page)).toHaveText(['Second line']);
  // 间奏没有文字
  await seek(player, 25);
  await expect(lines(page)).toHaveCount(0);
  await expect(page.locator('[data-focus-stage]')).toHaveAttribute('data-focus-box', /\d+ \d+/);
  await seek(player, 41);
  await expect(lines(page)).toHaveText(['Last line']);
  expect(player.errors).toEqual([]);
});

test('一个逐字片段里有几个单词时，拆成字母后单词之间仍隔开', async ({ page }) => {
  const player = await openFocus(page);
  await seek(player, 52);
  await expect(lines(page)).toHaveText(['By the long shoreline']);
  // 量宽度：空格收起时文字内容不变，只有宽度看得出
  const spaces = await lines(page)
    .locator('[data-letter]')
    .evaluateAll((letters) =>
      letters
        .filter((letter) => letter.textContent === ' ')
        .map((letter) => letter.getBoundingClientRect().width),
    );
  expect(spaces.length).toBeGreaterThan(0);
  expect(Math.min(...spaces)).toBeGreaterThan(1);
});

test('底部的播放栏静止后隐藏，指针一动就回来，能点播放；歌词面板开着时不藏', async ({ page }) => {
  const player = await openFocus(page);
  const bar = page.locator('[data-preset="focus"]').getByRole('region', { name: '播放栏' });
  await page.mouse.move(400, 300);
  await expect(bar).toHaveCSS('opacity', '1');
  await expect(bar).toHaveCSS('opacity', '0', { timeout: 8000 });
  await page.mouse.move(420, 320);
  await expect(bar).toHaveCSS('opacity', '1');
  await bar.locator('[data-player-key="play"]').click();
  await expect.poll(() => player.calls('playback.playOrPause').length).toBe(1);
  // 歌词面板开着时栏留着，面板不会悬空。这时面板以外的内容对读屏隐藏，不能按角色找
  const barBox = page.locator('[data-preset="focus"] section[data-tier]');
  await bar.locator('[data-player-key="lyricsTools"]').click();
  await expect(page.locator('[data-immersive-view]')).toHaveAttribute('data-idle', 'true', {
    timeout: 8000,
  });
  await expect(barBox).toHaveCSS('opacity', '1');
});

test('再按一次键回到原来的布局；与 Coverflow 可以直接互换', async ({ page }) => {
  const player = await openFocus(page);
  const key = page.locator('[data-focus-key]');
  await expect(key).toHaveAttribute('aria-pressed', 'true');
  await key.click();
  await expect(layout(page, 'bleed')).toBeVisible();
  await expect(layout(page, 'focus')).toHaveCount(0);
  await page.locator('[data-coverflow-key]').click();
  await expect(page.locator('[data-stage="coverflow"]')).toBeVisible();
  await key.click();
  await expect(layout(page, 'focus')).toBeVisible();
  await expect(page.locator('[data-stage="coverflow"]')).toHaveCount(0);
  expect(player.errors).toEqual([]);
});

test('切进聚焦歌词时，要消失的键连同毛玻璃底一起淡出，留下的键不淡', async ({ page }) => {
  await openFocus(page);
  const key = page.locator('[data-focus-key]');
  await key.click();
  await expect(layout(page, 'bleed')).toBeVisible();
  await expect(page.locator('html')).not.toHaveAttribute('data-scene-transition');
  // 过渡就绪时记下控件层里消失的键数，以及整组淡出的快照组数
  await page.evaluate(() => {
    const start = document.startViewTransition.bind(document);
    Reflect.set(document, 'startViewTransition', (update: () => void) => {
      const before = [
        ...document.querySelectorAll('[data-immersive-controls] [data-key-tray]'),
      ].filter((tray) => tray.checkVisibility());
      const transition = start(update);
      void transition.ready.then(() => {
        const gone = before.filter((tray) => !tray.checkVisibility()).length;
        const faded = document.getAnimations().filter(({ effect }) => {
          if (!(effect instanceof KeyframeEffect)) return false;
          const last = effect.getKeyframes().at(-1);
          return (
            effect.pseudoElement?.startsWith('::view-transition-group(') &&
            last?.['opacity'] === '0'
          );
        }).length;
        document.body.dataset['goneKeys'] = `${gone}`;
        document.body.dataset['fadedKeys'] = `${faded}`;
      });
      return transition;
    });
  });
  await key.click();
  const body = page.locator('body');
  await expect(body).toHaveAttribute('data-gone-keys', /^[1-9]/);
  await expect(body).toHaveAttribute(
    'data-faded-keys',
    (await body.getAttribute('data-gone-keys')) ?? '',
  );
});

test('设置里换成「舞台」、译文放到窗口底部并存下来，歌词照常显示；这时没有布局单选', async ({
  page,
}) => {
  const player = await openFocus(page);
  await seek(player, 2);
  await page.locator('[data-settings-key]').click();
  const panel = page.locator('[data-edit-panel]');
  await expect(panel.getByRole('button', { name: '满幅封面' })).toHaveCount(0);
  await expect(panel.getByRole('slider', { name: '字号' })).toBeVisible();
  await panel
    .getByRole('group', { name: '换句动效' })
    .getByRole('button', { name: '舞台' })
    .click();
  await panel.getByRole('combobox', { name: '译文位置' }).click();
  await page.getByRole('option', { name: '窗口底部' }).click();
  await expect(lines(page)).toHaveText(['Every word lights']);
  const stored = await page.evaluate(() =>
    localStorage.getItem('default-theme.immersive.presetOptions.v1'),
  );
  expect(JSON.parse(stored ?? '{}')).toEqual({ focus: { motion: 'stage', translation: 'bottom' } });
  expect(player.errors).toEqual([]);
});

test('播放栏里的歌词工具键打开歌词面板：校正时间、调字号，重新读取后换成新的歌词', async ({
  page,
}) => {
  const player = await openFocus(page);
  await seek(player, 2);
  const menu = page.getByRole('dialog', { name: '歌词工具' });
  const toolsKey = page.locator('[data-player-key="lyricsTools"]');
  await toolsKey.click();
  const timing = menu.getByRole('group', { name: '时间校正' });
  await timing.getByRole('button', { name: '延后 0.1 秒' }).click();
  await timing.getByRole('button', { name: '+0.1 s', exact: true }).click();
  await expect(timing.getByRole('button', { name: '0 s', exact: true })).toBeVisible();
  // 字号是聚焦歌词自己的一项；对齐对它不起作用，不出现
  await menu.getByRole('slider', { name: '字号' }).press('End');
  await expect(menu.getByText('文字对齐')).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(() => localStorage.getItem('default-theme.immersive.presetOptions.v1')),
    )
    .toBe('{"focus":{"size":140}}');

  player.host.answer('lyrics.get', {
    success: true,
    available: true,
    source: 'embedded',
    path: '',
    lyrics: LYRICS.replace('Every', 'Other'),
    synced: true,
  });
  await menu.getByRole('button', { name: '重新读取歌词' }).click();
  await expect(menu).toHaveCount(0);
  await expect(lines(page)).toHaveText(['Other word lights']);
  expect(player.errors).toEqual([]);
});

test('歌词面板：按 Esc 先收搜索，再按 Esc 收面板，都不离开聚焦歌词', async ({ page }) => {
  await openFocus(page);
  const menu = page.getByRole('dialog', { name: '歌词工具' });
  const toolsKey = page.locator('[data-player-key="lyricsTools"]');
  const search = menu.getByRole('button', { name: '搜索歌词', exact: true });
  await toolsKey.click();
  await search.click();
  await expect(menu.getByRole('searchbox')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(search).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(toolsKey).toBeFocused();
  await expect(layout(page, 'focus')).toBeVisible();
});
