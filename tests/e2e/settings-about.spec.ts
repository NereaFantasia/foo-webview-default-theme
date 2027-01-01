import { expect, test, type Page } from '@playwright/test';
import metadata from '../../package.json' with { type: 'json' };
import { GLOBAL_HOTKEYS } from '../../src/host/globalHotkeys.ts';
import type { MessageKey } from '../../src/i18n/en.ts';
import { DESKTOP_LYRICS_HOTKEYS } from '../../src/lyrics/desktop/desktopLyricsPrefs.ts';
import type { KeyChord } from '../../src/nav/commandRegistry.ts';
import { CREDIT_SECTIONS } from '../../src/settings/credits.ts';
import { SHORTCUT_SECTIONS } from '../../src/settings/shortcutList.ts';
import { HOST_VERSION, hostFailure } from '../fixtures/hostAnswers.ts';
import { openSettings } from '../fixtures/settingsPage.ts';
import { openSidebar } from '../fixtures/sidebarPage.ts';

// 「快捷键」「更新」与「关于」三组：一览的内容，更新器不运行时的样子，版本与诊断信息的复制，许可与致谢的外链；已关闭的提醒的条数与恢复也在这里测，
// 它的卡在「常规」的「应用」下
// 一览里的后退、前进取的就是登记处用的常量（单测对照过），在 nav-commands.spec.ts 里真按过；侧边栏播放列表
// 的三条是手写的，在本文件末尾按一览写的键各按一次，那边改了按键这里就会变红

/** 一览的行数：清单里的各条，加上可以录键的系统热键 */
const SHORTCUT_ROWS =
  SHORTCUT_SECTIONS.flatMap((section) => section.entries).length +
  GLOBAL_HOTKEYS.length +
  DESKTOP_LYRICS_HOTKEYS.length;

/** 一览里某一条的第一种键盘按法，写成 Playwright 认的按键串 */
function pressOf(label: MessageKey): string {
  const entry = SHORTCUT_SECTIONS.flatMap((section) => section.entries).find(
    (item) => item.label === label,
  );
  const chord = entry?.inputs
    .map((input): KeyChord | undefined => ('chord' in input ? input.chord : undefined))
    .find((found) => found !== undefined);
  if (!chord) throw new Error(`一览里没有「${label}」的键盘按法`);
  return [
    chord.ctrl ? 'Control' : undefined,
    chord.alt ? 'Alt' : undefined,
    chord.shift ? 'Shift' : undefined,
    chord.meta ? 'Meta' : undefined,
    chord.key,
  ]
    .filter((part): part is string => part !== undefined)
    .join('+');
}

test('快捷键一览：按所在的地方分小节，键帽写出按法', async ({ page }) => {
  const settings = await openSettings(page, {}, '快捷键');
  const rows = page.locator('[data-settings-shortcut]');
  await expect(rows).toHaveCount(SHORTCUT_ROWS);
  // 视频页一节里也有「后退 5 秒」「前进 5 秒」，按全局一节取
  const globalRows = page
    .getByRole('region', { name: '全局', exact: true })
    .locator('[data-settings-shortcut]');
  await expect(globalRows.filter({ hasText: '后退' }).locator('kbd')).toHaveText([
    'Alt',
    '←',
    '鼠标后退键',
  ]);
  await expect(globalRows.filter({ hasText: '后退' })).toContainText('或');
  await expect(globalRows.filter({ hasText: '前进' }).locator('kbd')).toHaveText([
    'Alt',
    '→',
    '鼠标前进键',
  ]);
  await expect(rows.filter({ hasText: '重命名' }).locator('kbd')).toHaveText(['F2']);
  for (const name of ['侧边栏的播放列表', '播放队列']) {
    const sectionRows = page
      .getByRole('region', { name, exact: true })
      .locator('[data-settings-shortcut]');
    await expect(sectionRows.filter({ hasText: '上移' }).locator('kbd')).toHaveText(['Alt', '↑']);
    await expect(sectionRows.filter({ hasText: '下移' }).locator('kbd')).toHaveText(['Alt', '↓']);
  }
  expect(settings.errors).toEqual([]);
});

test('系统热键：录下的组合交给宿主登记；录给另一项时原来的一项让出；没登记成写出原因', async ({
  page,
}) => {
  const settings = await openSettings(page, {}, '快捷键');
  const rowOf = (section: string, name: string) =>
    page
      .getByRole('region', { name: section, exact: true })
      .locator('[data-settings-shortcut]')
      .filter({ hasText: name });
  const play = rowOf('播放与窗口（系统范围）', '播放 / 暂停');
  const lyrics = rowOf('桌面歌词（系统范围）', '开关桌面歌词');
  await play.getByRole('button', { name: '设置按键' }).click();
  await page.keyboard.press('Control+Alt+p');
  await expect(play.locator('kbd')).toHaveText(['Ctrl', 'Alt', 'P']);
  await expect
    .poll(() => settings.host.callsTo('keyboard.registerHotkey').at(-1))
    .toEqual({ key: 'Ctrl+Alt+P', action: 'defaultTheme.global.playPause' });

  settings.host.answer('keyboard.registerHotkey', hostFailure('OPERATION_FAILED'));
  await lyrics.getByRole('button', { name: '设置按键' }).click();
  await page.keyboard.press('Control+Alt+p');
  await expect(lyrics.getByRole('alert')).toHaveText('Ctrl+Alt+P 未能注册，可能已被其他程序占用');
  await expect(play.locator('kbd')).toHaveCount(0);
  expect(settings.errors).toEqual([]);
});

/** 诊断信息里写着记录条数的一项，要先展开 */
const logCount = (page: Page) => page.locator('[data-settings-item="运行日志"]');

test('写出各项版本；诊断信息一次复制，开头是主题、组件与窗口的信息，没复制成时写出错误', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgentData', {
      configurable: true,
      value: {
        platform: 'Windows',
        getHighEntropyValues: async () => ({ platformVersion: '13.0.0' }),
      },
    });
  });
  const settings = await openSettings(page, {}, '关于');
  const versions = page.locator('[data-settings-item="版本"]');
  for (const value of [
    `正式版 ${metadata.version}`,
    `foo_ui_webview2 ${HOST_VERSION}`,
    'foobar2000 v2.25（64 位）',
  ]) {
    await expect(versions.getByText(value, { exact: true })).toBeVisible();
  }
  await page.getByRole('button', { name: '复制 诊断信息' }).click();
  await expect(page.getByRole('button', { name: '已复制 诊断信息' })).toBeVisible();
  const text = String(settings.host.callsTo('clipboard.write')[0]?.['text']);
  expect(text.split('\n').slice(0, 6)).toEqual([
    `foo-webview-default-theme ${metadata.version}`,
    'foobar2000 v2.25 (64-bit, portable)',
    `foo_ui_webview2 ${HOST_VERSION}`,
    'Window platform: windows11',
    'Backdrop: requested=inherit, reported=unknown, effective=unknown',
    'Backdrop application: applied',
  ]);
  expect(text).toContain('\nbackend: ');

  settings.host.answer('clipboard.write', hostFailure('OPERATION_FAILED'));
  await page
    .getByRole('button', { name: /诊断信息$/ })
    .first()
    .click();
  await expect(settings.card('诊断信息').getByRole('status')).toHaveText('复制失败');
  expect(settings.errors).toEqual([]);
});

test('诊断信息里的运行日志：写条数；复制放进窗口现状与记录，不含路径', async ({ page }) => {
  const settings = await openSettings(page, {}, '关于');
  await settings.expand('诊断信息');
  // 替身宿主对没配应答的方法会拒绝，这些也算宿主调用失败，所以起初的条数不固定
  await expect(logCount(page)).toContainText(/\d+ 条记录/);
  // 派发一个合成的错误事件：全局监听照常记下它，又不会算成页面真的出了错
  await page.evaluate(() => {
    window.dispatchEvent(
      new ErrorEvent('error', { error: new Error('cannot read C:\\Users\\某人\\歌单.m3u') }),
    );
  });
  await page.getByRole('button', { name: '复制 诊断信息' }).click();
  await expect(page.getByRole('button', { name: '已复制 诊断信息' })).toBeVisible();
  const [call] = settings.host.callsTo('clipboard.write');
  const text = String(call?.['text']);
  expect(text).toMatch(/\n\[state\] viewport=\d+x\d+@[\d.]+ scheme=(?:dark|light) locale=zh-CN/);
  // 界面上的条数与复制出来的是同一个数
  const logged = /\n\[log\] (\d+) entries, /.exec(text)?.[1];
  expect(Number(logged)).toBeGreaterThan(0);
  await expect(logCount(page)).toContainText(`${logged} 条记录`);
  expect(text).toContain('uncaught name=Error message="cannot read <path>"');
  for (const poison of ['某人', '歌单', 'C:\\']) expect(text).not.toContain(poison);
  expect(settings.errors).toEqual([]);
});

test('宿主在、版本读不到：版本处是一道横线，不写没有宿主的原因；诊断信息照样能复制', async ({
  page,
}) => {
  const settings = await openSettings(
    page,
    {
      answers: { config: { getVersionInfo: hostFailure('OPERATION_FAILED') } },
    },
    '关于',
  );
  await expect.poll(() => settings.host.callsTo('config.getVersionInfo').length).toBeGreaterThan(0);
  const versions = page.locator('[data-settings-item="版本"]');
  await expect(versions).toContainText('—');
  await expect(versions).not.toContainText('只在 foobar2000 中可用');
  await page.getByRole('button', { name: '复制 诊断信息' }).click();
  await expect(page.getByRole('button', { name: '已复制 诊断信息' })).toBeVisible();
  const text = String(settings.host.callsTo('clipboard.write').at(-1)?.['text']);
  expect(text).toMatch(new RegExp(`^foo-webview-default-theme ${metadata.version}\nuser agent: `));
  expect(settings.errors).toEqual([]);
});

test('运行日志：宿主调用失败记方法名与错误码，已当作正常流程的失败不记', async ({ page }) => {
  const settings = await openSettings(
    page,
    {
      answers: { config: { getVersionInfo: hostFailure('OPERATION_FAILED') } },
    },
    '关于',
  );
  await expect.poll(() => settings.host.callsTo('config.getVersionInfo').length).toBeGreaterThan(0);
  await page.getByRole('button', { name: '复制 诊断信息' }).click();
  await expect(page.getByRole('button', { name: '已复制 诊断信息' })).toBeVisible();
  const text = String(settings.host.callsTo('clipboard.write').at(-1)?.['text']);
  expect(text).toMatch(
    /WARN +host +call\.fail method=config\.getVersionInfo code=OPERATION_FAILED/,
  );
  expect(text).not.toMatch(/call\.fail method=file\.(?:read|list) code=NOT_FOUND/);
  expect(settings.errors).toEqual([]);
});

test('更新器不运行时写出原因，不给检查更新，更新方式与渠道禁用', async ({ page }) => {
  // 装着播放统计组件：缺组件的提醒与更新无关，不让它占住信息中心
  const settings = await openSettings(
    page,
    {
      config: { 'defaultTheme.update.auto': true },
      answers: {
        config: {
          getComponents: {
            success: true,
            count: 1,
            components: [{ filename: 'foo_playcount', name: '播放统计信息', version: '3.1.5' }],
          },
        },
      },
    },
    '更新',
  );
  // 只有旧键时按它回退：true 视为自动下载并安装
  const select = page.getByRole('combobox', { name: '更新方式' });
  await expect(select).toHaveText('自动下载并安装');
  await expect(select).toBeDisabled();
  await expect(page.getByRole('combobox', { name: '更新渠道' })).toBeDisabled();
  // 页面地址不在 /fe/<目录>/ 下，也不是宿主的虚拟域名，按「未从模板目录加载」说明
  await expect(page.getByText('主题未从模板目录加载，不支持更新')).toBeVisible();
  await expect(page.getByRole('button', { name: '检查更新' })).toHaveCount(0);
  expect(settings.host.callsTo('http.get')).toEqual([]);
  await expect(page.locator('[data-info-center-trigger]')).toHaveCount(0);
  expect(settings.errors).toEqual([]);
});

test('更新方式：新键有值时以新键为准，不看旧键', async ({ page }) => {
  const settings = await openSettings(
    page,
    {
      config: { 'defaultTheme.update.mode': 'notify', 'defaultTheme.update.auto': true },
    },
    '更新',
  );
  await expect(page.getByRole('combobox', { name: '更新方式' })).toHaveText('仅提醒');
  expect(settings.errors).toEqual([]);
});

test('已关闭的提醒：写出还算数的条数；恢复清掉 config 里的记录，按钮禁用、焦点留在它上面', async ({
  page,
}) => {
  const key = 'defaultTheme.infoCenter.dismissed';
  // 记在旧插件版本下的提醒会重新显示，不计入当前版本的已关闭条数
  const settings = await openSettings(
    page,
    {
      config: { [key]: { playcountMissing: HOST_VERSION, libraryNotConfigured: '1.9.0' } },
    },
    '常规',
  );
  const card = settings.card('已关闭的提醒');
  const restore = page.getByRole('button', { name: '恢复 已关闭的提醒' });
  await expect(card).toContainText('已关闭 1 条');
  await expect(restore).toBeEnabled();

  await restore.focus();
  await page.keyboard.press('Enter');
  await expect(card).toContainText('没有已关闭的提醒');
  await expect(restore).toBeDisabled();
  await expect(restore).toBeFocused();
  // 下次启动读回的就是它；读回之前条数本来也是 0，刷新后再看说明行证明不了记录清掉了
  await expect.poll(() => settings.host.config.get(key)).toEqual({});
  expect(settings.errors).toEqual([]);
});

test('开源许可与致谢的各行用系统浏览器打开对应的网址', async ({ page }) => {
  const settings = await openSettings(page, {}, '关于');
  const opened = () => settings.host.callsTo('shell.openExternal').map((params) => params['url']);
  await expect(settings.card('开源许可')).toContainText('AGPL-3.0-only');
  await page.getByRole('button', { name: '开源许可', exact: true }).click();
  await expect.poll(opened).toEqual(['https://www.gnu.org/licenses/agpl-3.0.html']);

  await settings.expand('致谢');
  const credits = page.locator('[data-settings-credit]');
  await expect(credits).toHaveCount(CREDIT_SECTIONS.flatMap((section) => section.credits).length);
  await expect(credits.first()).toContainText('foobar2000');
  await expect(credits.first()).toContainText('Peter Pawłowski');
  await expect(page.locator('[data-settings-credit="react"]')).toContainText('MIT');
  await expect(page.locator('[data-settings-credit="foobox"]')).toContainText('GPL-3.0');

  await page.locator('[data-settings-credit="foobar2000"]').click();
  await page.locator('[data-settings-credit="jotai"]').click();
  await expect
    .poll(opened)
    .toEqual([
      'https://www.gnu.org/licenses/agpl-3.0.html',
      'https://www.foobar2000.org/',
      'https://jotai.org/',
    ]);
  expect(settings.errors).toEqual([]);
});

test('查看全文与致谢的一行没打开时，各自的卡上写出错误，下一次打开了就收走', async ({ page }) => {
  const settings = await openSettings(
    page,
    {
      answers: { shell: { openExternal: hostFailure('OPERATION_FAILED') } },
    },
    '关于',
  );
  const license = settings.card('开源许可').getByRole('status');
  const credits = page.locator('[data-settings-expander]').filter({ hasText: '致谢' });
  await settings.expand('致谢');
  await page.getByRole('button', { name: '开源许可', exact: true }).click();
  await expect(license).toHaveText('打开失败');
  await page.locator('[data-settings-credit="react"]').click();
  await expect(credits.getByRole('status')).toHaveText('打开失败');

  settings.host.answer('shell.openExternal', { success: true });
  await page.locator('[data-settings-credit="react"]').click();
  await expect(credits.getByRole('status')).toHaveText('');
  await expect(credits).toContainText('开源项目与贡献者');
  await page.getByRole('button', { name: '开源许可', exact: true }).click();
  await expect(license).toHaveText('');
  expect(settings.errors).toEqual([]);
});

test('一览里侧边栏播放列表的三条，按一览写的键真按：上移、下移、改名', async ({ page }) => {
  const sidebar = await openSidebar(page);
  const names = () => sidebar.lists.items.map((item) => item.name);
  await sidebar.entry('Road Trip').focus();

  await page.keyboard.press(pressOf('settings.shortcutMoveUp'));
  await expect.poll(names).toEqual(['Default', 'Road Trip', 'Chill', 'Smart']);
  await expect(sidebar.entry('Road Trip')).toBeFocused();

  await page.keyboard.press(pressOf('settings.shortcutMoveDown'));
  await expect.poll(names).toEqual(['Default', 'Chill', 'Road Trip', 'Smart']);
  await expect(sidebar.entry('Road Trip')).toBeFocused();

  await page.keyboard.press(pressOf('settings.shortcutRename'));
  await expect(sidebar.nav.getByRole('textbox', { name: '重命名「Road Trip」' })).toBeFocused();
  await page.keyboard.press('Escape');
  expect(sidebar.errors).toEqual([]);
});
