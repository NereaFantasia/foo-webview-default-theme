import { expect, test, type Locator, type Page } from '@playwright/test';
import { albumsAnswer } from '../fixtures/albumLibrary.ts';
import { hostFailure } from '../fixtures/hostAnswers.ts';
import { albumRow, albumTrackRow } from '../fixtures/libraryRows.ts';
import { collectPageErrors, installPageHost, type PageHost } from '../fixtures/pageHost.ts';

// 补全专辑信息：单张在对话框里核对 MusicBrainz 的结果，批量在一页里查找、写入。浏览器测试里没有本地后端，
// 两个平台都查不了，正好核对它们不影响其余来源

const ALBUM = albumRow('Milky Wink', 'FELT', { trackCount: 3 });
const TITLES = ['Sky Gate', 'Comes around', 'All This Time'];
const TRACKS = TITLES.map((title, at) =>
  albumTrackRow('Milky Wink', 'FELT', title, { trackNumber: at + 1, duration: 200 }),
);
const RELEASE = {
  id: '2065d3a8-4062-4c55-b830-c4126f3f3cac',
  title: 'Milky Wink',
  'artist-credit': [{ name: 'FELT' }],
  date: '2010-09-19',
  'track-count': 3,
  'label-info': [{ 'catalog-number': 'FELT-001', label: { name: 'FELT' } }],
  media: [
    {
      position: 1,
      tracks: TITLES.map((title, at) => ({ title, position: at + 1, length: 200_000 })),
    },
  ],
};

type Tags = Record<string, string | string[]>;
let files: Map<string, Tags>;
let errors: string[] = [];

function serveTags(host: PageHost): void {
  files = new Map(
    TRACKS.map((track, at) => [
      track.path,
      { TITLE: track.title, 'ALBUM ARTIST': 'FELT', TRACKNUMBER: String(at + 1) },
    ]),
  );
  host.answer('metadata.readRaw', (params) => ({
    success: true,
    path: '',
    source: 'file',
    tags: files.get(String(params['path'])) ?? {},
    info: { duration: 200, bitrate: 900, sampleRate: 44100, channels: 2, codec: 'FLAC' },
  }));
  host.answer('metadata.write', (params) => {
    const path = String(params['path']);
    const next = { ...files.get(path) };
    for (const [name, value] of Object.entries(Object(params['tags']) as Record<string, unknown>)) {
      if (Array.isArray(value)) next[name] = value.map(String);
      else delete next[name];
    }
    files.set(path, next);
    void host.emit('metadata:writeComplete', {
      operation: 'write',
      path,
      subsong: 0,
      code: 0,
      success: true,
      status: 'success',
    });
    return { success: true, path, note: '', dispatched: true };
  });
}

async function open(page: Page, release: object = RELEASE): Promise<PageHost> {
  errors = collectPageErrors(page);
  const host = await installPageHost(page, {
    answers: { library: { getAlbums: albumsAnswer([ALBUM]) } },
  });
  host.answer('library.getAlbumTracks', {
    success: true,
    album: ALBUM.name,
    albumArtist: ALBUM.albumArtist,
    tracks: TRACKS,
    items: TRACKS,
    total: TRACKS.length,
  });
  serveTags(host);
  host.answer('http.get', (params) => {
    const url = String(params['url']);
    if (!url.startsWith('https://musicbrainz.org/')) return hostFailure('NETWORK_ERROR');
    const body = url.includes(RELEASE.id) ? release : { releases: [release] };
    return {
      success: true,
      status: 200,
      headers: {},
      body: JSON.stringify(body),
      responseType: 'text',
    };
  });
  // 索引里查缺字段的曲目：标签存在 `files` 里，按查询写的字段名认
  host.answer('library.query', (params) => {
    const names = [...String(params['query']).matchAll(/"([^"]+)" PRESENT/g)].map(
      ([, name]) => name ?? '',
    );
    const tracks = names.length
      ? TRACKS.filter((track) => names.every((name) => !files.get(track.path)?.[name]))
      : [];
    return { success: true, tracks, items: tracks, total: tracks.length };
  });
  await page.goto('/');
  await page.getByRole('button', { name: '专辑', exact: true }).click();
  await expect(page.locator('[data-album-tile]').first()).toBeVisible();
  return host;
}

async function openBatch(page: Page): Promise<Locator> {
  await page.locator('[data-album-more]').click();
  await page.getByRole('menuitem', { name: '补全专辑信息' }).click();
  const batch = page.locator('[data-page="album-batch"]');
  await expect(batch.getByText('1 张专辑缺少信息')).toBeVisible();
  await batch.getByRole('button', { name: '开始查找' }).click();
  return batch;
}

async function openSingle(page: Page): Promise<Locator> {
  await open(page);
  await page.locator('[data-album-tile]').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: '补全专辑信息' }).click();
  return dialogOf(page);
}

const dialogOf = (page: Page) => page.getByRole('dialog', { name: '补全专辑信息' });

test.afterEach(() => expect(errors).toEqual([]));

test('从专辑菜单打开对话框，核对、修改后写入，再从提示里撤销', async ({ page }) => {
  const dialog = await openSingle(page);
  await expect(dialog.getByRole('checkbox', { name: '目录编号 FELT-001' })).toBeChecked();
  await expect(dialog.getByText('全部匹配')).toBeVisible();

  // 厂牌不写，日期改成另一种写法
  await dialog.getByRole('checkbox', { name: '厂牌 FELT' }).uncheck();
  await dialog.getByRole('button', { name: '修改日期' }).click();
  await dialog.getByRole('textbox', { name: '日期' }).fill('2010.09.19');
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('checkbox', { name: '日期 2010.09.19' })).toBeChecked();
  // 改值时按 Esc 只放弃这次修改，不关对话框
  await dialog.getByRole('button', { name: '修改日期' }).click();
  await dialog.getByRole('textbox', { name: '日期' }).fill('1999');
  await page.keyboard.press('Escape');
  await expect(dialog.getByRole('checkbox', { name: '日期 2010.09.19' })).toBeChecked();
  await dialog.getByRole('button', { name: '写入 2 项' }).click();

  await expect(dialog).toBeHidden();
  await expect(page.getByText('已写入 3 个文件', { exact: true }).first()).toBeVisible();
  for (const track of TRACKS)
    expect(files.get(track.path)).toMatchObject({
      TITLE: track.title,
      DATE: ['2010.09.19'],
      CATALOGNUMBER: ['FELT-001'],
    });
  expect(files.get(TRACKS[0]!.path)).not.toHaveProperty('LABEL');

  await page.getByRole('button', { name: '撤销' }).click();
  await expect.poll(() => TRACKS.some((track) => files.get(track.path)?.['DATE'])).toBe(false);
});

test('选择其他专辑：列出结果与匹配的首数，选中后回到对照', async ({ page }) => {
  const dialog = await openSingle(page);
  await dialog.getByRole('button', { name: '选择其他专辑' }).click();
  const result = page.getByRole('button', { name: /Milky Wink.*MusicBrainz/ });
  await expect(result).toContainText('匹配 3 / 3 首');
  await result.click();
  await expect(result).toBeHidden();
  await expect(dialog.getByRole('checkbox', { name: '目录编号 FELT-001' })).toBeChecked();
});

test('批量：从专辑页进，查到的内容填在行里；选定补全内容后写入，再撤销', async ({ page }) => {
  await open(page);
  const batch = await openBatch(page);
  const row = batch.locator('[data-batch-album="Milky Wink"]');
  await expect(row.locator('[data-field="catalog"]')).toHaveText('FELT-001');
  await expect(row.getByRole('checkbox', { name: '写入《Milky Wink》' })).toBeChecked();

  // 分类只收窄列表，「全部」里这一行一直在
  await batch.getByRole('tab', { name: '待核对' }).click();
  await expect(batch.getByText('此分类没有专辑')).toBeVisible();
  await batch.getByRole('tab', { name: '可写入' }).click();
  await expect(row).toBeVisible();
  await batch.getByRole('tab', { name: '全部' }).click();
  await expect(row).toBeVisible();

  await batch.getByRole('button', { name: '补全内容' }).click();
  await page.getByRole('menuitemcheckbox', { name: '厂牌' }).click();
  await page.keyboard.press('Escape');
  await batch.getByRole('button', { name: '写入 1 张专辑' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: '写入', exact: true }).click();
  await expect(batch.getByText('已写入 1 张专辑，共 3 个文件')).toBeVisible();
  await expect(row).toContainText('已写入');
  for (const track of TRACKS) {
    expect(files.get(track.path)).toMatchObject({ CATALOGNUMBER: ['FELT-001'] });
    expect(files.get(track.path)).not.toHaveProperty('LABEL');
  }
  await batch.getByRole('button', { name: '撤销' }).click();
  await expect(batch.getByText('已撤销 1 张专辑，共 3 个文件')).toBeVisible();
  for (const track of TRACKS) expect(files.get(track.path)).not.toHaveProperty('CATALOGNUMBER');
});

test('批量：只对上一部分曲目的要逐张核对，写入后这一行标成已写入', async ({ page }) => {
  const [first, ...rest] = RELEASE.media[0]!.tracks;
  await open(page, {
    ...RELEASE,
    media: [{ position: 1, tracks: [{ ...first, title: 'Else' }, ...rest] }],
  });
  const batch = await openBatch(page);
  await expect(batch.getByText('1 张专辑待核对')).toBeVisible();
  await batch.getByRole('button', { name: '逐张核对' }).click();
  const dialog = dialogOf(page);
  await expect(dialog.getByText('1 首不匹配')).toBeVisible();
  await expect(dialog.getByText('Else')).toBeVisible();
  await dialog.getByRole('checkbox', { name: '目录编号 FELT-001' }).check();
  await dialog.getByRole('button', { name: '写入 1 项' }).click();
  await expect(dialog).toBeHidden();
  await expect(batch.locator('[data-batch-album="Milky Wink"]')).toContainText('已写入');
  await expect(batch.getByText('1 张专辑待核对')).toBeHidden();
});
