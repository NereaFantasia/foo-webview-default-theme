import { expect, test, type Locator, type Page } from '@playwright/test';
import { collectPageErrors } from '../fixtures/pageHost.ts';
import { onlineLog, openOnlineHarness } from '../fixtures/onlinePage.ts';

// 设置里「在线音乐」一组在试验页里配音乐客户端替身跑：账号卡的扫码登录、退出与组件没下载时的引导，解灰卡的读取中与失败，
// 其他平台卡的组件下载与音源管理；「关于」里在线音乐模块卡的下载与卸载

test.use({ screenshot: 'off' });

// 登录后卡的标题是昵称，按平台认卡
const account = (page: Page) => page.locator('[data-account="wy"]');
const qqAccount = (page: Page) => page.locator('[data-account="tx"]');
const kugouAccount = (page: Page) => page.locator('[data-account="kg"]');
const bilibiliAccount = (page: Page) => page.locator('[data-account="bl"]');
const unblock = (page: Page) =>
  page.locator('[data-settings-card]').filter({ hasText: '用第三方来源补全网易云无法播放的曲目' });
const platforms = (page: Page) =>
  page
    .locator('[data-settings-expander]')
    .filter({ has: page.getByText('其他平台', { exact: true }) });
const source = (page: Page, name: string) =>
  platforms(page).locator('[data-settings-row]').filter({ hasText: name });
/** 展开卡缺省收起：要看卡里的行，先展开 */
async function expand(card: Locator) {
  const toggle = card.locator('[data-settings-toggle]');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}
const kinds = async (page: Page) =>
  (await onlineLog(page)).map((entry) =>
    typeof entry === 'object' && entry !== null ? Reflect.get(entry, 'kind') : null,
  );

test('点「登录」才取二维码，收起后照样能登上；退出登录要确认，退出后不自己取二维码', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = collectPageErrors(page);
  await openOnlineHarness(page, { view: 'settings' });
  const card = account(page);
  // 没登录时卡头只有「登录」键，不另写「未登录」
  await expect(card.getByRole('button', { name: '登录', exact: true })).toBeVisible();
  await expect(card).not.toContainText('未登录');
  await expect(card.getByRole('img', { name: '登录二维码' })).toHaveCount(0);
  expect(await kinds(page)).not.toContain('login-start');

  await card.getByRole('button', { name: '登录', exact: true }).click();
  await expect(card.getByRole('img', { name: '登录二维码' })).toBeVisible();
  await card.locator('[data-settings-toggle]').click();
  await expect(card.getByRole('img', { name: '登录二维码' })).toHaveCount(0);
  await expect(card).toContainText(/Tester\s*已登录/, { timeout: 10_000 });
  expect((await kinds(page)).filter((kind) => kind === 'login-check')).toHaveLength(2);

  await card.getByRole('button', { name: '退出登录', exact: true }).click();
  const dialog = page.getByRole('alertdialog', { name: '退出网易云账号？' });
  await expect(dialog).toBeVisible();
  // 破坏性确认打开时焦点在取消键上
  await expect(dialog.getByRole('button', { name: '取消', exact: true })).toBeFocused();
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(card).toContainText(/Tester\s*已登录/);
  expect(await kinds(page)).not.toContain('logout');

  await card.getByRole('button', { name: '退出登录', exact: true }).click();
  await dialog.getByRole('button', { name: '退出登录', exact: true }).click();
  await expect(card).not.toContainText('已登录');
  await expect(card.getByRole('button', { name: '登录', exact: true })).toBeVisible();
  expect((await kinds(page)).filter((kind) => kind === 'login-start')).toHaveLength(1);
  // 网易云卡的取二维码、查扫码与退出都按网易云这个平台发请求
  expect(await onlineLog(page)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: 'login-start', platform: 'wy' }),
      expect.objectContaining({ kind: 'login-check', platform: 'wy', key: 'qr' }),
      expect.objectContaining({ kind: 'logout', platform: 'wy' }),
    ]),
  );
  expect(errors).toEqual([]);
});

test('登录信息存不进本机时写明登录未生效，并停止查询扫码状态', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = collectPageErrors(page);
  await openOnlineHarness(page, { view: 'settings', login: 'not-saved' });
  const card = account(page);
  await card.getByRole('button', { name: '登录', exact: true }).click();
  await expect(card.getByText('无法在本机保存登录信息，登录未生效')).toBeVisible({
    timeout: 10_000,
  });
  await expect(card).not.toContainText('已登录');
  expect((await kinds(page)).filter((kind) => kind === 'login-check')).toHaveLength(2);
  expect(errors).toEqual([]);
});

test('QQ 音乐由来源包提供时另出账号卡：按 QQ 登录，会员写在昵称后，退出前写明到 App 里移除设备', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = collectPageErrors(page);
  const qq = qqAccount(page);
  await openOnlineHarness(page, { view: 'settings', qq: 'package' });
  await qq.getByRole('button', { name: '登录', exact: true }).click();
  await expect(qq.getByRole('img', { name: '登录二维码' })).toBeVisible();
  await expect(qq).toContainText('用 QQ 音乐 App 扫描二维码，并在手机上确认登录');
  await expect(qq).toContainText('经第三方接口登录，账号可能被 QQ 音乐限制');
  await expect(qq).toContainText(/Tester\s*已登录 · 会员/, { timeout: 10_000 });
  await expect(account(page)).not.toContainText('已登录');

  await qq.getByRole('button', { name: '退出登录', exact: true }).click();
  const dialog = page.getByRole('alertdialog', { name: '退出 QQ 音乐账号？' });
  await expect(dialog).toContainText('这台电脑仍在 QQ 音乐 App 的登录设备列表里，可以在那里移除');
  await dialog.getByRole('button', { name: '退出登录', exact: true }).click();
  await expect(qq).not.toContainText('已登录');
  await expect(qq.getByRole('button', { name: '登录', exact: true })).toBeVisible();
  expect(await onlineLog(page)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: 'login-start', platform: 'tx' }),
      expect.objectContaining({ kind: 'login-check', platform: 'tx', key: 'qr' }),
      expect.objectContaining({ kind: 'logout', platform: 'tx' }),
    ]),
  );
  expect(errors).toEqual([]);
});

test('酷狗由来源包提供时另出账号卡：没登录时写明登录后才能用，按酷狗登录，退出前写明到 App 里移除设备', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = collectPageErrors(page);
  const kugou = kugouAccount(page);
  await openOnlineHarness(page, { view: 'settings', kg: 'package' });
  await expect(kugou).toContainText('登录后才能搜索和播放酷狗的曲目');
  await kugou.getByRole('button', { name: '登录', exact: true }).click();
  await expect(kugou.getByRole('img', { name: '登录二维码' })).toBeVisible();
  await expect(kugou).toContainText('用酷狗音乐 App 扫描二维码，并在手机上确认登录');
  await expect(kugou).toContainText('经第三方接口登录，账号可能被酷狗限制');
  await expect(kugou).toContainText(/Tester\s*已登录/, { timeout: 10_000 });
  await expect(kugou).not.toContainText('会员');
  await expect(account(page)).not.toContainText('已登录');

  await kugou.getByRole('button', { name: '退出登录', exact: true }).click();
  const dialog = page.getByRole('alertdialog', { name: '退出酷狗账号？' });
  await expect(dialog).toContainText('退出后不能再搜索和播放酷狗的曲目');
  await expect(dialog).toContainText('显示为「安卓酷狗音乐」，可以在那里移除');
  await dialog.getByRole('button', { name: '退出登录', exact: true }).click();
  await expect(kugou).not.toContainText('已登录');
  await expect(kugou.getByRole('button', { name: '登录', exact: true })).toBeVisible();
  expect(await onlineLog(page)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: 'login-start', platform: 'kg' }),
      expect.objectContaining({ kind: 'login-check', platform: 'kg', key: 'qr' }),
      expect.objectContaining({ kind: 'logout', platform: 'kg' }),
    ]),
  );
  expect(errors).toEqual([]);
});

test('哔哩哔哩由来源包提供时另出账号卡：写明不登录也能用，按哔哩哔哩登录与退出', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = collectPageErrors(page);
  const bilibili = bilibiliAccount(page);
  await openOnlineHarness(page, { view: 'settings', bl: 'package' });
  await expect(bilibili).toContainText('不登录也能搜索和播放');
  await bilibili.getByRole('button', { name: '登录', exact: true }).click();
  await expect(bilibili.getByRole('img', { name: '登录二维码' })).toBeVisible();
  await expect(bilibili).toContainText('用哔哩哔哩 App 扫描二维码，并在手机上确认登录');
  await expect(bilibili).toContainText('经第三方接口登录，账号可能被哔哩哔哩限制');
  await expect(bilibili).toContainText(/Tester\s*已登录/, { timeout: 10_000 });
  await expect(bilibili).not.toContainText('会员');

  await bilibili.getByRole('button', { name: '退出登录', exact: true }).click();
  const dialog = page.getByRole('alertdialog', { name: '退出哔哩哔哩账号？' });
  await expect(dialog).toContainText('这台电脑仍在哔哩哔哩 App 的登录设备列表里');
  await dialog.getByRole('button', { name: '退出登录', exact: true }).click();
  await expect(bilibili).not.toContainText('已登录');
  expect(await onlineLog(page)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: 'login-start', platform: 'bl' }),
      expect.objectContaining({ kind: 'logout', platform: 'bl' }),
    ]),
  );
  expect(errors).toEqual([]);
});

test('经 lxserver 来的 QQ 音乐不能登录，不出 QQ 音乐账号卡', async ({ page }) => {
  await openOnlineHarness(page, { view: 'settings', lx: 'hosted' });
  await expect(account(page)).toBeVisible();
  await expect(qqAccount(page)).toHaveCount(0);
  await expect(platforms(page)).toContainText('QQ 音乐、酷我、酷狗、咪咕，经 lxserver');
});

test('其他平台：装了自己模块的平台不再列在说明里', async ({ page }) => {
  await openOnlineHarness(page, { view: 'settings', lx: 'hosted', qq: 'package' });
  await expect(qqAccount(page)).toBeVisible();
  await expect(platforms(page)).toContainText('酷我、酷狗、咪咕，经 lxserver');
  await expect(platforms(page)).not.toContainText('QQ 音乐');
});

test('查找设置：登录后标题换成昵称，仍能按「网易云账号」定位到这张卡', async ({ page }) => {
  await page.addInitScript(() => {
    // 缺省的「常规」要用试验页没有的服务
    localStorage.setItem('default-theme.settings-section.v1', 'shortcuts');
  });
  await openOnlineHarness(page, { view: 'settings-page', account: 'signed-in' });
  const find = page.getByRole('searchbox', { name: '查找设置' });
  await find.fill('网易云账号');
  await find.press('Enter');
  await expect(account(page)).toContainText('Tester');
  await expect(account(page).locator(':focus')).toHaveCount(1);
});

test('播放记录同步缺省关着，在账号卡里打开后重新载入仍开着；没登录时没有这一项', async ({
  page,
}) => {
  const toggle = account(page).getByRole('switch', { name: '同步播放记录到账号' });
  await openOnlineHarness(page, { view: 'settings', account: 'signed-in' });
  await expand(account(page));
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await page.reload();
  await expand(account(page));
  await expect(toggle).toBeChecked();
  await page.goto('/?view=settings');
  await expect(account(page).getByRole('button', { name: '登录', exact: true })).toBeVisible();
  await expect(toggle).toHaveCount(0);
});

test('显示其他平台的内容：总开关关掉时收起各平台，再打开时原来不列的平台仍不列；只有一个平台时没有这张卡', async ({
  page,
}) => {
  const card = page
    .locator('[data-settings-expander]')
    .filter({ has: page.getByText('显示其他平台的内容', { exact: true }) });
  await openOnlineHarness(page, { view: 'settings', qq: 'package' });
  const main = card.getByRole('switch', { name: '显示其他平台的内容' });
  const qq = card.getByRole('switch', { name: 'QQ 音乐' });
  await expect(main).toBeChecked();
  await expand(card);
  await expect(qq).toBeChecked();
  await qq.click();
  await expect(qq).not.toBeChecked();
  await expect(card.getByRole('switch', { name: '网易云' })).toBeChecked();
  await main.click();
  await expect(qq).toHaveCount(0);
  await main.click();
  await expect(qq).not.toBeChecked();

  await page.goto('/?view=settings');
  await expect(unblock(page)).toBeVisible();
  await expect(card).toHaveCount(0);
});

test('组件没下载时不取二维码，就地下载，装好后能登录', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openOnlineHarness(page, { view: 'settings', ncm: 'missing' });
  const card = account(page);
  await expect(card).toContainText('从 CNB 下载。下载即表示同意模块所含的许可');
  await card.getByText('查看许可').click();
  await expect(card.getByText('ISC, MIT')).toBeVisible();
  await expect(card.getByRole('button', { name: '登录', exact: true })).toHaveCount(0);
  expect(await kinds(page)).not.toContain('login-start');
  // 后端没登记 lxserver 组件，其他平台卡不出
  await expect(platforms(page)).toHaveCount(0);
  // 补全由网易云模块提供：没装时开关置灰，写明原因
  await expect(unblock(page).getByRole('switch')).toBeDisabled();
  await expect(unblock(page)).toContainText('需要先下载网易云模块');
  await card.getByRole('button', { name: '下载', exact: true }).click();
  await expect(card.getByRole('button', { name: '登录', exact: true })).toBeVisible();
  await expect(unblock(page).getByRole('switch')).toBeEnabled();
});

test('网络代理：选自定义后填了有效的地址才保存，换成其他方式随即保存并留着地址', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = collectPageErrors(page);
  await openOnlineHarness(page, { view: 'settings' });
  const card = page.locator('[data-settings-expander]').filter({ hasText: '网络代理' });
  const mode = card.getByRole('combobox', { name: '网络代理' });
  const saves = async () =>
    (await onlineLog(page)).filter(
      (entry) =>
        typeof entry === 'object' && entry !== null && Reflect.get(entry, 'kind') === 'proxy',
    );
  await expect(mode).toHaveText('跟随系统');
  await mode.click();
  await page.getByRole('option', { name: '自定义', exact: true }).click();
  const address = card.getByRole('textbox', { name: '代理地址' });
  await address.fill('socks5://127.0.0.1:1080');
  await address.press('Enter');
  await expect(card).toContainText('代理地址无效');
  expect(await saves()).toEqual([]);

  await address.fill('127.0.0.1:7890');
  await address.press('Enter');
  await expect(card).not.toContainText('代理地址无效');
  await expect.poll(saves).toEqual([{ kind: 'proxy', mode: 'custom', url: '127.0.0.1:7890' }]);
  await mode.click();
  await page.getByRole('option', { name: '不使用代理', exact: true }).click();
  await expect
    .poll(async () => (await saves()).at(-1))
    .toEqual({ kind: 'proxy', mode: 'direct', url: '127.0.0.1:7890' });
  await expect(address).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('解灰：读到之前不画开关', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openOnlineHarness(page, { view: 'settings', status: 'pending' });
  await expect(unblock(page).getByRole('progressbar', { name: '正在读取…' })).toBeVisible();
  await expect(unblock(page).getByRole('switch')).toHaveCount(0);
});

test('解灰：修改失败时风险说明与失败一起显示，开关照后端的值', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openOnlineHarness(page, { view: 'settings', unblock: 'fail' });
  const toggle = unblock(page).getByRole('switch');
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(unblock(page)).toContainText('无法修改此设置');
  await expect(unblock(page)).toContainText('曲目 ID 会发送给第三方服务');
  await expect(toggle).not.toBeChecked();
});

test('其他平台：组件没下载时写体积、来源与许可，下载装好后列出音源', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openOnlineHarness(page, { view: 'settings', lx: 'missing' });
  const card = platforms(page);
  await expect(card).toContainText('从 CNB 下载。下载即表示同意模块所含的许可');
  await card.getByText('查看许可').click();
  await expect(card.getByText('Apache-2.0')).toBeVisible();
  await card.getByRole('button', { name: '下载', exact: true }).click();
  await expect(source(page, '星海音乐源')).toBeVisible();
  await expect(card).toContainText('已启用 1 份音源');
  expect(await kinds(page)).toContain('lx-install');
});

test('其他平台：列出版本、作者与平台，加载失败的写明；启停、调整先后与移除', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = collectPageErrors(page);
  await openOnlineHarness(page, { view: 'settings', lx: 'hosted' });
  await expand(platforms(page));
  const card = platforms(page);
  await expect(source(page, '星海音乐源')).toContainText('v3.2.15');
  await expect(source(page, '星海音乐源')).toContainText('万去了了');
  for (const name of ['QQ 音乐', '酷我', '酷狗', '咪咕'])
    await expect(
      source(page, '星海音乐源').getByRole('img', { name: `${name}：未检测` }),
    ).toBeVisible();
  await expect(source(page, 'old.js')).toContainText('脚本加载失败：SyntaxError: Unexpected token');
  await expect(
    source(page, '星海音乐源').getByRole('button', { name: '提高 星海音乐源 的优先级' }),
  ).toBeDisabled();

  await source(page, 'old.js').getByRole('switch').click();
  await expect(source(page, 'old.js').getByRole('switch')).toBeChecked();
  await expect(card).toContainText('已启用 2 份音源');

  await source(page, 'old.js').getByRole('button', { name: '提高 old.js 的优先级' }).click();
  await expect(card.locator('[data-settings-row]').nth(1)).toContainText('old.js');

  await source(page, 'old.js').getByRole('button', { name: 'old.js 的更多操作' }).click();
  await page.getByRole('menuitem', { name: '移除' }).click();
  await expect(source(page, 'old.js')).toHaveCount(0);
  expect(await kinds(page)).toEqual(expect.arrayContaining(['lx-toggle', 'lx-order', 'lx-remove']));
  expect(errors).toEqual([]);
});

test('其他平台：从文件与网址导入；lxserver 不收时写原因，网址不对时在对话框里拦下', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const host = await openOnlineHarness(page, { view: 'settings', lx: 'hosted' });
  await expand(platforms(page));
  const card = platforms(page);
  const importFrom = async (item: string) => {
    await card.getByRole('button', { name: '导入脚本…' }).click();
    await page.getByRole('menuitem', { name: item }).click();
  };
  host.answer('dialog.openFile', {
    success: true,
    canceled: false,
    filePaths: ['C:\\lx\\新音源.js'],
  });
  host.answer('file.read', { success: true, content: '/*! 新音源 */', size: 16 });
  await importFrom('从文件…');
  await expect(source(page, '新音源.js')).toContainText('酷狗');

  host.answer('file.read', { success: true, content: 'REJECT', size: 6 });
  await importFrom('从文件…');
  await expect(card).toContainText('lxserver 没有收下这份脚本');

  await importFrom('从网址…');
  const dialog = page.getByRole('dialog', { name: '从网址导入音源脚本' });
  await dialog.getByRole('textbox', { name: '脚本网址' }).fill('ftp://example.test/a.js');
  await dialog.getByRole('button', { name: '导入', exact: true }).click();
  await expect(dialog).toContainText('网址要以 http:// 或 https:// 开头');
  await dialog.getByRole('textbox', { name: '脚本网址' }).fill('https://example.test/net.js');
  await dialog.getByRole('button', { name: '导入', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(source(page, 'net.js')).toBeVisible();
});

test('对话框里的输入框右键出编辑菜单，菜单在对话框上面，粘贴放进输入框而对话框还在', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const host = await openOnlineHarness(page, { view: 'settings', lx: 'hosted' });
  await expand(platforms(page));
  host.answer('clipboard.read', {
    success: true,
    hasText: true,
    hasImage: false,
    hasFiles: false,
    text: 'https://example.test/net.js',
  });
  await platforms(page).getByRole('button', { name: '导入脚本…' }).click();
  await page.getByRole('menuitem', { name: '从网址…' }).click();
  const dialog = page.getByRole('dialog', { name: '从网址导入音源脚本' });
  const input = dialog.getByRole('textbox', { name: '脚本网址' });
  await input.click({ button: 'right' });
  const menu = page.locator('[data-edit-menu]');
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitem', { name: /粘贴/ }).click();
  await expect(input).toHaveValue('https://example.test/net.js');
  await expect(menu).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(input).toBeFocused();
});

const HOSTED = { view: 'settings', lx: 'hosted' } as const;
const checkAll = (page: Page) =>
  platforms(page).getByRole('button', { name: /^(全部检测|检测中…)$/ });
const platformItem = (page: Page, name: string) =>
  source(page, '星海音乐源').getByRole('img', { name });
/** 悬停平台项，核对悬浮提示的全文，再移开等提示收起，免得下一次悬停时同时有两个提示 */
async function expectTip(page: Page, item: string, text: string) {
  await platformItem(page, item).hover();
  await expect(page.getByRole('tooltip')).toHaveText(text);
  await page.mouse.move(0, 0);
  await expect(page.getByRole('tooltip')).toHaveCount(0);
}
const checks = async (page: Page) =>
  (await onlineLog(page)).filter(
    (entry) =>
      typeof entry === 'object' && entry !== null && Reflect.get(entry, 'kind') === 'lx-check',
  );

test('其他平台：全部检测——结果写在各平台项上，悬停给出细节，载入失败的不检测', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = collectPageErrors(page);
  await openOnlineHarness(page, HOSTED);
  await expand(platforms(page));
  await expect(source(page, '星海音乐源')).not.toContainText('上次检测');
  await checkAll(page).click();
  await expect(platformItem(page, '酷我：可用')).toBeVisible();
  await expect(source(page, '星海音乐源')).toContainText('上次检测 刚刚');
  await expect(platformItem(page, '酷狗：地址打不开')).toBeVisible();
  await expect(platformItem(page, '咪咕：没有给出播放地址')).toBeVisible();
  await expect(platformItem(page, 'QQ 音乐：无法检测')).toBeVisible();
  await expect(checkAll(page)).toHaveText('全部检测');
  // 四个平台各检测一次；停用且载入失败的 old.js 不检测
  expect(await checks(page)).toHaveLength(4);

  await expectTip(page, '酷我：可用', '可用 · 215 毫秒 · 刚刚');
  await expectTip(page, '酷狗：地址打不开', '地址打不开 · HTTP 404 · 刚刚');
  await expectTip(page, '咪咕：没有给出播放地址', '没有给出播放地址 · 咪咕找不到 · 刚刚');
  await expectTip(page, 'QQ 音乐：无法检测', '没有可检测的曲目');
  expect(errors).toEqual([]);
});

test('其他平台：检测中按钮与平台项都显示检测中；这份音源的「检测」在检测期间不可用', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openOnlineHarness(page, { ...HOSTED, lxcheck: 'hold' });
  await expand(platforms(page));
  await checkAll(page).click();
  await expect(checkAll(page)).toHaveText('检测中…');
  await expect(checkAll(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(platformItem(page, '酷我：检测中')).toBeVisible();
  await expect(platformItem(page, 'QQ 音乐：检测中')).toBeVisible();
  await source(page, '星海音乐源').getByRole('button', { name: '星海音乐源 的更多操作' }).click();
  await expect(page.getByRole('menuitem', { name: '检测', exact: true })).toBeDisabled();
  // 一次最多发两项，其余排队
  await expect.poll(async () => (await checks(page)).length).toBe(2);
});

test('其他平台：音源行的「检测」只检测这一份；载入失败的音源不能检测', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openOnlineHarness(page, HOSTED);
  await expand(platforms(page));
  await source(page, '星海音乐源').getByRole('button', { name: '星海音乐源 的更多操作' }).click();
  await page.getByRole('menuitem', { name: '检测', exact: true }).click();
  await expect(platformItem(page, '酷我：可用')).toBeVisible();
  expect(await checks(page)).toHaveLength(4);
  await page.keyboard.press('Escape');
  await source(page, 'old.js').getByRole('button', { name: 'old.js 的更多操作' }).click();
  await expect(page.getByRole('menuitem', { name: '检测', exact: true })).toBeDisabled();
});

test('其他平台：检测请求没答上时卡头写没有完成，平台项照检测前的样子', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openOnlineHarness(page, { ...HOSTED, lxcheck: 'fail' });
  await expand(platforms(page));
  await checkAll(page).click();
  await expect(platforms(page)).toContainText('检测没有完成');
  await expect(platformItem(page, '酷我：未检测')).toBeVisible();
  await expect(checkAll(page)).toHaveText('全部检测');
  await expect(source(page, '星海音乐源')).not.toContainText('上次检测');
});

test('其他平台：后端记着的结果一打开就显示；停用的音源不显示状态；载入失败的原因可看全文', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openOnlineHarness(page, { ...HOSTED, lxsources: 'checked' });
  await expand(platforms(page));
  await expect(platformItem(page, '酷我：可用')).toBeVisible();
  await expect(platformItem(page, '酷狗：地址打不开')).toBeVisible();
  await expect(platformItem(page, '咪咕：未检测')).toBeVisible();
  const ago = new Intl.RelativeTimeFormat('zh-CN', { numeric: 'auto' }).format(-10, 'minute');
  await expectTip(page, '酷我：可用', `可用 · 215 毫秒 · ${ago}`);
  await expect(source(page, '星海音乐源')).toContainText(`上次检测 ${ago}`);

  // 说明行最多两行，全文在悬停提示里；读屏播报的是另一处
  await expect(
    source(page, 'old.js').locator('[data-tip="脚本加载失败：SyntaxError: Unexpected token"]'),
  ).toBeVisible();

  // 停用后只列平台名，旧结果不显示
  await source(page, '星海音乐源').getByRole('switch').click();
  await expect(source(page, '星海音乐源').getByRole('img', { name: /：/ })).toHaveCount(0);
  await expect(source(page, '星海音乐源')).toContainText('QQ 音乐、酷我、酷狗、咪咕');
  await expect(source(page, '星海音乐源')).not.toContainText('上次检测');
  await expect(checkAll(page)).toBeDisabled();
});

const components = (page: Page) =>
  page.locator('[data-settings-expander]').filter({ hasText: '在线音乐模块' });
const componentRow = (page: Page, name: string) =>
  components(page).locator('[data-settings-row]').filter({ hasText: name });

test('模块卡：装了的卸载、没装的下载；网易云有收藏时才问删不删收藏，卸载后那一行换成下载', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = collectPageErrors(page);
  await openOnlineHarness(page, { view: 'components', lx: 'missing', favorites: 'track:1000' });
  await expand(components(page));
  await expect(components(page)).toContainText('已安装 1 个');
  const lx = componentRow(page, '在线音源服务');
  const download = lx.getByRole('button', { name: '下载 在线音源服务' });
  await expect(download).toHaveAccessibleDescription('从 CNB 下载。下载即表示同意模块所含的许可');
  // 许可清单点开才列，只列还没装的模块
  const licenses = components(page).locator('details');
  await expect(licenses.getByText('Apache-2.0')).toBeHidden();
  await licenses.getByText('查看许可').click();
  await expect(licenses.getByText('Apache-2.0')).toBeVisible();
  await expect(licenses).not.toContainText('网易云音乐');

  const ncm = componentRow(page, '网易云音乐');
  await expect(ncm).toContainText('已安装 · 4.41.1');
  await ncm.getByRole('button', { name: '卸载 网易云音乐' }).click();
  const dialog = page.getByRole('alertdialog', { name: '卸载网易云音乐' });
  // 正文里有复选框时，焦点也不落在它上面，落在取消键上
  await expect(dialog.getByRole('button', { name: '取消', exact: true })).toBeFocused();
  await expect(dialog.getByRole('checkbox', { name: '同时删除收藏' })).not.toBeChecked();
  await expect(dialog.getByRole('checkbox', { name: '同时删除导入的音源' })).toHaveCount(0);
  await dialog.getByRole('checkbox', { name: '同时删除收藏' }).check();
  await dialog.getByRole('button', { name: '卸载', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(await onlineLog(page)).toContainEqual({
    kind: 'uninstall',
    component: 'ncm',
    favorites: true,
    sources: false,
  });
  await expect(ncm.getByRole('button', { name: '下载 网易云音乐' })).toBeVisible();
  await expect(components(page)).toContainText('未安装');
  expect(errors).toEqual([]);
});

test('模块卡：每个来源包一行；卸载 QQ 音乐时收藏不在它的平台上就不问删收藏，卸载后那一行换成下载', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = collectPageErrors(page);
  await openOnlineHarness(page, {
    view: 'components',
    lx: 'missing',
    qq: 'package',
    kg: 'package',
    bl: 'package',
    favorites: 'track:1000',
  });
  await expand(components(page));
  await expect(components(page)).toContainText('已安装 4 个');
  await expect(components(page).locator('[data-settings-row]')).toHaveCount(5);
  for (const name of ['QQ 音乐', '酷狗音乐', '哔哩哔哩'])
    await expect(componentRow(page, name)).toContainText('已安装 · 0.1.0');

  const qq = componentRow(page, 'QQ 音乐');
  await qq.getByRole('button', { name: '卸载 QQ 音乐' }).click();
  const dialog = page.getByRole('alertdialog', { name: '卸载QQ 音乐' });
  await expect(dialog).toContainText('QQ 音乐的登录信息');
  await expect(dialog.getByRole('checkbox')).toHaveCount(0);
  await dialog.getByRole('button', { name: '卸载', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(await onlineLog(page)).toContainEqual({
    kind: 'uninstall',
    component: 'qq',
    favorites: false,
    sources: false,
  });
  await expect(qq.getByRole('button', { name: '下载 QQ 音乐' })).toBeVisible();
  await expect(components(page)).toContainText('已安装 3 个');
  expect(errors).toEqual([]);
});

test('卸载停在某一步时对话框留着，写明停在哪一步；lxserver 有导入的音源时才问删不删音源', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openOnlineHarness(page, { view: 'components', lx: 'hosted', uninstall: 'files' });
  await expand(components(page));
  await componentRow(page, '在线音源服务')
    .getByRole('button', { name: '卸载 在线音源服务' })
    .click();
  const dialog = page.getByRole('alertdialog', { name: '卸载在线音源服务' });
  await expect(dialog.getByRole('checkbox', { name: '同时删除导入的音源' })).toBeVisible();
  // 收藏只收网易云的曲目，卸载 lxserver 不问删不删收藏
  await expect(dialog.getByRole('checkbox', { name: '同时删除收藏' })).toHaveCount(0);
  await dialog.getByRole('button', { name: '卸载', exact: true }).click();
  await expect(dialog).toContainText('删除模块文件与相关数据时出错，部分可能已删除');
  await expect(dialog.getByRole('button', { name: '卸载', exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test('播放设置的响度均衡控制全局 ReplayGain，Apple Music 的开关单独保存', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = collectPageErrors(page);
  await page.addInitScript(() =>
    localStorage.setItem('default-theme.settings-section.v1', 'shortcuts'),
  );
  const host = await openOnlineHarness(page, { view: 'settings-page', apple: 'spatial' });
  let processing: 'peak' | 'gain_and_peak' = 'gain_and_peak';
  host.answer('replaygain.getSettings', () => ({
    success: true,
    sourceMode: 'auto',
    processingMode: processing,
    preampWithRg: 0,
    preampWithoutRg: -6,
    active: false,
  }));
  host.answer('replaygain.setMode', (params) => {
    if (params['processingMode'] === 'peak' || params['processingMode'] === 'gain_and_peak')
      processing = params['processingMode'];
    return { success: true, changed: true, sourceMode: 'auto', processingMode: processing };
  });
  await page.getByRole('button', { name: '播放', exact: true }).click();
  const card = page.locator('[data-settings-expander]').filter({ hasText: '响度均衡' });
  const master = card.getByRole('switch', { name: '响度均衡', exact: true });
  await expect(master).toBeChecked();
  await expand(card);
  const measure = card.getByRole('switch', { name: '均衡 Apple Music 歌曲' });
  await expect(measure).toBeEnabled();
  await expect(measure).not.toBeChecked();
  await measure.click();
  await expect.poll(() => host.config.get('defaultTheme.music.appleLoudness')).toBe(true);
  await master.click();
  await expect(master).not.toBeChecked();
  await expect(measure).toBeDisabled();
  await expect(card).toContainText('ReplayGain 当前只限制峰值');
  await master.click();
  await expect(measure).toBeEnabled();
  await expect(measure).toBeChecked();
  await expect(card).toContainText('按播放顺序');
  await measure.click();
  await expect.poll(() => host.config.get('defaultTheme.music.appleLoudness')).toBe(false);
  await expect(master).toBeChecked();
  expect(errors).toEqual([]);
});

test('Apple Music 的空间混音与默认音质分别保存', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = collectPageErrors(page);
  const host = await openOnlineHarness(page, { view: 'settings', apple: 'spatial' });
  const mixes = page.getByRole('tablist', { name: 'Apple Music 空间音频' });
  await expect(mixes.getByRole('tab', { name: '关闭' })).toHaveAttribute('aria-selected', 'true');
  const fallback = host.config.get('defaultTheme.music.quality');
  for (const [name, value] of [
    ['耳机', 'binaural'],
    ['扬声器', 'downmix'],
    ['关闭', 'stereo'],
  ] as const) {
    const option = mixes.getByRole('tab', { name });
    await option.click();
    await expect(option).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => host.config.get('defaultTheme.music.appleMix')).toBe(value);
    expect(host.config.get('defaultTheme.music.quality')).toBe(fallback);
  }
  expect(errors).toEqual([]);
});

test('Apple Music 原生登录、双重认证、设备管理与退出；没装模块时没有这张卡', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = collectPageErrors(page);
  await openOnlineHarness(page, { view: 'settings', apple: 'package' });
  const card = page.locator('[data-account="am"]');
  const signIn = card.getByRole('button', { name: '登录', exact: true });
  await expect(signIn).toBeVisible();
  await expect(page.getByText('Apple Music 空间音频')).toHaveCount(0);

  // 错误密码与设备满额报错均留在登录框内（同时核对深浅两档无报错）
  await signIn.click();
  const loginDialog = page.getByRole('dialog', { name: '登录 Apple Music' });
  await expect(loginDialog).toContainText('上限 10 台');
  await loginDialog.getByLabel('Apple ID').fill('user@example.com');
  await loginDialog.getByLabel('密码').fill('wrong');
  await loginDialog.getByRole('button', { name: '登录', exact: true }).click();
  await expect(loginDialog).toContainText('Apple ID 或密码无效');
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await loginDialog.getByLabel('密码').fill('limit');
  await loginDialog.getByRole('button', { name: '登录', exact: true }).click();
  await expect(loginDialog).toContainText(
    '已达 Apple 账号的 10 台设备上限，请先在 Apple 账号设置中移除不用的设备',
  );
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });

  // 触发双重认证后，点取消通知后端清理并关闭
  await loginDialog.getByLabel('密码').fill('need2fa');
  await loginDialog.getByRole('button', { name: '登录', exact: true }).click();
  const twoFactorDialog = page.getByRole('dialog', { name: '双重认证' });
  await expect(twoFactorDialog).toBeVisible();
  await twoFactorDialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(twoFactorDialog).toHaveCount(0);
  expect(await onlineLog(page)).toContainEqual({
    kind: 'apple-login-cancel',
    loginId: 'login-1',
  });

  // 再次登录进入双重认证：输错验证码留在当前页，输对后显示已登录
  await signIn.click();
  await loginDialog.getByLabel('Apple ID').fill('user@example.com');
  await loginDialog.getByLabel('密码').fill('need2fa');
  await loginDialog.getByRole('button', { name: '登录', exact: true }).click();
  await expect(twoFactorDialog).toBeVisible();
  await twoFactorDialog.getByLabel('验证码').fill('000000');
  await twoFactorDialog.getByRole('button', { name: '验证', exact: true }).click();
  await expect(twoFactorDialog).toContainText('验证码无效，请重新输入');
  await twoFactorDialog.getByLabel('验证码').fill('123 456');
  await twoFactorDialog.getByRole('button', { name: '验证', exact: true }).click();
  await expect(twoFactorDialog).toHaveCount(0);
  await expect(card).toContainText('已登录 · 已订阅');

  // 打开设备管理：当前锁定设备不可移除，旧设备可确认移除
  await card.getByRole('button', { name: '设备管理', exact: true }).click();
  const slotsDialog = page.getByRole('dialog', { name: 'Apple 授权设备' });
  await expect(slotsDialog).toContainText('已占用 2 / 10 个设备名额');
  const currentRow = slotsDialog.locator('[data-apple-slot="GUID-CURRENT"]');
  await expect(currentRow).toContainText('当前设备');
  const currentRemove = currentRow.getByRole('button', { name: '移除', exact: true });
  await expect(currentRemove).toHaveAttribute('aria-disabled', 'true');
  await currentRemove.hover();
  await expect(page.getByRole('tooltip')).toHaveText('锁定期内不可移除，剩余 30 天');
  const oldRow = slotsDialog.locator('[data-apple-slot="GUID-OLD"]');
  await oldRow.getByRole('button', { name: '移除', exact: true }).click();
  await expect(oldRow.getByRole('button', { name: '取消', exact: true })).toBeFocused();
  await oldRow.getByRole('button', { name: '确认移除', exact: true }).click();
  await expect(slotsDialog).toContainText('已占用 1 / 10 个设备名额');
  await expect(oldRow).toHaveCount(0);
  await slotsDialog.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(slotsDialog).toHaveCount(0);

  // 退出登录：破坏性确认焦点默认落在取消键
  await card.getByRole('button', { name: '退出登录', exact: true }).click();
  const signOutDialog = page.getByRole('alertdialog', { name: '退出 Apple Music 账号？' });
  await expect(signOutDialog.getByRole('button', { name: '取消', exact: true })).toBeFocused();
  await signOutDialog.getByRole('button', { name: '退出登录', exact: true }).click();
  await expect(signIn).toBeVisible();

  // 没装模块时没有这张卡
  await page.goto('/?view=settings');
  await expect(account(page)).toBeVisible();
  await expect(card).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('只装了 Apple Music 模块时设置里照样有「在线音乐」，里面只有它的账号；什么都没装时没有这一页', async ({
  page,
}) => {
  const errors = collectPageErrors(page);
  await page.addInitScript(() => {
    // 缺省的「常规」要用试验页没有的服务
    localStorage.setItem('default-theme.settings-section.v1', 'shortcuts');
    // 上次读到的是没有来源
    localStorage.setItem('default-theme.music-sources.v1', 'off');
  });
  const bare = { view: 'settings-page', ncm: 'missing', sources: 'none' };
  await openOnlineHarness(page, bare);
  const music = page.getByRole('button', { name: '在线音乐', exact: true });
  await expect(page.getByRole('button', { name: '快捷键', exact: true })).toBeVisible();
  await expect(music).toHaveCount(0);

  await page.goto(`/?${new URLSearchParams({ ...bare, apple: 'package' }).toString()}`);
  await music.click();
  const cards = page.locator('[data-account]');
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText('Apple Music 账号');
  expect(errors).toEqual([]);
});

test('模块卡：有新版本时给「更新」，下载后写明重启生效', async ({ page }) => {
  await openOnlineHarness(page, { view: 'components', update: 'available' });
  await expect(components(page)).toContainText('已安装 1 个，1 个可更新');
  await expand(components(page));
  const ncm = componentRow(page, '网易云音乐');
  await expect(ncm).toContainText('已安装 · 4.41.1');
  await expect(ncm).toContainText('可更新至 4.42.0');
  await expect(ncm.getByRole('button', { name: '卸载 网易云音乐' })).toBeVisible();
  await ncm.getByRole('button', { name: '更新 网易云音乐' }).click();
  await expect(ncm).toContainText('4.42.0 已下载，重启 foobar2000 后生效');
  await expect(ncm.getByRole('button', { name: '更新 网易云音乐' })).toHaveCount(0);
  await expect(components(page)).not.toContainText('可更新');
});

test('模块卡：新版本加载不了时写明仍在用旧版本，可以重试', async ({ page }) => {
  await openOnlineHarness(page, { view: 'components', update: 'load' });
  await expand(components(page));
  const ncm = componentRow(page, '网易云音乐');
  await expect(ncm).toContainText('已安装 · 4.41.1');
  await expect(ncm).toContainText('新版本无法加载，仍在使用旧版本');
  await ncm.getByRole('button', { name: '重试 网易云音乐' }).click();
  await expect(ncm).toContainText('4.42.0 已下载，重启 foobar2000 后生效');
});

test('模块卡：唯一的版本加载不了时写明原因，可以重试或卸载', async ({ page }) => {
  await openOnlineHarness(page, { view: 'components', ncm: 'broken' });
  await expand(components(page));
  const ncm = componentRow(page, '网易云音乐');
  await expect(ncm).toContainText('模块无法加载');
  await expect(ncm).not.toContainText('已安装');
  await expect(ncm.getByRole('button', { name: '卸载 网易云音乐' })).toBeVisible();
  await ncm.getByRole('button', { name: '重试 网易云音乐' }).click();
  await expect(ncm).toContainText('已安装');
  await expect(ncm).not.toContainText('模块无法加载');
});
