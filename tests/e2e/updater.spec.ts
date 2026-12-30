import { expect, test, type Page } from '@playwright/test';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { sha256 } from '../../scripts/release/artifacts.mjs';
import { candidateOf, nextRootPayload, releaseManifest } from '../../scripts/release/manifests.mjs';
import { publicSpki, signEnvelope } from '../../scripts/release/signing.mjs';
import { zipEntries } from '../../scripts/release/zip.mjs';
import { installPageHost } from '../fixtures/pageHost.ts';
import { TEMPLATE_DIRECTORY, answerTemplateDisk } from '../fixtures/templateDisk.ts';
import { NIGHTLY_ROOT_URL, ROOT_URL, type PublishedKey } from '../../src/update/contract.ts';
import { CURRENT_VERSION, NEXT_VERSION } from '../fixtures/themeVersion.ts';

const CHANGELOG = textLog();
function textLog() {
  return JSON.stringify({
    format: 1,
    entries: [
      {
        version: NEXT_VERSION,
        date: '2026-10-04',
        notes: {
          en: {
            title: 'Updates, your way',
            summary: 'Choose how updates reach you.',
            items: [
              {
                icon: 'update',
                title: 'Update modes',
                text: 'Off, notify, or install automatically.',
              },
            ],
            fixes: Array.from({ length: 35 }, (_, index) => `Fixed item ${index + 1}`),
          },
        },
      },
      {
        version: CURRENT_VERSION,
        notes: {
          'zh-CN': { title: '首个版本', summary: '本机自带的更新内容。' },
          en: { title: 'First version', summary: 'Bundled release notes.' },
        },
      },
    ],
  });
}

// 打包前的更新器在真实 Chromium 里跑一轮：根清单由 Node 用发版脚本签名，前端包由发版脚本打包，
// 验签、解压、哈希与 base64 往返都在浏览器里做；宿主替身只负责网络应答和内存里的模板目录

test.use({ screenshot: 'off' });

/** 前端描述的校验值对不上，本地服务准备失败。把 installed.json 改回没有描述，重试后整项消失 */
async function mountBackendFailure(page: Page, view: 'settings' | 'onboarding') {
  const host = await installPageHost(page);
  host.config.set('defaultTheme.update.mode', 'off');
  host.config.set('defaultTheme.changelog.seen', CURRENT_VERSION);
  const disk = answerTemplateDisk(host, {
    [`fe/${CURRENT_VERSION}/installed.json`]: JSON.stringify({
      files: { 'backend.json': 'a'.repeat(64) },
    }),
    [`fe/${CURRENT_VERSION}/backend.json`]: '{}',
  });
  await page.route('**/backend-ui-probe', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><html lang="zh-CN"><title>本地服务</title></html>',
    }),
  );
  await page.goto('/backend-ui-probe');
  await page.evaluate(
    async ({ startup, view }) => {
      const { mountChangelogPage }: typeof import('../fixtures/ChangelogPage.tsx') = await import(
        `${location.origin}/tests/fixtures/ChangelogPage.tsx`
      );
      mountChangelogPage([], startup, view);
    },
    { startup: STARTUP, view },
  );
  return disk;
}

test('引导的第 4 步显示本地服务状态，失败时可重试；没连上时在线音乐模块写明在等，恢复后两张卡都消失', async ({
  page,
}) => {
  const disk = await mountBackendFailure(page, 'onboarding');
  await expect(page.getByText('本地服务', { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('本地服务未就绪', { exact: true }).first()).toBeVisible();
  const modules = page.locator('[data-settings-expander]').filter({ hasText: '在线音乐模块' });
  await expect(modules).toContainText('等待本地服务就绪');
  disk.write(`fe/${CURRENT_VERSION}/installed.json`, JSON.stringify({ files: {} }));
  await page.getByRole('button', { name: '重试本地服务', exact: true }).click();
  await expect(page.getByText('本地服务', { exact: true })).toHaveCount(0);
  await expect(modules).toHaveCount(0);
});

for (const colorScheme of ['light', 'dark'] as const)
  test(`本地服务失败显示诊断与重试，恢复后移除提醒（${colorScheme}）`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    const disk = await mountBackendFailure(page, 'settings');
    await page.locator('[data-settings-toggle]').click();
    await expect(page.getByText('本地服务未就绪', { exact: true }).first()).toBeVisible();
    await page.getByText('诊断详情', { exact: true }).click();
    await expect(page.getByText('后端描述校验失败', { exact: true })).toBeVisible();
    disk.write(`fe/${CURRENT_VERSION}/installed.json`, JSON.stringify({ files: {} }));
    await page.getByRole('button', { name: '重试本地服务', exact: true }).click();
    await expect(page.getByText('本地服务未就绪', { exact: true })).toHaveCount(0);
  });

const CURRENT = { v: CURRENT_VERSION, dir: CURRENT_VERSION };
const STARTUP = {
  directory: TEMPLATE_DIRECTORY,
  installId: '11111111-1111-4111-8111-111111111111',
  session: {
    schema: 1,
    sessionId: '22222222-2222-4222-8222-222222222222',
    version: CURRENT,
    loader: 1,
    skipped: [],
  },
  plugin: '2.0.0',
} as const;
const text = (value: string) => new TextEncoder().encode(value);
const RESUME = 'state/update-resume.json';

/** 一个近似真实大小的前端：入口、几十万字节的脚本与一份二进制资源 */
function frontendFiles() {
  const script = Array.from({ length: 6000 }, (_, index) => `export const v${index} = ${index};`);
  const binary = new Uint8Array(70_000).map((_, index) => (index * 7919) % 256);
  return [
    { path: 'index.html', bytes: text('<!doctype html><title>主题 ${NEXT_VERSION}</title>') },
    { path: 'loader.html', bytes: text('<!doctype html>') },
    { path: 'assets/App.js', bytes: text(script.join('\n')) },
    { path: 'assets/cover.bin', bytes: binary },
  ];
}

async function publish(
  options: {
    tamper?: 'size' | 'hash';
    der?: boolean;
    version?: string;
    root?: string;
    /** 另列一个要先换组件才能装的更高版本 */
    beyond?: string;
  } = {},
) {
  const version = options.version ?? NEXT_VERSION;
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const files = frontendFiles();
  const zip = zipEntries(files);
  const release = releaseManifest({
    version,
    upgradeFrom: '>=0.1.0',
    plugin: '2.0.0',
    loader: 1,
    notes: { 'zh-CN': '浏览器验证' },
    zip: { size: zip.length, sha256: sha256(zip) },
  });
  const releaseBytes = text(JSON.stringify(release));
  const changelog = text(CHANGELOG);
  const frontendZip = `fe-${version}.zip`;
  const changelogUrl = release.components.frontend.url.replace(frontendZip, 'changelog.json');
  let payload = nextRootPayload(null, candidateOf(release, sha256(releaseBytes)), {
    url: changelogUrl,
    size: changelog.length,
    sha256: sha256(changelog),
  });
  if (options.beyond) {
    const root = JSON.parse(payload);
    const [candidate] = root.channels.stable;
    const requires = { foo_ui_webview2: '>=9.0.0' };
    root.channels.stable.unshift({ ...candidate, version: options.beyond, requires });
    payload = JSON.stringify(root);
  }
  const manifest = options.der
    ? JSON.stringify({
        payload,
        signatures: [
          { keyId: 'k1', sig: sign('sha256', Buffer.from(payload), privateKey).toString('base64') },
        ],
      })
    : await signEnvelope(payload, [{ keyId: 'k1', privateKeyPem: pem }]);
  const served = options.tamper === 'size' ? zipEntries(files.slice(0, 3)) : zip.slice();
  if (options.tamper === 'hash') served[0] = (served[0] ?? 0) ^ 1;
  const routes = new Map<string, Uint8Array>([
    [options.root ?? ROOT_URL, text(manifest)],
    [release.components.frontend.url.replace(frontendZip, 'release.json'), releaseBytes],
    [release.components.frontend.url, served],
    [changelogUrl, changelog],
  ]);
  return { files, routes, keys: [{ keyId: 'k1', spki: publicSpki(pem) }] };
}

async function run(
  page: Page,
  published: Pick<Awaited<ReturnType<typeof publish>>, 'routes' | 'keys'>,
  action: 'check' | 'install' | 'view' = 'install',
  seen = CURRENT_VERSION,
  locale?: { host: string; selected: string },
  nightly?: { current: string; keys: readonly PublishedKey[] },
  files: Readonly<Record<string, string>> = {},
  /** 打开页面之前改宿主的应答 */
  prepare: (host: Awaited<ReturnType<typeof installPageHost>>) => void = () => {},
) {
  const current = nightly ? { v: nightly.current, dir: nightly.current } : CURRENT;
  const startup = { ...STARTUP, session: { ...STARTUP.session, version: current } };
  page.on('pageerror', (error) => console.error(error.message));
  const host = await installPageHost(page);
  host.config.set('defaultTheme.update.mode', action === 'check' ? 'notify' : 'off');
  host.config.set('defaultTheme.changelog.seen', seen);
  if (locale) {
    host.config.set('defaultTheme.locale', locale.selected);
    host.answer('system.getLocale', () => ({
      success: true,
      locale: locale.host,
      language: '',
      country: '',
    }));
  }
  const disk = answerTemplateDisk(host, {
    'current.json': JSON.stringify({ schema: 1, frontend: { version: current } }),
    [`fe/${current.dir}/installed.json`]: JSON.stringify({
      schema: 1,
      version: current.v,
      files: { 'index.html': 'f'.repeat(64) },
    }),
    [`fe/${current.dir}/changelog.json`]: CHANGELOG,
    ...files,
  });
  prepare(host);
  host.answer('http.get', (params) => {
    const body = published.routes.get(String(params['url']));
    return body
      ? {
          success: true,
          status: 200,
          headers: {},
          body: Buffer.from(body).toString('base64'),
          responseType: 'base64',
        }
      : { success: true, status: 404, headers: {}, body: '', responseType: 'base64' };
  });
  await page.route('**/updater-probe', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><html lang="zh-CN"><title>更新器验证</title></html>',
    }),
  );
  await page.goto('/updater-probe');
  const status = await page.evaluate(
    async ({ keys, startup, action, nightlyKeys }) => {
      if (action === 'view') {
        const { mountChangelogPage }: typeof import('../fixtures/ChangelogPage.tsx') = await import(
          `${location.origin}/tests/fixtures/ChangelogPage.tsx`
        );
        mountChangelogPage(keys, startup, 'settings', nightlyKeys);
        return null;
      }
      const { runUpdaterProbe }: typeof import('../fixtures/updaterProbe.ts') = await import(
        `${location.origin}/tests/fixtures/updaterProbe.ts`
      );
      return runUpdaterProbe(keys, startup, action);
    },
    { keys: published.keys, startup, action, nightlyKeys: nightly?.keys },
  );
  if (action === 'view' && seen === CURRENT.v && !files[RESUME])
    await page.locator('[data-settings-toggle]').click();
  return { status, disk, host };
}

test('签名、解压与哈希在浏览器里通过，新版本装进新目录并写成 pending', async ({ page }) => {
  const published = await publish();
  const { status, disk } = await run(page, published);
  expect(status).toMatchObject({
    phase: 'ready',
    version: NEXT_VERSION,
    notes: { 'zh-CN': '浏览器验证' },
  });
  const pointer = JSON.parse(disk.text('current.json') ?? '{}');
  expect(pointer.frontend.version).toEqual(CURRENT);
  const dir = pointer.frontend.pending.dir;
  expect(dir).toMatch(/^[0-9.]+_[a-z0-9]{6}$/);
  expect(dir.split('_')[0]).toBe(NEXT_VERSION);
  for (const file of published.files)
    expect(
      createHash('sha256')
        .update(disk.files.get(`fe/${dir}/${file.path}`) ?? '')
        .digest('hex'),
    ).toBe(sha256(file.bytes));
  const marker = JSON.parse(disk.text(`fe/${dir}/installed.json`) ?? '{}');
  expect(Object.keys(marker.files)).toHaveLength(published.files.length);
  expect(disk.atomic.get(`fe/${dir}/installed.json`)).toBe(true);
  expect(JSON.parse(disk.text('state/update-state.json') ?? '{}').trust.roots['1'].serial).toBe(1);
});

for (const tamper of ['size', 'hash'] as const)
  test(`前端包${tamper === 'size' ? '大小不符' : '同长度篡改'}时不写安装标记与指针`, async ({
    page,
  }) => {
    const { status, disk } = await run(page, await publish({ tamper }));
    expect(status).toMatchObject({ phase: 'idle', failure: tamper });
    expect(JSON.parse(disk.text('current.json') ?? '{}').frontend.pending).toBeUndefined();
    expect([...disk.files.keys()].filter((path) => path.startsWith(`fe/${NEXT_VERSION}`))).toEqual(
      [],
    );
  });

test('Node 默认的 DER 格式签名在浏览器里验不过', async ({ page }) => {
  const { status, host } = await run(page, await publish({ der: true }));
  expect(status).toMatchObject({ phase: 'idle', failure: 'unverified' });
  expect(host.callsTo('http.get').map((params) => params['url'])).toEqual([ROOT_URL]);
});

test('仅通知检查不安装，主动下载后才提交 pending @smoke', async ({ page }) => {
  const published = await publish();
  const { status, disk, host } = await run(page, published, 'check');
  expect(status).toMatchObject({ phase: 'available', version: NEXT_VERSION });
  expect(JSON.parse(disk.text('current.json') ?? '{}').frontend.pending).toBeUndefined();
  expect(
    host
      .callsTo('http.get')
      .map((params) => params['url'])
      .some((url) => String(url).endsWith('.zip')),
  ).toBe(false);
  const installed = await page.evaluate(
    async ({ keys, startup }) => {
      const { runUpdaterProbe }: typeof import('../fixtures/updaterProbe.ts') = await import(
        `${location.origin}/tests/fixtures/updaterProbe.ts`
      );
      return runUpdaterProbe(keys, startup, 'install');
    },
    { keys: published.keys, startup: STARTUP },
  );
  expect(installed).toMatchObject({ phase: 'ready', version: NEXT_VERSION });
  expect(JSON.parse(disk.text('current.json') ?? '{}').frontend.pending.v).toBe(NEXT_VERSION);
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`${colorScheme} 更新内容可切换、滚动、安装，尺寸固定且关闭档不进消息中心`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    const { host, disk } = await run(page, await publish(), 'view');
    await page.getByRole('button', { name: '查看', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Updates, your way' })).toBeVisible();
    await expect(dialog.getByText('以 en 显示')).toBeVisible();
    await expect(page.locator('[data-info-kind="updateAvailable"]')).toHaveCount(0);
    const before = await dialog.boundingBox();
    const panel = dialog.getByRole('tabpanel');
    const contentBefore = await panel.boundingBox();
    await panel.evaluate((element) => {
      element.scrollTop = 200;
    });
    await dialog.getByRole('tab', { name: CURRENT_VERSION }).click();
    await expect(dialog.getByRole('heading', { name: '首个版本' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: '下载并安装' })).toHaveCount(0);
    expect(await panel.evaluate((element) => element.scrollTop)).toBe(0);
    const after = await dialog.boundingBox();
    expect(after?.width).toBe(before?.width);
    expect(after?.height).toBe(before?.height);
    expect((await panel.boundingBox())?.height).toBe(contentBefore?.height);
    await dialog.getByRole('tab', { name: NEXT_VERSION }).click();
    await dialog.getByRole('button', { name: '下载并安装' }).click();
    await expect(dialog.getByRole('button', { name: '立即重启' })).toBeVisible();
    expect(JSON.parse(disk.text('current.json') ?? '{}').frontend.pending.v).toBe(NEXT_VERSION);
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();
    const trigger = page.locator('[data-info-center-trigger]');
    await expect(trigger).toHaveAccessibleName(
      new RegExp(`^主题 ${NEXT_VERSION} 已下载，重启 foobar2000 后生效`),
    );
    await expect(page.locator('[data-info-level="update"]')).toHaveCount(1);
    expect(host.config.get('defaultTheme.update.mode')).toBe('off');
  });
}

test('自由排版的正文：图片核对后显示、取不到时不占位置，按钮关窗后跳转，没有的目标不可用', async ({
  page,
}) => {
  const image = readFileSync('.github/assets/whatsnew/0.5.0/song.webp');
  const picture = (name: string) => ({
    url: `https://example.com/changelog-images/${name}.webp`,
    size: image.length,
    sha256: sha256(image),
    width: 960,
    height: 540,
  });
  const published = await publish();
  published.routes.delete(ROOT_URL);
  published.routes.set(picture('one').url, image);
  const body = [
    { type: 'heading', level: 2, children: ['单曲页'] },
    { type: 'image', image: { alt: '声谱图', light: picture('one') } },
    { type: 'image', image: { alt: '缺图', light: { ...picture('two'), sha256: '0'.repeat(64) } } },
    {
      type: 'actions',
      buttons: [
        { label: '以后的功能', to: 'theme:settings/general#settings.future' },
        { label: '打开备份', to: 'theme:settings/general#settings.backup' },
      ],
    },
    {
      type: 'details',
      title: '改进',
      children: [{ type: 'list', items: [[{ type: 'paragraph', children: ['折叠的一条'] }]] }],
    },
  ];
  const log = JSON.stringify({
    format: 1,
    entries: [
      { version: CURRENT_VERSION, notes: { 'zh-CN': { title: '新样式', summary: '摘要', body } } },
    ],
  });
  await run(page, published, 'view', CURRENT_VERSION, undefined, undefined, {
    [`fe/${CURRENT.dir}/changelog.json`]: log,
  });
  await page.getByRole('button', { name: '查看', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('img', { name: '声谱图' })).toBeVisible();
  await expect(dialog.getByRole('img')).toHaveCount(1);
  await expect(dialog.getByText('折叠的一条')).toBeHidden();
  await dialog.getByText('改进').click();
  await expect(dialog.getByText('折叠的一条')).toBeVisible();
  await expect(dialog.getByRole('button', { name: '以后的功能' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await dialog.getByRole('button', { name: '打开备份' }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.locator('html')).toHaveAttribute(
    'data-opened-link',
    'theme:settings/general#settings.backup',
  );
});

test('窄窗口下离线仍能看本机日志，不显示安装按钮或版本徽标', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  const published = await publish();
  published.routes.delete(ROOT_URL);
  await run(page, published, 'view');
  await page.getByRole('button', { name: '查看', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: '首个版本' })).toBeVisible();
  await expect(dialog.getByText('未能刷新更新内容')).toBeVisible();
  await expect(dialog.getByRole('button', { name: '下载并安装' })).toHaveCount(0);
  await expect(dialog.getByText('当前版本', { exact: true })).toHaveCount(0);
  await expect.poll(async () => (await dialog.boundingBox())?.width).toBeLessThanOrEqual(328);
  await expect.poll(async () => (await dialog.boundingBox())?.height).toBeLessThanOrEqual(592);
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(dialog).not.toBeVisible();
});

test('升级首次展示只用本机日志，关闭后重开页面不再自动弹出', async ({ page }) => {
  const { host } = await run(page, await publish(), 'view', '0.0.9');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: '首个版本' })).toBeVisible();
  await expect.poll(() => host.config.get('defaultTheme.changelog.seen')).toBe(CURRENT_VERSION);
  expect(host.callsTo('http.get')).toEqual([]);
  await dialog.getByRole('button', { name: '关闭' }).click();
  await page.reload();
  await page.evaluate(
    async ({ keys, startup }) => {
      const { mountChangelogPage }: typeof import('../fixtures/ChangelogPage.tsx') = await import(
        `${location.origin}/tests/fixtures/ChangelogPage.tsx`
      );
      mountChangelogPage(keys, startup);
    },
    { keys: [], startup: STARTUP },
  );
  await page.locator('[data-settings-toggle]').click();
  await expect(page.getByRole('button', { name: '查看', exact: true })).toBeVisible();
  await expect(dialog).not.toBeVisible();
  expect(host.callsTo('http.get')).toEqual([]);
});

test('提醒档的消息中心展示日志标题，查看后关闭消息中心并打开日志', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const { host } = await run(page, await publish(), 'view');
  await page.getByRole('combobox', { name: '更新方式' }).click();
  await page.getByRole('option', { name: /仅提醒/ }).click();
  await expect.poll(() => host.config.get('defaultTheme.update.mode')).toBe('notify');
  await page.getByRole('button', { name: '检查更新 主题更新', exact: true }).click();
  const trigger = page.locator('[data-info-center-trigger]');
  await expect(trigger).toHaveAccessibleName(new RegExp(`^主题有新版本：${NEXT_VERSION}`));
  await expect(page.locator('[data-info-level="update"]')).toHaveCount(1);
  await trigger.click();
  const notice = page.locator('[data-info-kind="updateAvailable"]');
  await expect(notice).toContainText('Updates, your way');
  await expect(notice.getByRole('button', { name: '下载并安装' })).toBeVisible();
  await notice.getByRole('button', { name: '查看更新内容' }).click();
  await expect(page.locator('[data-info-center]')).not.toBeVisible();
  await expect(
    page.getByRole('dialog').getByRole('heading', { name: 'Updates, your way' }),
  ).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: '关闭' }).click();
  await page.getByRole('combobox', { name: '更新方式' }).click();
  await page.getByRole('option', { name: /^手动检查/ }).click();
  await expect.poll(() => host.config.get('defaultTheme.update.mode')).toBe('off');
  await expect(page.locator('[data-info-center-trigger]')).not.toBeVisible();
});

test('换到每日构建再换回正式版：选了渠道就备好那边的版本，只差重启', async ({ page }) => {
  const series = CURRENT_VERSION.split('.', 2).join('.');
  const newer = `${series}.2026123101`;
  const stable = await publish({ version: CURRENT_VERSION });
  const nightly = await publish({ version: newer, root: NIGHTLY_ROOT_URL });
  const { disk } = await run(
    page,
    { routes: new Map([...stable.routes, ...nightly.routes]), keys: stable.keys },
    'view',
    CURRENT_VERSION,
    undefined,
    { current: `${series}.2026123001`, keys: nightly.keys },
  );
  const pending = () => JSON.parse(disk.text('current.json') ?? '{}').frontend.pending?.v;
  const channel = page.getByRole('combobox', { name: '更新渠道' });
  await channel.click();
  await page.getByRole('option', { name: /每日构建/ }).click();
  await expect(page.getByText(`${newer} 已下载，重启 foobar2000 后生效`)).toBeVisible();
  expect(pending()).toBe(newer);

  await channel.click();
  await page.getByRole('option', { name: '正式版' }).click();
  await expect(page.getByText(`${CURRENT_VERSION} 已下载，重启 foobar2000 后生效`)).toBeVisible();
  await expect(page.getByRole('button', { name: /^立即重启/ })).toBeVisible();
  expect(pending()).toBe(CURRENT_VERSION);
});

for (const locale of [
  { host: 'en-US', selected: 'zh-CN', view: '查看', title: '首个版本' },
  { host: 'zh-CN', selected: 'en', view: 'View', title: 'First version' },
]) {
  test(`宿主为 ${locale.host} 时日志跟随手动选择的 ${locale.selected}`, async ({ page }) => {
    await run(page, await publish(), 'view', CURRENT_VERSION, locale);
    await page.getByRole('button', { name: locale.view, exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('tab', { name: CURRENT_VERSION }).click();
    await expect(dialog.getByRole('heading', { name: locale.title, exact: true })).toBeVisible();
    await expect(dialog.getByRole('tabpanel')).toHaveAttribute('lang', locale.selected);
  });
}

const BEYOND = '9.0.0';

test('更新要重启几次时先征得同意：取消不重启，确认后重启并记下进度', async ({ page }) => {
  const { disk, host } = await run(page, await publish({ beyond: BEYOND }), 'view');
  host.answer('misc.restart', () => ({ success: true }));
  await page.getByRole('button', { name: /^检查更新/ }).click();
  await page.getByRole('button', { name: /^下载并安装/ }).click();
  const restart = page.getByRole('button', { name: /^立即重启/ });
  await restart.click();
  const dialog = page.getByRole('alertdialog', { name: `更新至 ${BEYOND}？` });
  await expect(dialog.getByRole('button', { name: '取消', exact: true })).toBeFocused();
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('未能重启 foobar2000')).toHaveCount(0);
  expect(host.callsTo('misc.restart')).toEqual([]);
  expect(disk.text(RESUME)).toBeUndefined();

  await restart.click();
  await dialog.getByRole('button', { name: '重启并更新' }).click();
  await expect.poll(() => host.callsTo('misc.restart').length).toBe(1);
  expect(JSON.parse(disk.text(RESUME) ?? '{}')).toMatchObject({ target: BEYOND, restarts: 0 });
});

test('重启后接着更新时盖住窗口：只留最小化，Esc 关不掉，「稍后继续」后恢复且不自动重启', async ({
  page,
}) => {
  const published = await publish();
  const zip = [...published.routes].find(([url]) => url.endsWith('.zip'))?.[1];
  if (!zip) throw new Error('没有前端包');
  const { host, disk } = await run(
    page,
    published,
    'view',
    CURRENT_VERSION,
    undefined,
    undefined,
    {
      [RESUME]: JSON.stringify({
        schema: 1,
        theme: '0.0.1',
        plugin: '2.0.0',
        target: NEXT_VERSION,
        restarts: 0,
        done: [],
        last: false,
      }),
    },
    (host) => {
      host.answer('http.fetch', () => ({ success: true, requestId: 'zip' }));
    },
  );
  const half = Math.floor(zip.length / 2);
  const chunk = (seq: number, bytes: Uint8Array) =>
    host.emit('http:fetchChunk', {
      requestId: 'zip',
      seq,
      data: Buffer.from(bytes).toString('base64'),
    });
  await expect.poll(() => host.callsTo('http.fetch').length).toBe(1);
  await host.emit('http:fetchHead', {
    requestId: 'zip',
    status: 200,
    headers: {},
    url: 'https://example.com/fe.zip',
    redirected: false,
    protocol: 'h2',
  });
  await chunk(0, zip.slice(0, half));
  const overlay = page.getByRole('dialog', { name: `正在更新至 ${NEXT_VERSION}` });
  await expect(overlay.locator('[aria-current="step"]')).toContainText(`下载主题 ${NEXT_VERSION}`);
  await expect(overlay.locator('[data-state="done"]')).toHaveText('检查更新');
  await expect(overlay.locator('[aria-current="step"]')).toContainText(/\d\.\d \/ \d\.\d MB/);
  await expect(page.getByRole('button', { name: '关闭', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '最大化', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(overlay).toBeVisible();
  await overlay.getByRole('button', { name: '最小化' }).click();
  await expect.poll(() => host.callsTo('window.minimize').length).toBe(1);

  await overlay.getByRole('button', { name: '稍后继续' }).click();
  await expect(overlay).toHaveCount(0);
  await expect(page.getByRole('button', { name: '关闭', exact: true })).toBeVisible();
  // 遮罩撤掉后，设置页与更新内容窗口接着写同一份下载量
  const amount = new RegExp(
    `^正在下载 ${NEXT_VERSION.replaceAll('.', '\\.')}：\\d\\.\\d / \\d\\.\\d MB$`,
  );
  await expect(page.getByText(amount)).toBeVisible();
  await page.locator('[data-settings-toggle]').click();
  await page.getByRole('button', { name: '查看', exact: true }).click();
  const log = page.getByRole('dialog');
  await expect(log.getByText(amount)).toBeVisible();
  await chunk(1, zip.slice(half));
  await host.emit('http:fetchEnd', { requestId: 'zip', success: true, bytes: zip.length });
  await expect(log.getByText(amount)).toHaveCount(0);
  await log.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(page.getByRole('button', { name: /^立即重启/ })).toBeVisible();
  expect(host.callsTo('misc.restart')).toEqual([]);
  expect(disk.text(RESUME)).toBeUndefined();
});
