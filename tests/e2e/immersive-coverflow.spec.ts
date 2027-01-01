import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  albumsAnswer,
  libraryAnswers,
  manyAlbums,
  SAMPLE_ALBUMS,
} from '../fixtures/albumLibrary.ts';
import type { AnswerTable } from '../fixtures/fakeHost.ts';
import { installFakeQueue, queueTracks } from '../fixtures/fakeQueue.ts';
import { enterImmersive, openImmersive, type ImmersivePage } from '../fixtures/immersivePage.ts';
import { albumRow, albumTrackRow } from '../fixtures/libraryRows.ts';
import { answerLargeQueue, playingAt, QUEUE_LIST_GUID } from '../fixtures/rightCardPage.ts';
import { makeTrack } from '../fixtures/tracks.ts';
import { wholeLibrary } from '../fixtures/wholeLibrary.ts';

// Coverflow 的两种内容（队列、专辑）与选中信息：读屏列表里选中的是哪一项、左上与封面下写的是什么、
// 起播交给宿主的是哪几首。三维舞台画出来的样子不测

const SCENE_KEY = 'default-theme.immersive.scene.v1';
const CONTENT_KEY = 'default-theme.immersive.coverflow.content.v1';
const LYRICS = '[00:01]第一句\n[00:05]第二句';
/** 与启动时的 Feather 同在 Modal Soul 这张专辑里 */
const OTHER = makeTrack({ path: 'file://E:/Music/Other/02 Other.flac', title: 'Other' });

// 媒体库里另有正在播放的那首（Other）所在的专辑；按专辑艺人排，它在 Miles Davis 与 Pink Floyd 之间
const SHELF_ALBUMS = [...SAMPLE_ALBUMS, albumRow('Modal Soul', 'Nujabes', { year: '2005' })];

/** 以预设场景打开正在播放全屏页，再进 Coverflow；`content` 是开页前就记住的内容 */
async function openCoverflow(
  page: Page,
  options: { readonly answers?: AnswerTable; readonly content?: 'albums' } = {},
): Promise<ImmersivePage> {
  await page.addInitScript(
    ([scene, contentKey, content]) => {
      localStorage.setItem(scene, 'presets');
      if (content) localStorage.setItem(contentKey, content);
    },
    [SCENE_KEY, CONTENT_KEY, options.content ?? ''] as const,
  );
  const player = await openImmersive(page, {
    ...(options.answers ? { answers: options.answers } : {}),
    configure: (host) =>
      host.answer('lyrics.get', {
        success: true,
        available: true,
        source: 'embedded',
        path: '',
        lyrics: LYRICS,
        synced: true,
      }),
  });
  // 换一首同专辑的曲目：队列的快照照它重读，正在播放在队列与专辑两边是同一首
  player.state.track = OTHER;
  await player.host.emit('playback:trackChanged', OTHER);
  await expect(page.getByText('Other', { exact: true }).first()).toBeVisible();
  await page.locator('[data-coverflow-key]').click();
  await expect(page.locator('[data-stage="coverflow"]')).toBeVisible();
  return player;
}

const options = (page: Page): Locator =>
  page.locator('[data-scene-element="jewel-case"] [role="listbox"]');

const selectedBox = (page: Page): Locator => options(page).locator('[aria-selected="true"]');

const selectedInfo = (page: Page): Locator => page.locator('[data-scene-element="selected-info"]');

/** 进 Coverflow 后点「专辑」页签，焦点放回读屏用的列表，方向键归舞台 */
async function openAlbums(page: Page, answers = libraryAnswers(SHELF_ALBUMS)) {
  const player = await openCoverflow(page, { answers });
  await page.locator('[data-content="albums"]').click();
  await options(page).focus();
  return player;
}

const editPanel = (page: Page): Locator => page.locator('[data-edit-panel]');

/** 在编辑面板里换样式，按「完成」退出，焦点放回舞台 */
async function chooseStyle(page: Page, name: string) {
  await page.locator('[data-settings-key]').click();
  await editPanel(page).getByRole('button', { name }).click();
  await page.locator('[data-edit-done]').click();
  await expect(editPanel(page)).toHaveCount(0);
  await options(page).focus();
}

test('专辑状态：架上是媒体库的专辑，选中正在播放的那张，Esc 从别处回来；切到「队列」是曲目', async ({
  page,
}) => {
  await openCoverflow(page, { answers: libraryAnswers(SHELF_ALBUMS), content: 'albums' });
  await options(page).focus();
  await expect(selectedBox(page)).toHaveAttribute('aria-label', 'Modal Soul，Nujabes');
  await page.keyboard.press('ArrowRight');
  await expect(selectedBox(page)).toHaveAttribute('aria-label', 'The Wall，Pink Floyd');
  await page.keyboard.press('Escape');
  await expect(selectedBox(page)).toHaveAttribute('aria-label', 'Modal Soul，Nujabes');
  // 只用键盘时控制层闲置藏起，动一下指针让页签回来
  await page.mouse.move(640, 400);
  await page.locator('[data-content="queue"]').click();
  await expect(selectedBox(page)).toHaveAttribute('aria-label', 'Other');
});

test('专辑状态：浏览别处时正在播放换了专辑，停手不满 30 秒不跟，满了跟过去', async ({ page }) => {
  const player = await openAlbums(page);
  await page.clock.install();
  const playFrom = async (album: string, artist: string, title: string) => {
    const track = makeTrack({
      path: `file://E:/Music/${album}/${title}.flac`,
      title,
      album,
      albumArtist: artist,
      artist,
    });
    player.state.track = track;
    await player.host.emit('playback:trackChanged', track);
    await expect(page.getByText(title, { exact: true }).first()).toBeVisible();
  };
  await page.keyboard.press('ArrowRight');
  await expect(selectedBox(page)).toHaveAttribute('aria-label', 'The Wall，Pink Floyd');
  await playFrom('Revolver', 'The Beatles', 'Taxman');
  await expect(selectedBox(page)).toHaveAttribute('aria-label', 'The Wall，Pink Floyd');
  await page.clock.fastForward(30_001);
  await playFrom('Abbey Road', 'The Beatles', 'Come Together');
  await expect(selectedBox(page)).toHaveAttribute('aria-label', 'Abbey Road，The Beatles');
});

test('专辑状态：在盒子以外横向拖动换盒子，从盒子上按下的拖动不换', async ({ page }) => {
  await openAlbums(page);
  const drag = async (from: [number, number], to: [number, number]) => {
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(...to, { steps: 8 });
    await page.mouse.up();
  };
  // 架上按专辑艺人排，第一张是 Art Blakey，最后两张是 The Beatles。歌词栏开着，选中的封面中心在 (400, 335)，
  // 右邻在 x = 700 处，y = 80 一线没有盒子。换成专辑后整串还要退场再入场，这期间拖动不生效，重试到拖到头为止
  const dragToEnd = async (from: number, to: number, label: string | RegExp) => {
    await expect(async () => {
      await drag([from, 80], [to, 80]);
      await expect(selectedBox(page)).toHaveAttribute('aria-label', label, { timeout: 500 });
    }).toPass();
  };
  await dragToEnd(100, 760, 'Moanin，Art Blakey');
  await drag([400, 335], [100, 80]);
  await drag([700, 335], [100, 80]);
  await expect(selectedBox(page)).toHaveAttribute('aria-label', 'Moanin，Art Blakey');
  await dragToEnd(760, 100, /，The Beatles$/);
});

test('点播放栏显示屏里的曲名：浏览别处时回到正在播放，再点去它的单曲页', async ({ page }) => {
  await openCoverflow(page, { answers: libraryAnswers(SHELF_ALBUMS), content: 'albums' });
  await options(page).focus();
  await page.keyboard.press('ArrowRight');
  await expect(selectedBox(page)).toHaveAttribute('aria-label', 'The Wall，Pink Floyd');
  // 只用键盘时控制层闲置藏起，动一下指针让栏回来
  await page.mouse.move(640, 400);
  await page.locator('[data-stage="coverflow"] [data-now-playing] [data-clickable]').click();
  await expect(selectedBox(page)).toHaveAttribute('aria-label', 'Modal Soul，Nujabes');
  await page
    .locator('[data-stage="coverflow"] [data-now-playing]')
    .getByRole('button', { name: 'Other', exact: true })
    .click();
  await expect(page.locator('[data-browser-panel] [data-page="song"]')).toBeVisible();
});

test('专辑状态的平面样式：Enter 从第一首起播选中的那张专辑', async ({ page }) => {
  const player = await openAlbums(page);
  await page.keyboard.press('ArrowRight');
  await expect(selectedBox(page)).toHaveAttribute('aria-label', 'The Wall，Pink Floyd');
  await page.keyboard.press('Enter');
  await expect.poll(() => player.calls('playlist.playTrack').length).toBe(1);
  expect(player.calls('playlist.playTrack')[0]).toMatchObject({ index: 0 });
  expect(player.calls('library.addToPlaylist').at(-1)?.['paths']).toEqual([
    expect.stringContaining('The Wall 1'),
    expect.stringContaining('The Wall 2'),
  ]);
});

test('珠宝盒样式浏览队列：左上只写选中的曲名与「艺人 - 专辑」，回到正在播放时收起', async ({
  page,
}) => {
  await page.addInitScript((key) => localStorage.setItem(key, 'presets'), SCENE_KEY);
  const player = await openImmersive(page);
  // 正在放列表里的第 30 首，前后都有曲目；只有「播放跟随光标」关闭时才推算得出「接下来」
  answerLargeQueue(player.host, 200);
  player.host.answer('playback.getCurrentTrackIndex', {
    success: true,
    found: true,
    playlist: 0,
    playlistGuid: QUEUE_LIST_GUID,
    index: 30,
  });
  await player.host.waitForListener('playback:followCursorChanged');
  await player.host.emit('playback:followCursorChanged', { enabled: false });
  player.state.track = makeTrack({ path: 'file://E:/Music/queue/30.flac', title: '曲目 30' });
  await player.host.emit('playback:trackChanged', playingAt(player.state.track, 30));
  await page.locator('[data-coverflow-key]').click();
  await expect(page.locator('[data-stage="coverflow"]')).toBeVisible();
  await chooseStyle(page, '珠宝盒（阶梯）');
  const info = selectedInfo(page);
  await expect(info).not.toHaveAttribute('data-shown');
  const detail = '很长的艺人姓名以及合作艺人 - 很长的专辑名称与附加说明';
  await page.keyboard.press('ArrowRight');
  await expect(info).toHaveAttribute('data-shown', 'true');
  await expect(info.locator('div')).toHaveText(['曲目 31', detail]);
  await page.keyboard.press('Escape');
  await expect(info).not.toHaveAttribute('data-shown');
  await page.keyboard.press('ArrowLeft');
  await expect(info.locator('div')).toHaveText(['曲目 29', detail]);
});

test('专辑状态的珠宝盒样式：浏览别处时左上写专辑名与「艺人 - 年份 - 曲目数」', async ({ page }) => {
  await openAlbums(page);
  await chooseStyle(page, '珠宝盒（阶梯）');
  await page.keyboard.press('ArrowRight');
  const info = selectedInfo(page);
  await expect(info).toHaveAttribute('data-shown', 'true');
  await expect(info).toContainText('The Wall');
  await expect(info).toContainText('Pink Floyd - 1979 - 10 首');
});

test('专辑状态的搜索：筛出匹配的专辑，没有时写明；Enter 选中第一张，Esc 依次清空、收起、回到正在播放的那张', async ({
  page,
}) => {
  await openCoverflow(page, { answers: libraryAnswers(SHELF_ALBUMS), content: 'albums' });
  await options(page).focus();
  await expect(selectedBox(page)).toHaveAttribute('aria-label', 'Modal Soul，Nujabes');
  const field = page.getByRole('textbox', { name: '搜索专辑' });
  await page.keyboard.press('Control+f');
  await expect(field).toBeFocused();
  // 只剩两张，读屏列表把它们都列出来；正在播放的那张筛掉了，选中第一张
  await field.fill('BLUE');
  await expect(options(page).getByRole('option')).toHaveText(['', '']);
  await expect(options(page).getByRole('option').nth(1)).toHaveAttribute(
    'aria-label',
    'Kind of Blue，Miles Davis',
  );
  await expect(selectedBox(page)).toHaveAttribute('aria-label', 'Blue Train，John Coltrane');
  await field.fill('zzz');
  await expect(page.getByText('没有匹配的专辑')).toBeVisible();
  // 框里 Esc：有字先清空，再收起
  await page.keyboard.press('Escape');
  await expect(field).toHaveValue('');
  await expect(selectedBox(page)).toHaveAttribute('aria-label', 'Modal Soul，Nujabes');
  await page.keyboard.press('Escape');
  await expect(field).toBeHidden();
  await expect(options(page)).toBeFocused();
  await page.locator('[data-shelf-search-key]').click();
  await field.fill('kind');
  await page.keyboard.press('Enter');
  await expect(options(page)).toBeFocused();
  await expect(selectedBox(page)).toHaveAttribute('aria-label', 'Kind of Blue，Miles Davis');
  // 焦点在舞台上：Esc 先清空并收起搜索框，选中的不动；再按回到正在播放的那张
  await page.keyboard.press('Escape');
  await expect(field).toBeHidden();
  await expect(selectedBox(page)).toHaveAttribute('aria-label', 'Kind of Blue，Miles Davis');
  await page.keyboard.press('Escape');
  await expect(selectedBox(page)).toHaveAttribute('aria-label', 'Modal Soul，Nujabes');
  // 队列状态没有搜索键
  await page.mouse.move(640, 400);
  await page.locator('[data-content="queue"]').click();
  await expect(page.locator('[data-shelf-search-key]')).toHaveCount(0);
});

test('专辑状态的「排序」：换成专辑名后架上照着排，刷新后还记得；没装 foo_playcount 时统计两项置灰', async ({
  page,
}) => {
  const answers: AnswerTable = {
    ...libraryAnswers(SHELF_ALBUMS),
    config: { getComponents: { success: true, count: 0, components: [] } },
  };
  await openCoverflow(page, { answers, content: 'albums' });
  await options(page).focus();
  await page.keyboard.press('ContextMenu');
  await page.getByRole('menuitem', { name: '排序' }).click();
  await expect(page.getByRole('menuitemradio', { name: '专辑艺人' })).toBeChecked();
  await expect(page.getByRole('menuitemradio', { name: /^添加时间/ })).toBeDisabled();
  await expect(page.getByRole('menuitemradio', { name: /^最近播放/ })).toBeDisabled();
  await page.getByRole('menuitemradio', { name: '专辑名' }).click();
  // 换了排序选中的仍是正在播放的那张；按专辑名排，它后面是 Revolver，按专辑艺人排时是 The Wall
  await options(page).focus();
  await expect(selectedBox(page)).toHaveAttribute('aria-label', 'Modal Soul，Nujabes');
  await page.keyboard.press('ArrowRight');
  await expect(selectedBox(page)).toHaveAttribute('aria-label', 'Revolver，The Beatles');
  await page.reload();
  await enterImmersive(page);
  // Coverflow 随页面恢复，不再按 Coverflow 键：它是开关，按了反而退出
  await expect(page.locator('[data-stage="coverflow"]')).toBeVisible();
  await options(page).focus();
  await expect(selectedBox(page)).toHaveAttribute('aria-label', 'Modal Soul，Nujabes');
  await page.keyboard.press('ArrowRight');
  await expect(selectedBox(page)).toHaveAttribute('aria-label', 'Revolver，The Beatles');
});

// 曲目都没有曲号时，宿主答的专辑曲目按曲名排，整库曲目按路径排；架上的曲目表是后一种
test('专辑状态的时间轴：点轴上一处选中那里的那张，PageDown、PageUp 按节跳，Home、End 到首尾；设置编辑里能关掉；没有结果与队列状态时没有轴', async ({
  page,
}) => {
  await openCoverflow(page, { answers: libraryAnswers(SHELF_ALBUMS), content: 'albums' });
  await options(page).focus();
  const axis = page.locator('[data-scene-element="shelf-axis"]');
  await expect(selectedBox(page)).toHaveAttribute('aria-label', 'Modal Soul，Nujabes');
  // 按专辑艺人排：九张的首字母依次是 A、C、J、L、M、N、P 各一张与 T 两张
  await page.keyboard.press('PageDown');
  await expect(selectedBox(page)).toHaveAttribute('aria-label', 'The Wall，Pink Floyd');
  await page.keyboard.press('End');
  await expect(selectedBox(page)).toHaveAttribute('aria-label', 'Revolver，The Beatles');
  // 不在节首时，往前先到本节的第一张
  await page.keyboard.press('PageUp');
  await expect(selectedBox(page)).toHaveAttribute('aria-label', 'Abbey Road，The Beatles');
  await page.keyboard.press('Home');
  await expect(selectedBox(page)).toHaveAttribute('aria-label', 'Moanin，Art Blakey');
  // 轴上的位置按架上的序号线性排，这里量的就是它：九等分里的第三段对着第三张
  const box = await axis.locator('[dir]').boundingBox();
  if (!box) throw new Error('时间轴没有画出来');
  const x = box.x + box.width * (2.5 / 9);
  const y = box.y + box.height / 2;
  // 只用键盘时控制层闲置藏起，指针先动到轴上
  await page.mouse.move(x, y);
  await page.mouse.click(x, y);
  await expect(selectedBox(page)).toHaveAttribute('aria-label', 'Blue Train，John Coltrane');
  // 点过轴，方向键仍归舞台
  await page.keyboard.press('ArrowRight');
  await expect(selectedBox(page)).toHaveAttribute('aria-label', 'Led Zeppelin IV，Led Zeppelin');
  // 编辑面板里关掉时间轴，轴当场撤掉；「取消」写回，轴回来
  await page.locator('[data-settings-key]').click();
  await editPanel(page).locator('[data-setting="coverflow-axis"]').click();
  await expect(axis).toHaveCount(0);
  await page.locator('[data-edit-cancel]').click();
  await expect(axis).toHaveCount(1);
  await options(page).focus();
  await page.keyboard.press('Control+f');
  await page.getByRole('textbox', { name: '搜索专辑' }).fill('zzz');
  await expect(axis).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(axis).toHaveCount(1);
  await page.keyboard.press('Escape');
  await page.mouse.move(640, 400);
  await page.locator('[data-content="queue"]').click();
  await expect(axis).toHaveCount(0);
});

test('专辑状态的时间轴：指针划过不放大，停满 400 ms 或沿轴横走一段才放大；放大后判定区域变大（含图钉两旁），出了才收起；放大时写出指针所指的那一节', async ({
  page,
}) => {
  // 假时钟在开页前装好再停住：开页后才装的话，控制层在那之前排下的闲置计时是真的、撤不掉，几秒后把轴藏起
  await page.clock.install();
  await openAlbums(page);
  await page.clock.pauseAt(Date.now() + 1000);
  const axis = page.locator('[data-scene-element="shelf-axis"]');
  const box = await axis.locator('[dir]').boundingBox();
  if (!box) throw new Error('时间轴没有画出来');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  // 从舞台竖着划过轴到播放栏：轴上停了不到一帧，之后再久也不放大
  await page.mouse.move(x, box.y - 80);
  await page.mouse.move(x, box.y + box.height + 30, { steps: 4 });
  await page.clock.runFor(1000);
  await expect(axis).not.toHaveAttribute('data-lens');
  // 停在轴上：不满 400 ms 不放大，满了放大；离开就收起
  await page.mouse.move(x, y);
  await page.clock.runFor(300);
  await expect(axis).not.toHaveAttribute('data-lens');
  await page.clock.runFor(100);
  await expect(axis).toHaveAttribute('data-lens', '');
  // 九张按专辑艺人排，正中对着第五张 Miles Davis，所在的节是 M
  await expect(axis.locator('[data-axis-hint]')).toHaveText('M');
  // 放大开着时判定区域往上多出一截：移到轴上方 16 像素仍放大着，再远才收起
  await page.mouse.move(x, box.y - 16);
  await expect(axis).toHaveAttribute('data-lens', '');
  await page.mouse.move(x, box.y - 80);
  await expect(axis).not.toHaveAttribute('data-lens');
  // 进轴后沿轴横走 64 像素以上，不等时间就放大
  await page.mouse.move(x, y);
  await page.mouse.move(x + 80, y, { steps: 8 });
  await expect(axis).toHaveAttribute('data-lens', '');
  // 放大开着时图钉两旁也算在判定区域里：从图钉横移 48 像素、高过轴上方 24 像素的那一带，仍放大着
  await page.mouse.move(x, box.y - 80);
  await expect(axis).not.toHaveAttribute('data-lens');
  const pin = await axis.locator('[data-scene-element="shelf-axis-pin"]').boundingBox();
  if (!pin) throw new Error('图钉没有画出来');
  const pinX = pin.x + pin.width / 2;
  await page.mouse.move(pinX, y);
  await page.clock.runFor(400);
  await expect(axis).toHaveAttribute('data-lens', '');
  await page.mouse.move(pinX + 48, box.y - 32);
  await expect(axis).toHaveAttribute('data-lens', '');
});

test('专辑状态的时间轴：窗口窄时放大，两端的让位留在窗口里', async ({ page }) => {
  // 专辑多到刻度铺满整条轴，最右的刻度贴着轴的右端；假时钟的装法同上一条
  await page.clock.install();
  await openAlbums(page, libraryAnswers(manyAlbums(300)));
  await page.clock.pauseAt(Date.now() + 1000);
  // 窄于 1224 时轴离窗口边只剩 32 像素；量的是几何本身：排序键与最右的刻度放大后仍在窗口里
  await page.setViewportSize({ width: 1000, height: 800 });
  const axis = page.locator('[data-scene-element="shelf-axis"]');
  const box = await axis.locator('[dir]').boundingBox();
  if (!box) throw new Error('时间轴没有画出来');
  const sort = axis.locator('button').first();
  const start = await sort.evaluate((button) => button.getBoundingClientRect().left);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.clock.runFor(400);
  await expect(axis).toHaveAttribute('data-lens', '');
  // 开合的过渡走完、撤掉过渡标记后，各件停在放大后的位置
  await page.clock.runFor(200);
  await expect(axis).not.toHaveAttribute('data-easing');
  const edges = await axis.evaluate((element) => ({
    sort: element.querySelector('button')?.getBoundingClientRect().left ?? Number.NaN,
    ticks: Math.max(
      ...[...element.querySelectorAll('[dir] i')].map((tick) => tick.getBoundingClientRect().right),
    ),
  }));
  // 窄窗两段放大合计让出 28 像素，排序键不能留在原地或被推出窗口
  expect(start - edges.sort).toBeCloseTo(28, 0);
  expect(edges.sort).toBeGreaterThanOrEqual(-0.5);
  expect(edges.ticks).toBeLessThanOrEqual(1000);
});

const UNNUMBERED = [
  albumTrackRow('Untagged', 'Someone', 'Beta', { path: 'file://E:/Music/Untagged/1.flac' }),
  albumTrackRow('Untagged', 'Someone', 'Alpha', { path: 'file://E:/Music/Untagged/2.flac' }),
];

/** 平面样式的曲目表从菜单展开，等 `row` 出现；舞台还没就绪时菜单里没有盒子命令，收起再开 */
async function showTracks(page: Page, row: Locator) {
  await expect(async () => {
    await options(page).focus();
    await page.keyboard.press('ContextMenu');
    await expect(page.getByRole('menu')).toBeVisible();
    const open = page.getByRole('menuitem', { name: '展开曲目表' });
    if (!(await open.isVisible())) {
      await page.keyboard.press('Escape');
      throw new Error('菜单里还没有盒子命令');
    }
    await open.click();
    await expect(row).toBeVisible({ timeout: 2000 });
  }).toPass();
}

test('专辑状态：点曲目表的一行起播的就是这一行，曲目没有曲号时也不错位', async ({ page }) => {
  // 直接以专辑状态进 Coverflow：切内容时整串在退场，这期间展开的命令不接
  const player = await openCoverflow(page, {
    content: 'albums',
    answers: {
      library: {
        getAlbums: albumsAnswer([albumRow('Untagged', 'Someone', { trackCount: 2 })]),
        getAlbumTracks: (params) => ({
          success: true,
          album: String(params['album']),
          albumArtist: String(params['albumArtist']),
          tracks: [...UNNUMBERED].reverse(),
          items: [...UNNUMBERED].reverse(),
          total: UNNUMBERED.length,
        }),
        search: wholeLibrary(UNNUMBERED),
      },
    },
  });
  const row = page.locator('[data-jewel-page][data-live] button', { hasText: 'Alpha' });
  await showTracks(page, row);
  await row.click();
  await expect.poll(() => player.calls('playlist.playTrack').length).toBe(1);
  expect(player.calls('playlist.playTrack')[0]).toMatchObject({ index: 1 });
  expect(player.calls('library.addToPlaylist').at(-1)?.['paths']).toEqual([
    expect.stringContaining('1.flac'),
    expect.stringContaining('2.flac'),
  ]);
});

test('专辑状态的右键菜单：盒子上是专辑菜单，曲目表的一行上是曲目菜单，「播放」从这一行起播', async ({
  page,
}) => {
  const player = await openCoverflow(page, {
    content: 'albums',
    answers: {
      library: {
        getAlbums: albumsAnswer([albumRow('Untagged', 'Someone', { trackCount: 2 })]),
        getAlbumTracks: (params) => ({
          success: true,
          album: String(params['album']),
          albumArtist: String(params['albumArtist']),
          tracks: UNNUMBERED,
          items: UNNUMBERED,
          total: UNNUMBERED.length,
        }),
        search: wholeLibrary(UNNUMBERED),
      },
    },
  });
  // 盒子：专辑命令上面是舞台的命令；「随机播放」起播的是整张专辑
  await expect(async () => {
    await options(page).focus();
    await page.keyboard.press('ContextMenu');
    const menu = page.locator('[data-album-menu]');
    await expect(menu).toBeVisible();
    if (!(await menu.getByRole('menuitem', { name: '展开曲目表' }).isVisible())) {
      await page.keyboard.press('Escape');
      throw new Error('菜单里还没有盒子命令');
    }
  }).toPass();
  const albumMenu = page.locator('[data-album-menu]');
  await expect(albumMenu.getByRole('menuitem', { name: '加入队列' })).toBeVisible();
  await albumMenu.getByRole('menuitem', { name: '随机播放' }).click();
  await expect.poll(() => player.calls('playlist.playTrack').length).toBe(1);
  const shuffledPaths = player.calls('library.addToPlaylist').at(-1)?.['paths'];
  expect(Array.isArray(shuffledPaths) ? [...shuffledPaths].sort() : shuffledPaths).toEqual([
    expect.stringContaining('1.flac'),
    expect.stringContaining('2.flac'),
  ]);

  // 曲目表的一行：右键与菜单键都出这一首的曲目菜单
  const row = page.locator('[data-jewel-page][data-live] button', { hasText: 'Alpha' });
  await showTracks(page, row);
  await row.click({ button: 'right' });
  const trackMenu = page.locator('[data-track-menu]');
  await expect(trackMenu.getByRole('menuitem', { name: '转到专辑' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(trackMenu).toHaveCount(0);
  await row.focus();
  await page.keyboard.press('ContextMenu');
  await trackMenu.getByRole('menuitem', { name: '播放', exact: true }).click();
  await expect.poll(() => player.calls('playlist.playTrack').length).toBe(2);
  expect(player.calls('playlist.playTrack')[1]).toMatchObject({ index: 1 });
});

test('队列状态：右键曲目表的一行出这一首的队列菜单', async ({ page }) => {
  await openCoverflow(page);
  const row = page.locator('[data-jewel-page][data-live] button', { hasText: 'Other' });
  await showTracks(page, row);
  await row.click({ button: 'right' });
  const menu = page.locator('[data-queue-menu]');
  await expect(menu.getByRole('menuitem', { name: '转到专辑' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: '展开曲目表' })).toHaveCount(0);
  await expect(menu.getByRole('menuitem', { name: '收起曲目表' })).toBeVisible();
});

test('队列状态：曲目表列出整张专辑并滚到这只盒子的那一首；点不在队列里的一行只插播这一首', async ({
  page,
}) => {
  const others = Array.from({ length: 20 }, (_, at) =>
    albumTrackRow('Modal Soul', 'Nujabes', `Extra ${at + 1}`, { trackNumber: at + 1 }),
  );
  const own = albumTrackRow('Modal Soul', 'Nujabes', 'Other', {
    path: OTHER.path,
    handle: OTHER.handle,
    trackNumber: 21,
  });
  const player = await openCoverflow(page, {
    answers: {
      library: {
        getAlbums: albumsAnswer(SHELF_ALBUMS),
        getAlbumTracks: {
          success: true,
          album: 'Modal Soul',
          albumArtist: 'Nujabes',
          tracks: [...others, own],
          items: [...others, own],
          total: 21,
        },
      },
      queue: {
        insertNext: {
          success: true,
          insertedCount: 1,
          movedCount: 0,
          invalidCount: 0,
          queueCount: 1,
          contentVersion: '1',
        },
      },
    },
  });
  const rows = page.locator('[data-jewel-page][data-live] button');
  await showTracks(page, rows.filter({ hasText: 'Other' }));
  // 队列里连着的另一首不在这张专辑里，接在整张之后
  await expect(rows.filter({ hasText: 'Extra' })).toHaveCount(20);
  const playing = rows.filter({ hasText: 'Other' });
  await expect(playing).toHaveAttribute('data-current');
  await expect(playing).toBeInViewport();

  const extra = rows.filter({ hasText: 'Extra 20' });
  await extra.click({ button: 'right' });
  const menu = page.locator('[data-queue-menu]');
  await expect(menu.getByRole('menuitem', { name: '立即播放' })).toBeVisible();
  await expect(menu).toContainText('Extra 20');
  await expect(menu).not.toContainText('播放历史');
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  await extra.click();
  await expect.poll(() => player.calls('queue.playNow').length).toBe(1);
  expect(JSON.stringify(player.calls('queue.insertNext').at(-1))).toContain('Extra 20');
  expect(player.calls('playlist.playTrack')).toHaveLength(0);
});

const STYLE_KEY = 'default-theme.immersive.coverflow.style.v1';
const BACK_KEY = 'default-theme.immersive.jewelCase.back.v1';

for (const style of ['stairs', 'shelf']) {
  const mirror = style === 'shelf';
  test(`CD 盒${mirror ? '镜像书架' : '阶梯'}：时间轴快拖折返，气泡、标题与松手后的选择一致`, async ({
    page,
  }) => {
    await page.addInitScript(
      ({ key, style, mirror }) => {
        localStorage.setItem(key, style);
        localStorage.setItem('default-theme.immersive.coverflow.mirror.v1', mirror ? 'on' : 'off');
        localStorage.setItem('default-theme.immersive.coverflow.albumSort.v1', 'name');
      },
      { key: STYLE_KEY, style, mirror },
    );
    const albums = manyAlbums(300);
    await openCoverflow(page, { answers: libraryAnswers(albums), content: 'albums' });
    await options(page).focus();
    const axis = page.locator('[data-scene-element="shelf-axis"]');
    const box = await axis.locator('[dir]').boundingBox();
    if (!box) throw new Error('时间轴没有画出来');
    // 按专辑名排序后，轴上每一等分都对应同序号的专辑，镜像从右端起算
    const move = (index: number) => {
      const along = (index + 0.5) / albums.length;
      const x = box.x + box.width * (mirror ? 1 - along : along);
      return page.mouse.move(x, box.y + box.height / 2);
    };
    await move(30);
    await page.mouse.down();
    await move(270);
    await expect(axis).toContainText('第 271 张，共 300 张');
    await expect(selectedInfo(page)).toContainText('Album 00270');
    await move(75);
    await expect(axis).toContainText('第 76 张，共 300 张');
    await page.mouse.up();
    await expect(axis).not.toHaveAttribute('data-dragging');
    await expect(selectedBox(page)).toHaveAttribute('aria-label', /^Album 00075，/);
    await expect(selectedInfo(page)).toContainText('Album 00075');
    await page.keyboard.press(mirror ? 'ArrowLeft' : 'ArrowRight');
    await expect(selectedBox(page)).toHaveAttribute('aria-label', /^Album 00076，/);
  });
}

test('Coverflow 里的设置编辑：不退出 Coverflow，能进的内页随样式变；取消写回样式与纸件，Esc 按完成留在 Coverflow；右键菜单没有「显示」「样式」', async ({
  page,
}) => {
  await openCoverflow(page);
  const stored = (key: string) => page.evaluate((name) => localStorage.getItem(name), key);
  const pages = editPanel(page).locator('[data-edit-page]');
  await page.locator('[data-settings-key]').click();
  await expect(editPanel(page)).toBeVisible();
  await expect(page.locator('[data-stage="coverflow"]')).toBeVisible();
  await expect(pages).toHaveText([/^背景/, /^歌词/]);

  await editPanel(page).getByRole('button', { name: '珠宝盒（阶梯）' }).click();
  await expect(pages).toHaveText([/^显示/, /^背景/, /^歌词/]);
  expect(await stored(STYLE_KEY)).toBe('stairs');
  await page.locator('[data-edit-page="coverflow-show"]').click();
  await editPanel(page).locator('[data-setting="jewel-paper-back"]').click();
  expect(await stored(BACK_KEY)).toBe('off');

  await page.locator('[data-edit-cancel]').click();
  await expect(editPanel(page)).toHaveCount(0);
  expect(await stored(STYLE_KEY)).toBe('flat');
  expect(await stored(BACK_KEY)).toBe('on');
  await expect(page.locator('[data-stage="coverflow"]')).toBeVisible();

  await page.locator('[data-settings-key]').click();
  await expect(editPanel(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(editPanel(page)).toHaveCount(0);
  await expect(page.locator('[data-stage="coverflow"]')).toBeVisible();

  await options(page).focus();
  await page.keyboard.press('ContextMenu');
  await expect(page.getByRole('menu')).toBeVisible();
  await expect(page.getByRole('menuitem', { name: '显示' })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: '样式' })).toHaveCount(0);
});

// 选中信息先于三维舞台更新。用舞台的实际命中和落点核对切换时序，单看标题测不出空架或错位
test('书架远跳时切换镜像，退场途中不断档，新队形采用最后一次选择', async ({ page }) => {
  await page.clock.install();
  await page.goto('/');
  const stage = await page.evaluateHandle(async () => {
    const base = '/src/immersive/jewel-case/';
    const { createJewelScene }: typeof import('../../src/immersive/jewel-case/jewelScene.ts') =
      await import(base + 'jewelScene.ts');
    const { loadCaseModel }: typeof import('../../src/immersive/jewel-case/caseModel.ts') =
      await import(base + 'caseModel.ts');
    const { caseTableOf }: typeof import('../../src/immersive/jewel-case/caseTable.ts') =
      await import(base + 'caseTable.ts');
    const canvas = document.createElement('canvas');
    document.body.append(canvas);
    const scene = createJewelScene(canvas, await loadCaseModel(), {
      style: 'shelf',
      mirror: false,
      onListed() {},
      onEngaged() {},
      onPan() {},
      hostArt: async () => null,
    });
    const table = caseTableOf(
      Array.from({ length: 61 }, (_, index) => ({
        key: String(index),
        id: String(index),
        current: index === 0,
        cover: { path: String(index), share: '' },
        hue: 0.5,
        album: { title: String(index), artist: '', tracks: [] },
        source: '',
        file: '',
        motion: null,
      })),
      512,
    );
    scene.resize({ width: 640, height: 360 });
    scene.setReduced(true);
    scene.setBoxes(table, 0);
    await scene.prepare();
    scene.enter();
    await new Promise(requestAnimationFrame);
    scene.setReduced(false);
    return { scene, table, canvas };
  });
  try {
    await page.clock.pauseAt(Date.now() + 1000);
    await stage.evaluate(({ scene, table }) => scene.setBoxes(table, 60));
    await page.clock.runFor(96);
    await stage.evaluate(({ scene }) => scene.arrange('shelf', true));
    // 此时滚动已离开出发位置，尚未到达目标附近
    await page.clock.runFor(160);
    const crossed = await stage.evaluate(({ scene, canvas }) => {
      const { x, y, width, height } = canvas.getBoundingClientRect();
      return [0.2, 0.4, 0.5, 0.6, 0.8].some((p) => scene.boxAt(x + width * p, y + height / 2) >= 0);
    });
    expect.soft(crossed).toBe(true);
    await stage.evaluate(({ scene, table }) => {
      scene.setBoxes(table, 18);
      scene.setBoxes(table, 23);
    });
    await page.clock.runFor(900);
    expect.soft(await stage.evaluate(({ scene }) => scene.position)).toBe(23);
    // 换队形时又切换内容，落点来自最后一张表
    await stage.evaluate(({ scene, table }) => {
      scene.arrange('stairs', false);
      scene.refill(table, 8);
    });
    await page.clock.runFor(900);
    expect(await stage.evaluate(({ scene }) => scene.position)).toBe(8);
  } finally {
    await stage.evaluate(({ scene, canvas }) => {
      scene.dispose();
      canvas.remove();
    });
    await stage.dispose();
  }
});

const side = (page: Page): Locator => page.locator('[data-jewel-side]');
const sidePage = (page: Page, name: 'lyrics' | 'queue'): Locator =>
  side(page).locator(`[data-scene-element="${name}"]`);

/** 点侧栏的页签。页签随控制层闲置藏起，先动一下指针 */
async function chooseSidePage(page: Page, name: string) {
  await page.mouse.move(500, 300);
  await page.mouse.move(520, 310);
  await side(page).getByRole('tab', { name, exact: true }).click();
}

// 侧栏在有透视的面板里倾斜着，浏览器相对窗口算不出其中元素的可见范围，封面曾因此不加载
test('侧栏：歌词与队列分开看，也能同时看；队列里看得见的行都有封面', async ({ page }) => {
  const player = await openCoverflow(page);
  answerLargeQueue(player.host, 60);
  player.host.answer('artwork.getFb2kUrlByPath', {
    success: true,
    available: true,
    type: 'front',
    path: '',
    dataUrl: '/cover-grain.png',
  });
  await player.host.emit('playback:followCursorChanged', { enabled: false });
  player.state.track = makeTrack({ path: 'file://E:/Music/queue/0.flac', title: '曲目 0' });
  await player.host.emit('playback:trackChanged', playingAt(player.state.track, 0));
  await expect(sidePage(page, 'lyrics')).toBeVisible();
  await expect(sidePage(page, 'queue')).toHaveCount(0);
  await chooseSidePage(page, '队列');
  await expect(sidePage(page, 'lyrics')).toHaveCount(0);
  const last = sidePage(page, 'queue')
    .locator('[data-kind="upnext"]')
    .filter({ hasText: '曲目 6' });
  await expect(last.first().locator('img')).toBeVisible();
  // 滚到 CD 盒没有取过图的地方
  await sidePage(page, 'queue')
    .locator('[data-queue-page]')
    .locator('..')
    .evaluate((box) => {
      box.scrollTop += 56 * 40;
    });
  const far = sidePage(page, 'queue')
    .locator('[data-kind="upnext"]')
    .filter({ hasText: '曲目 44' });
  await expect(far.locator('img')).toBeVisible();

  await chooseSidePage(page, '歌词与队列');
  await expect(sidePage(page, 'lyrics')).toBeVisible();
  await expect(sidePage(page, 'queue')).toBeVisible();
  await expect(side(page).getByRole('tab', { selected: true })).toHaveAccessibleName('歌词与队列');

  // 收起后歌词播放器和队列应一起卸载，再展开仍显示原来选择的页签
  const toggle = page.locator('[data-side-key]');
  await toggle.click();
  await expect(side(page)).toHaveCount(0);
  await page.mouse.move(520, 300);
  await toggle.click();
  await expect(sidePage(page, 'lyrics')).toBeVisible();
  await expect(sidePage(page, 'queue')).toBeVisible();
});

test('播放栏里的歌词工具键：侧栏收着或在队列页时点它，侧栏换到歌词并打开面板', async ({ page }) => {
  await openCoverflow(page);
  const menu = page.getByRole('dialog', { name: '歌词工具' });
  const key = page.locator('[data-player-key="lyricsTools"]');
  await page.mouse.move(500, 300);
  await page.locator('[data-side-key]').click();
  await expect(side(page)).toHaveCount(0);
  await page.mouse.move(520, 310);
  await key.click();
  await expect(menu).toBeVisible();
  await expect(sidePage(page, 'lyrics')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  await chooseSidePage(page, '队列');
  await expect(sidePage(page, 'lyrics')).toHaveCount(0);
  await key.click();
  await expect(menu).toBeVisible();
  await expect(sidePage(page, 'lyrics')).toBeVisible();
});

// 面板倾斜时一行左右两端不在同一高度，落点按没有倾斜的行高算
test('侧栏里拖动排序：放在指针所指的两行之间', async ({ page }) => {
  const player = await openCoverflow(page);
  const names = Array.from({ length: 6 }, (_, at) => `待播 ${at + 1}`);
  const queue = installFakeQueue(player.host, queueTracks(...names));
  await player.host.emit('playback:queueChanged', {
    origin: 'user_added',
    count: names.length,
    contentVersion: '1',
  });
  await chooseSidePage(page, '队列');
  const row = (name: string): Locator =>
    sidePage(page, 'queue').locator('[data-kind="queued"]').filter({ hasText: name });
  await expect(row('待播 6')).toBeVisible();
  const from = await row('待播 6').boundingBox();
  if (!from) throw new Error('队列行不可见');
  const x = from.x + from.width * 0.55;
  await page.mouse.move(x, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, from.y - 30, { steps: 4 });
  await expect(page.locator('[data-queue-drag-preview]')).toBeVisible();
  // 拖动开始后面板转正，等行的上下沿不再变动
  const height = async () => (await row('待播 2').boundingBox())?.height ?? 0;
  await expect.poll(async () => Math.abs((await height()) - 56)).toBeLessThan(0.5);
  const target = await row('待播 2').boundingBox();
  if (!target) throw new Error('队列行不可见');
  await page.mouse.move(x, target.y + 6, { steps: 4 });
  await page.mouse.up();
  await expect
    .poll(() => queue.titles())
    .toEqual(['待播 1', '待播 6', '待播 2', '待播 3', '待播 4', '待播 5']);
});
