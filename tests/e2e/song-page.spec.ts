import { expect, test, type Page } from '@playwright/test';
import { hostFailure, stringParam } from '../fixtures/hostAnswers.ts';
import { onlineLog, openOnlineHarness } from '../fixtures/onlinePage.ts';
import { collectPageErrors, type PageHost } from '../fixtures/pageHost.ts';
import { openSongs, SONG_TRACKS } from '../fixtures/songsPage.ts';
import { answerTrackInfo, INFO_TAGS } from '../fixtures/trackInfoAnswers.ts';

const ADDRESS = 'http://compllege.com/post/1636/2017年コミックマーケット92';
const COMMENT = `C92\n${encodeURI(ADDRESS)}`;
const LYRICS = Array.from({ length: 12 }, (_, at) => `[00:${10 + at * 4}.00]第 ${at + 1} 句`);

const view = (page: Page) => page.locator('[data-page="song"]').last();
const section = (page: Page, name: string) => view(page).locator(`[data-info-section="${name}"]`);

/** 歌曲页里右键 Feather，转到它的单曲页 */
async function openSong(page: Page, configure?: (host: PageHost) => void) {
  const songs = await openSongs(page, {
    configure(host) {
      answerTrackInfo(host);
      host.answer('metadata.read', (params) => ({
        success: true,
        path: stringParam(params, 'path'),
        tags: { ...INFO_TAGS, COMMENT },
        info: { duration: 175, bitrate: 900, sampleRate: 44100, channels: 2, codec: 'FLAC' },
      }));
      host.answer('lyrics.get', {
        success: true,
        path: '',
        available: true,
        lyrics: LYRICS.join('\n'),
        synced: true,
        source: 'embedded',
      });
      host.answer('shell.openExternal', { success: true });
      host.answer('library.getAlbumTracks', (params) => {
        const album = stringParam(params, 'album');
        const tracks = SONG_TRACKS.filter((track) => track.album === album);
        return {
          success: true,
          album,
          albumArtist: '',
          tracks,
          items: tracks,
          total: tracks.length,
        };
      });
      configure?.(host);
    },
  });
  await songs.row('Feather').click({ button: 'right' });
  await page.getByRole('menuitem', { name: '转到单曲', exact: true }).click();
  await expect(view(page).locator('h1')).toHaveText('Feather');
  return songs;
}

test('本地曲目的单曲页：各节取值，歌词先露开头，标签与文件都能操作 @smoke', async ({ page }) => {
  const { host, errors } = await openSong(page);
  await expect(section(page, 'format')).toContainText('立体声');
  await expect(section(page, 'format')).toContainText('64%');
  await expect(section(page, 'listening')).toContainText('播放次数');
  await expect(section(page, 'staff')).toContainText('Jun Seba作曲');
  await expect(section(page, 'file')).toContainText('19.07 MiB');

  const lyrics = section(page, 'lyrics');
  await expect(lyrics).toContainText('第 8 句');
  await expect(lyrics).not.toContainText('第 9 句');
  await lyrics.getByRole('button', { name: '显示完整歌词' }).click();
  await expect(lyrics).toContainText('第 12 句');
  await lyrics.getByRole('button', { name: '收起' }).last().click();
  await expect(lyrics).not.toContainText('第 9 句');

  await section(page, 'comment').getByRole('link').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');

  await section(page, 'file').getByRole('button', { name: '打开所在文件夹' }).click();
  await expect.poll(() => host.callsTo('shell.showInExplorer').length).toBe(1);

  const tags = section(page, 'tags');
  await tags.getByRole('button', { name: /个字段/ }).click();
  const search = tags.getByRole('searchbox', { name: '搜索字段名或值' });
  await search.fill('COMMENT');
  const raw = tags.locator('dl > div');
  await expect(raw).toHaveCount(1);
  await expect(raw).toContainText(encodeURI(ADDRESS));
  await expect(raw.getByRole('link')).toHaveCount(0);
  await raw.locator('dd').getByRole('button').first().click();
  const copied = () => host.callsTo('clipboard.write').at(-1)?.['text'];
  await expect.poll(copied).toBe(COMMENT);
  await section(page, 'file').getByRole('button', { name: '19.07 MiB' }).click();
  await expect.poll(copied).toBe('19.07 MiB');
  await tags.getByRole('button', { name: '从文件重新读取' }).click();
  await expect(tags).toContainText('来源：文件');
  await expect(search).toHaveValue('COMMENT');

  await section(page, 'staff').getByRole('button', { name: 'Jun Seba' }).click();
  await expect(page.locator('[data-page="search"]').last()).toBeVisible();
  expect(errors).toEqual([]);
});

test('编辑标签：离开页面再回来草稿还在，核对后只写改过的字段，可以撤销', async ({ page }) => {
  let file: Record<string, unknown> = { TITLE: 'Feather', GENRE: ['Hip-Hop', 'Jazz'], LABEL: 'HO' };
  const { host, errors } = await openSong(page, (fake) => {
    fake.answer('metadata.readRaw', (params) => ({
      success: true,
      path: stringParam(params, 'path'),
      source: 'file',
      tags: JSON.parse(JSON.stringify(file)),
      info: { duration: 175, bitrate: 900, sampleRate: 44100, channels: 2, codec: 'FLAC' },
    }));
    fake.answer('metadata.write', (params) => {
      const path = stringParam(params, 'path');
      const next = { ...file };
      for (const [name, value] of Object.entries(Object(params['tags']))) {
        if (value === null) delete next[name];
        else next[name] = value;
      }
      file = next;
      setTimeout(() => {
        void fake.emit('metadata:writeComplete', {
          operation: 'write',
          path,
          subsong: 0,
          code: 0,
          success: true,
          status: 'success',
        });
      }, 0);
      return { success: true, path, note: '', dispatched: true };
    });
  });
  const tags = section(page, 'tags');
  await tags.getByRole('button', { name: /个字段/ }).click();
  await tags.getByRole('button', { name: '编辑标签' }).click();
  await tags.getByRole('textbox', { name: 'TITLE' }).fill('Feather (Edit)');
  await tags.getByRole('textbox', { name: 'LABEL' }).fill('');
  await section(page, 'album').getByRole('button', { name: '前往专辑' }).click();
  await expect(page.locator('[data-page="album"]').last()).toBeVisible();
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(tags.getByRole('textbox', { name: 'TITLE' })).toHaveValue('Feather (Edit)');

  // 没填名称就按「添加字段」：展开常用字段，选中的那个加进来并拿到焦点；没填值不算改动
  const add = tags.getByRole('button', { name: '添加字段' });
  await add.click();
  await page.getByRole('option', { name: 'COMPOSER' }).click();
  await expect(tags.getByRole('textbox', { name: 'COMPOSER' })).toBeFocused();
  const field = tags.getByRole('combobox', { name: '字段名' });
  await field.fill('a=b');
  await expect(add).toBeDisabled();
  await expect(tags.getByRole('alert')).toContainText('不能含等号');

  await field.fill('mood');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Calm');
  await page.keyboard.press('Enter');
  const review = page.getByRole('dialog');
  await expect(review.getByRole('row')).toHaveCount(4);
  await review.getByRole('button', { name: '写入文件' }).click();
  await expect(tags).toContainText('标签已写入文件');
  expect(host.callsTo('metadata.write').at(-1)?.['tags']).toEqual({
    TITLE: ['Feather (Edit)'],
    LABEL: null,
    MOOD: ['Calm'],
  });
  await tags.getByRole('button', { name: '撤销' }).click();
  await expect(tags).toContainText('已恢复为写入前的标签');
  expect(file).toEqual({ TITLE: ['Feather'], GENRE: ['Hip-Hop', 'Jazz'], LABEL: ['HO'] });
  expect(errors).toEqual([]);
});

test('同专辑的曲目：点曲名去它的单曲页，双击从那一行起播；后退回到原来的位置', async ({ page }) => {
  const { host, errors } = await openSong(page);
  const album = section(page, 'album');
  await expect(album.getByRole('listitem')).toHaveCount(2);
  await expect(album.locator('li[aria-current]')).toContainText('Feather');
  const scroller = view(page).locator('[data-detail-scroller]');
  // 宿主替身解码不了音频，「声音」一节会撤掉；等页面收完，高度不再变，再记离开时的位置
  await expect(section(page, 'sound')).toHaveCount(0);
  await expect
    .poll(() =>
      scroller.evaluate(async (element) => {
        const before = element.scrollHeight;
        await new Promise((resolve) => setTimeout(resolve, 200));
        return element.scrollHeight === before;
      }),
    )
    .toBe(true);
  await album.scrollIntoViewIfNeeded();
  const top = await scroller.evaluate((element) => element.scrollTop);
  expect(top).toBeGreaterThan(0);

  const other = album.getByRole('listitem').filter({ hasText: 'Luv (sic) Part 3' });
  await other.locator('[data-detail-track-title]').getByText('Luv (sic) Part 3').click();
  await expect(section(page, 'album').locator('li[aria-current]')).toContainText(
    'Luv (sic) Part 3',
  );
  expect(host.callsTo('playlist.playTrack')).toEqual([]);

  await page.getByRole('button', { name: /^后退/ }).click();
  await expect(section(page, 'album').locator('li[aria-current]')).toContainText('Feather');
  await expect
    .poll(() =>
      view(page)
        .locator('[data-detail-scroller]')
        .evaluate((element) => element.scrollTop),
    )
    .toBe(top);
  await section(page, 'album')
    .getByRole('listitem')
    .filter({ hasText: 'Luv (sic) Part 3' })
    .locator('[data-detail-track-line]')
    .dblclick({ position: { x: 6, y: 6 } });
  await expect.poll(() => host.callsTo('playlist.playTrack').length).toBe(1);
  expect(errors).toEqual([]);
});

test('没有歌词、标签与统计的曲目不留空节', async ({ page }) => {
  await openSong(page, (host) => {
    host.answer('metadata.read', (params) => ({
      success: true,
      path: stringParam(params, 'path'),
      tags: {},
      info: { duration: 175, bitrate: 900, sampleRate: 44100, channels: 2, codec: 'FLAC' },
    }));
    host.answer('lyrics.get', { success: true, path: '', available: false });
    host.answer('config.getComponents', { success: true, count: 0, components: [] });
  });
  await expect(section(page, 'format')).toBeVisible();
  for (const name of ['lyrics', 'staff', 'comment', 'versions', 'album'])
    await expect(section(page, name)).toHaveCount(0);
  // 位置就是被测行为：中等宽度时剩下的两节并排，不各占半行
  await page.setViewportSize({ width: 1000, height: 800 });
  const top = async (name: string) => (await section(page, name).boundingBox())?.y;
  await expect.poll(async () => (await top('file')) === (await top('format'))).toBe(true);
});

test('文件已不在时写明，不出各节', async ({ page }) => {
  await openSong(page, (host) => {
    host.answer('library.getTracks', { success: true, tracks: [], missing: ['x'] });
    host.answer('metadata.read', hostFailure('FILE_NOT_FOUND'));
  });
  await expect(view(page).locator('[data-song-notice="missing"]')).toBeVisible();
  await expect(view(page).locator('[data-info-section]')).toHaveCount(0);
});

test('在线曲目的单曲页：来源、热度、百科、相似歌曲与相关歌单，专辑曲目从那一行起播', async ({
  page,
}) => {
  const errors = collectPageErrors(page);
  await openOnlineHarness(page, { category: 'tracks' });
  const goTo = async (title: string) => {
    await page
      .locator('[data-online-track], [data-online-top-track]')
      .filter({ hasText: title })
      .click({ button: 'right' });
    await page.getByRole('menuitem', { name: '转到单曲', exact: true }).click();
    await expect(view(page).locator('h1')).toHaveText(title);
  };
  await goTo('Track 01');
  await expect(view(page).locator('[data-detail-facts]')).toContainText('独立民谣');
  for (const [name, text] of [
    ['source', '网易云'],
    ['sound', '81BPM'],
    ['popularity', '126.3万'],
    ['wiki', '综艺《某某》插曲'],
    ['staff', '钱雷作曲、编曲'],
    ['lyrics', '第二句'],
    ['playlists', '歌单'],
  ] as const)
    await expect(section(page, name)).toContainText(text);

  await section(page, 'album')
    .getByRole('listitem')
    .nth(1)
    .dblclick({ position: { x: 6, y: 6 } });
  const plays = async () =>
    (await onlineLog(page)).filter((entry) => Reflect.get(Object(entry), 'kind') === 'play');
  await expect.poll(plays).toMatchObject([{ index: 1, source: 'onlineAlbum' }]);

  await goTo('Track 12');
  expect(errors).toEqual([]);
});
