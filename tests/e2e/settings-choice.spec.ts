import { expect, test, type Page } from '@playwright/test';
import {
  backgroundCard,
  backgroundSources,
  chooseBackground,
  expectBackground,
  openBackground,
  openSettings,
} from '../fixtures/settingsPage.ts';
import { hostFailure } from '../fixtures/hostAnswers.ts';

// 设置页的缩略图单选与图标分段：选中即生效，方向键切换选项，选中状态与偏好保持一致

const PLAYER_BAR_KEY = 'default-theme.player-bar.v1';
const stored = (page: Page) => page.evaluate((key) => localStorage.getItem(key), PLAYER_BAR_KEY);

test('播放栏位置：缩略图单选选中即生效，大小与展开方式随位置出现，悬浮控件背景模糊一直在', async ({
  page,
}) => {
  const settings = await openSettings(page, {}, '外观');
  const group = settings.radios('播放栏');
  const card = settings.card('播放栏');
  await expect(group.getByRole('radio')).toHaveCount(4);
  await expect(group.getByRole('radio', { name: '底栏', exact: true })).toBeChecked();
  await expect(settings.card('悬浮控件背景模糊')).toBeVisible();

  await settings.choose('播放栏', '悬浮栏');
  await expect(group.getByRole('radio', { name: '悬浮栏', exact: true })).toBeChecked();
  await expect.poll(() => stored(page)).toBe('capsule');
  await expect(settings.card('悬浮控件背景模糊')).toBeVisible();

  await expect(card.getByText('展开方式', { exact: true })).toHaveCount(0);

  await settings.choose('播放栏', '顶部悬浮栏');
  await expect.poll(() => stored(page)).toBe('overhead');
  await expect(card.getByText('展开方式', { exact: true })).toBeVisible();
  await expect(card.getByText('大小', { exact: true })).toHaveCount(0);

  await settings.choose('播放栏', '底栏');
  await expect.poll(() => stored(page)).toBe('bottom');
  await expect(settings.card('悬浮控件背景模糊')).toBeVisible();
});

test('播放栏：大小每种形态各存一份，没有样式一行；进度条样式各形态各档都在', async ({ page }) => {
  const settings = await openSettings(page, {}, '外观');
  const saved = (form: string) =>
    page.evaluate((key) => localStorage.getItem(key), `default-theme.player-bar-${form}.v1`);
  const size = (name: string) => settings.radios('大小').getByRole('radio', { name, exact: true });
  const progress = settings.select('进度条样式');
  await expect(page.getByRole('tablist', { name: '样式', exact: true })).toHaveCount(0);
  await expect(settings.radios('大小').getByRole('radio')).toHaveCount(3);
  await expect(size('完整')).toBeChecked();
  await expect(progress).toBeVisible();

  await settings.choose('大小', '标准');
  await expect(size('标准')).toBeChecked();
  await expect.poll(() => saved('bottom')).toBe('medium');
  await expect(progress).toBeVisible();

  await settings.choose('播放栏', '标题栏');
  await settings.choose('大小', '紧凑');
  await expect.poll(() => saved('titlebar')).toBe('small');
  await expect(progress).toBeVisible();

  await settings.choose('播放栏', '底栏');
  await expect(size('标准')).toBeChecked();
});

test('播放栏位置：方向键在缩略图之间换，点缩略图与点单选一样', async ({ page }) => {
  const settings = await openSettings(page, {}, '外观');
  const group = settings.radios('播放栏');
  await group.getByRole('radio', { name: '底栏', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(group.getByRole('radio', { name: '标题栏', exact: true })).toBeChecked();
  await expect.poll(() => stored(page)).toBe('titlebar');
  // 缩略图是单选框的 label，点击它切换到第三项
  await group.locator('label[aria-hidden]').nth(2).click();
  await expect(group.getByRole('radio', { name: '悬浮栏', exact: true })).toBeChecked();
});

test('颜色模式：三张缩略图，选中即生效，跟随系统时说明行写当前一档', async ({ page }) => {
  const settings = await openSettings(page, {}, '外观');
  const group = settings.radios('颜色模式');
  await expect(group.getByRole('radio')).toHaveCount(3);
  await expect(group.getByRole('radio', { name: '跟随系统' })).toBeChecked();
  await expect(settings.card('颜色模式')).toContainText('当前：');
  await settings.choose('颜色模式', '深色');
  await expect(group.getByRole('radio', { name: '深色' })).toBeChecked();
  await expect(settings.card('颜色模式')).not.toContainText('当前：');
});

/** 缩略图方框与其中播放键的中心点 */
async function playThumbCenters(page: Page) {
  return page.locator('[data-play-thumb]').evaluateAll((buttons) =>
    buttons.map((button) => {
      const frame = button.closest('label');
      if (!frame) throw new Error('播放键不在缩略图里');
      const inner = button.getBoundingClientRect();
      const outer = frame.getBoundingClientRect();
      return {
        x: inner.left + inner.width / 2 - (outer.left + outer.width / 2),
        y: inner.top + inner.height / 2 - (outer.top + outer.height / 2),
      };
    }),
  );
}

test('主播放按钮：缩略图选中即生效，播放键在缩略图正中，窄卡也是', async ({ page }) => {
  const settings = await openSettings(page, {}, '外观');
  await settings.expand('强调色');
  const group = settings.radios('主播放按钮');
  await expect(group.getByRole('radio')).toHaveCount(6);
  await settings.choose('主播放按钮', '原色');
  await expect(group.getByRole('radio', { name: '原色' })).toBeChecked();
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('default-theme.play-button-style.v1')))
    .toBe('raw');
  for (const offset of await playThumbCenters(page)) {
    expect(Math.abs(offset.x)).toBeLessThan(0.5);
    expect(Math.abs(offset.y)).toBeLessThan(0.5);
  }
  await page.setViewportSize({ width: 390, height: 800 });
  await settings.expand('强调色');
  const offsets = await playThumbCenters(page);
  expect(offsets).toHaveLength(6);
  for (const offset of offsets) expect(Math.abs(offset.x)).toBeLessThan(0.5);
});

test('窄卡：缩略图按宽度减成两列，多出的折行', async ({ page }) => {
  const settings = await openSettings(page, {}, '外观');
  await page.setViewportSize({ width: 390, height: 800 });
  await settings.expand('强调色');
  const tops = await settings
    .radios('主播放按钮')
    .locator('label[aria-hidden]')
    .evaluateAll((labels) => labels.map((label) => Math.round(label.getBoundingClientRect().top)));
  expect(tops).toHaveLength(6);
  expect(tops[1]).toBe(tops[0]);
  expect(tops[2]).toBeGreaterThan(tops[0] ?? 0);
  expect(tops[3]).toBe(tops[2]);
});

test('基础强调色：宽卡是图标分段，窄卡换成单选，选中的一项在两种形态里一致', async ({ page }) => {
  const settings = await openSettings(page, {}, '外观');
  await settings.expand('强调色');
  const tabs = page.getByRole('tablist', { name: '基础强调色', exact: true });
  await expect(tabs.getByRole('tab')).toHaveCount(3);
  await expect(tabs.getByRole('tab', { name: '默认青绿' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await settings.choose('基础强调色', '自定义颜色');
  await expect(tabs.getByRole('tab', { name: '自定义颜色' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.setViewportSize({ width: 390, height: 800 });
  const radios = settings.radios('基础强调色');
  await expect(radios.getByRole('radio')).toHaveCount(3);
  await expect(radios.getByRole('radio', { name: '自定义颜色' })).toBeChecked();
});

const BACKGROUND_KEY = 'default-theme.window-background.v2';
const BACKDROP_KEY = 'default-theme.backdrop.v1';
const storedSource = (page: Page) =>
  page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as { source?: string }).source : null;
  }, BACKGROUND_KEY);

test('窗口背景：缺省收起，卡头有当前来源的小缩略图；展开是来源五选一', async ({ page }) => {
  await openSettings(page, {}, '外观');
  const card = backgroundCard(page);
  await expect(card.locator('[data-settings-toggle]')).toHaveAttribute('aria-expanded', 'false');
  await expect(card.locator('[data-tile]')).toHaveCount(1);
  await openBackground(page);
  await expect(backgroundSources(page).getByRole('radio')).toHaveCount(5);
  await expect(card.locator('[data-tile]')).toHaveCount(6);
});

test('窗口背景：封面、色场、图片只换来源，材质留着；主题色回系统材质时回到跟随首选项', async ({
  page,
}) => {
  const settings = await openSettings(page, {}, '外观');
  await chooseBackground(page, 'Mica');
  await expectBackground(page, 'Mica');

  await chooseBackground(page, '正在播放的封面');
  await expect.poll(() => storedSource(page)).toBe('cover');
  await expect(page.getByRole('combobox', { name: '材质', exact: true })).toHaveCount(0);
  await chooseBackground(page, '系统材质');
  await expectBackground(page, 'Mica');
  await expect.poll(() => storedSource(page)).toBe('material');

  await chooseBackground(page, '主题色背景');
  await expect(page.getByRole('combobox', { name: '材质', exact: true })).toHaveCount(0);
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), BACKDROP_KEY))
    .toBe('none');
  await chooseBackground(page, '系统材质');
  await expectBackground(page, '跟随 foobar2000 首选项');
  expect(settings.errors).toEqual([]);
});

const IMMERSIVE_KEYS = {
  scene: 'default-theme.immersive.scene.v1',
  backdrop: 'default-theme.immersive.backdrop.v1',
  startPage: 'default-theme.immersive.startPage.v1',
  waveform: 'default-theme.immersive.waveformMode.v1',
} as const;
const storedImmersive = (page: Page, key: string) =>
  page.evaluate((name) => localStorage.getItem(name), key);

test('沉浸视图：视图样式与波形显示方式是缩略图单选，选中即生效', async ({ page }) => {
  const settings = await openSettings(page, {}, '沉浸视图');
  const scenes = settings.radios('视图样式');
  await expect(scenes.getByRole('radio')).toHaveCount(2);
  await expect(scenes.getByRole('radio', { name: '图纸' })).toBeChecked();
  const waves = settings.radios('波形显示方式');
  await expect(waves.getByRole('radio')).toHaveCount(5);
  await settings.choose('波形显示方式', '三频叠加');
  await expect(waves.getByRole('radio', { name: '三频叠加' })).toBeChecked();
  await expect.poll(() => storedImmersive(page, IMMERSIVE_KEYS.waveform)).toBe('layers');

  await settings.choose('视图样式', '歌词');
  await expect.poll(() => storedImmersive(page, IMMERSIVE_KEYS.scene)).toBe('presets');
  await expect(settings.card('波形显示方式')).toHaveCount(0);
});

test('沉浸视图：歌词样式的视图背景是缩略图，进入时显示的页签是图标分段', async ({ page }) => {
  const settings = await openSettings(page, {}, '沉浸视图');
  await settings.choose('视图样式', '歌词');
  const backdrops = settings.radios('视图背景');
  await expect(backdrops.getByRole('radio', { name: '网格渐变' })).toBeChecked();
  await settings.choose('视图背景', '隔离');
  await expect(backdrops.getByRole('radio', { name: '隔离' })).toBeChecked();
  await expect.poll(() => storedImmersive(page, IMMERSIVE_KEYS.backdrop)).toBe('isolation');

  const tabs = page.getByRole('tablist', { name: '进入时显示的页签', exact: true });
  await expect(tabs.getByRole('tab')).toHaveCount(3);
  await expect(tabs.getByRole('tab', { name: '歌词' })).toHaveAttribute('aria-selected', 'true');
  await settings.choose('进入时显示的页签', '历史');
  await expect(tabs.getByRole('tab', { name: '历史' })).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => storedImmersive(page, IMMERSIVE_KEYS.startPage)).toBe('history');
  await page.setViewportSize({ width: 390, height: 800 });
  const radios = settings.radios('进入时显示的页签');
  await expect(radios.getByRole('radio')).toHaveCount(3);
  await expect(radios.getByRole('radio', { name: '历史' })).toBeChecked();
  expect(settings.errors).toEqual([]);
});

test('歌词：文字对齐是图标分段，当前行位置是三张缩略图，对齐位置紧跟在缩略图下面', async ({
  page,
}) => {
  const settings = await openSettings(page, {}, '歌词');
  await settings.enterSubpage('主视图歌词');
  const main = page.locator('[data-lyrics-settings]');
  const tabs = main.getByRole('tablist', { name: '文字对齐', exact: true });
  await expect(tabs.getByRole('tab')).toHaveCount(3);
  await expect(tabs.getByRole('tab', { name: '居左' })).toHaveAttribute('aria-selected', 'true');
  await tabs.getByRole('tab', { name: '居中' }).click();
  await expect(tabs.getByRole('tab', { name: '居中' })).toHaveAttribute('aria-selected', 'true');

  const anchors = main.getByRole('radiogroup', { name: '当前行位置', exact: true });
  await expect(anchors.getByRole('radio')).toHaveCount(3);
  await expect(anchors.getByRole('radio', { name: '中部' })).toBeChecked();
  await anchors.getByRole('radio', { name: '底部' }).check();
  await expect(anchors.getByRole('radio', { name: '底部' })).toBeChecked();
  await expect(main.getByRole('spinbutton', { name: '对齐位置 (%)' })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 800 });
  await expect(main.getByRole('radiogroup', { name: '文字对齐', exact: true })).toBeVisible();
  expect(settings.errors).toEqual([]);
});

test('桌面歌词：形态、背景与配色是缩略图；字号、背景与动效跟着所选形态走', async ({ page }) => {
  const settings = await openSettings(page, {}, '歌词');
  await settings.enterSubpage('桌面歌词');
  const modes = settings.radios('形态');
  await expect(modes.getByRole('radio', { name: '单句' })).toBeChecked();
  const backgrounds = settings.radios('背景');
  await expect(backgrounds.getByRole('radio', { name: '透明' })).toBeChecked();
  const size = page.getByRole('spinbutton', { name: '字号 (px)', exact: true });
  await expect(size).toHaveValue('36');
  await size.press('ArrowUp');
  await expect(size).toHaveValue('37');
  await expect(page.getByRole('combobox', { name: '换句动效', exact: true })).toBeVisible();

  await settings.choose('形态', '多行');
  await expect(size).toHaveValue('26');
  await expect(backgrounds.getByRole('radio', { name: '底板' })).toBeChecked();
  await expect(page.getByRole('switch', { name: '远处歌词模糊', exact: true })).toBeVisible();
  await expect(page.getByRole('combobox', { name: '换句动效', exact: true })).toHaveCount(0);
  await settings.choose('形态', '单句');
  await expect(size).toHaveValue('37');

  const palettes = settings.radios('配色');
  await expect(palettes.getByRole('radio', { name: '跟随主题与封面' })).toBeChecked();
  await settings.choose('配色', '自定义');
  await expect(palettes.getByRole('radio', { name: '自定义' })).toBeChecked();
  const aligns = page.getByRole('tablist', { name: '对齐', exact: true });
  await expect(aligns.getByRole('tab')).toHaveCount(3);
  expect(settings.errors).toEqual([]);
});

test('桌面歌词的导航卡：偏好没存下时卡上的「重试保存」点得到，点了不进子页', async ({ page }) => {
  const settings = await openSettings(page, {}, '歌词');
  settings.host.answer('config.set', hostFailure('OPERATION_FAILED'));
  await settings.enterSubpage('桌面歌词');
  await page.getByRole('switch', { name: '显示音译', exact: true }).click();
  const title = page.locator('#settings-lyrics-title');
  await title.getByRole('button', { name: '歌词', exact: true }).click();
  const card = settings.card('桌面歌词');
  const retry = card.getByRole('button', { name: '重试保存' });
  await expect(retry).toBeVisible();
  settings.host.answer('config.set', (params) => ({ success: true, key: String(params['key']) }));
  await retry.click();
  await expect(card).toContainText('已保存');
  await expect(title).toHaveText('歌词');
  expect(settings.errors).toEqual([]);
});

test('启动时打开：七项下拉框，选中即生效', async ({ page }) => {
  const settings = await openSettings(page, {}, '常规');
  const box = page.getByRole('combobox', { name: '启动时打开', exact: true });
  await expect(box).toHaveText('专辑');
  await box.click();
  await expect(page.getByRole('option')).toHaveCount(7);
  await page.getByRole('option', { name: '流派', exact: true }).click();
  await expect(box).toHaveText('流派');
  expect(settings.errors).toEqual([]);
});
