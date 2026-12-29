import { expect, test, type Page } from '@playwright/test';
import { DEFAULT_QUEUE_ROW_HEIGHT as ROW } from '../../src/playback/queue/queueRowHeight.ts';
import type { PlayerPage } from '../fixtures/playerPage.ts';
import {
  openLargeQueue,
  playingAt,
  QUEUE_LIST_GUID,
  queueScroller,
} from '../fixtures/rightCardPage.ts';
import { makeTrack } from '../fixtures/tracks.ts';

// 正在播的这一首是已播那段的末行。置顶时它上方露三行已播，更前面的滚在队列滚动区上缘之外，在队列区里往上滚才从交界露出来，
// 历史区不动；换曲时这一行还露着、或刚在队列页里点了播放，就回到置顶。播放历史在队列滚动区上方单独一块，铺底色，
// 开着时不随队列滚动；记录多过平时露得下的行数时底边出箭头，点了往下拉开。观感只能实机看。
// 置顶的位置是被测行为：正在播的这一行离滚动区上缘三行高。

const current = (page: Page) => page.locator('[data-queue-current]');
const earlierRow = (page: Page, title: string) =>
  page
    .locator('[data-queue-earlier] [data-queue-row]')
    .filter({ has: page.getByText(title, { exact: true }) });
const queueTrack = (index: number) =>
  makeTrack({ path: `file://E:/Music/queue/${index}.flac`, title: `曲目 ${index}` });

async function playAt(player: PlayerPage, index: number) {
  player.state.track = queueTrack(index);
  player.host.answer('playback.getCurrentTrackIndex', {
    playlistGuid: QUEUE_LIST_GUID,
    success: true,
    found: true,
    playlist: 0,
    index,
  });
  await player.host.emit('playback:trackChanged', playingAt(player.state.track, index));
}

const PINNED = 3 * ROW;

/** 正在播的这一行的上缘离队列滚动区上缘多远，取整到像素。 */
const cardOffset = (page: Page) =>
  page.evaluate(() => {
    const scroller = document.querySelector('[data-queue-page]')?.parentElement;
    const card = document.querySelector('[data-queue-current]');
    if (!scroller || !card) return null;
    return Math.round(card.getBoundingClientRect().top - scroller.getBoundingClientRect().top);
  });

/** 前面那一段里有几行露在队列滚动区里。 */
const shownEarlier = (page: Page) =>
  page.evaluate(() => {
    const scroller = document.querySelector('[data-queue-page]')?.parentElement;
    if (!scroller) return -1;
    const top = scroller.getBoundingClientRect().top;
    return [...document.querySelectorAll('[data-queue-earlier] [data-queue-row]')].filter(
      (row) => row.getBoundingClientRect().bottom > top + 1,
    ).length;
  });

/** 前面那一段最后一行的下缘到正在播的这一行上缘的距离，取整到像素。 */
const gapAboveCard = (page: Page) =>
  page.evaluate(() => {
    const rows = [...document.querySelectorAll('[data-queue-earlier] [data-queue-row]')];
    const last = rows.at(-1)?.getBoundingClientRect();
    const card = document.querySelector('[data-queue-current]')?.getBoundingClientRect();
    return last && card ? Math.round(card.top - last.bottom) : null;
  });

test('置顶时只露最后三行已播，往上滚才露出更多', async ({ page }) => {
  const player = await openLargeQueue(page, 200);
  await playAt(player, 30);
  await expect(current(page)).toContainText('曲目 30');
  await expect.poll(() => cardOffset(page)).toBe(PINNED);
  expect(await shownEarlier(page)).toBe(3);

  await current(page).hover();
  await page.mouse.wheel(0, -200);
  await expect(earlierRow(page, '曲目 29')).toBeVisible();
  await expect.poll(() => shownEarlier(page)).toBeGreaterThan(3);
  // 紧挨正在播的这一行的是曲目 29，两行之间没有空隙。
  await expect.poll(() => gapAboveCard(page)).toBe(0);

  // 拖宽右侧卡：前面那几行照样铺到正在播的这一行跟前。
  const handle = await page.getByRole('separator', { name: '调整面板宽度' }).boundingBox();
  if (!handle) throw new Error('没有调宽度的握柄');
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  for (let step = 1; step <= 8; step++)
    await page.mouse.move(handle.x + handle.width / 2 - step * 15, handle.y + handle.height / 2);
  await page.mouse.up();
  await expect.poll(() => gapAboveCard(page)).toBe(0);
  await expect(earlierRow(page, '曲目 29')).toBeVisible();
  expect(player.errors).toEqual([]);
});

test('正在播的这一行还露在视口里时换曲回到置顶；整个滚出视口在深处翻看时不动', async ({ page }) => {
  const player = await openLargeQueue(page, 200);
  await playAt(player, 30);
  await expect.poll(() => cardOffset(page)).toBe(PINNED);
  await playAt(player, 31);
  await expect(current(page)).toContainText('曲目 31');
  await expect.poll(() => cardOffset(page)).toBe(PINNED);
  expect(await shownEarlier(page)).toBe(3);

  // 往上滚一点、这一行还露着：换曲后回到置顶。
  await current(page).hover();
  await page.mouse.wheel(0, -120);
  await expect.poll(() => shownEarlier(page)).toBeGreaterThan(3);
  await playAt(player, 32);
  await expect(current(page)).toContainText('曲目 32');
  await expect.poll(() => cardOffset(page)).toBe(PINNED);
  expect(await shownEarlier(page)).toBe(3);

  // 往上翻到这一行整个出了视口：读的那几行不跳。
  await current(page).hover();
  await page.mouse.wheel(0, -900);
  await expect.poll(async () => (await current(page).boundingBox())?.y ?? 0).toBeGreaterThan(800);
  const row = earlierRow(page, '曲目 20');
  await expect(row).toBeVisible();
  const before = (await row.boundingBox())?.y ?? 0;
  await playAt(player, 33);
  await expect(current(page)).toContainText('曲目 33');
  await expect
    .poll(async () => Math.round((await row.boundingBox())?.y ?? 0))
    .toBe(Math.round(before));
  expect(player.errors).toEqual([]);
});

test('在「接下来」深处双击一首播起：换过去之后回到置顶', async ({ page }) => {
  const player = await openLargeQueue(page, 200);
  await playAt(player, 30);
  await expect.poll(() => cardOffset(page)).toBe(PINNED);
  await queueScroller(page).evaluate((box) => {
    box.scrollTop += 1500;
  });
  const target = page
    .locator('[data-kind="upnext"]')
    .filter({ has: page.getByText('曲目 60', { exact: true }) });
  await expect(target).toBeVisible();
  await target.dblclick();
  await expect
    .poll(() => player.host.callsTo('playlist.playTrack').at(-1))
    .toMatchObject({ index: 60 });
  await playAt(player, 60);
  await expect(current(page)).toContainText('曲目 60');
  await expect.poll(() => cardOffset(page)).toBe(PINNED);
  expect(await shownEarlier(page)).toBe(3);
  expect(player.errors).toEqual([]);
});

test('正在播的这一首是已播的末行：行尾是正在播放的记号，右键开它的菜单', async ({ page }) => {
  const player = await openLargeQueue(page, 200);
  await playAt(player, 30);
  await expect(current(page)).toContainText('曲目 30');
  await expect(current(page).getByRole('img', { name: '正在播放', exact: true })).toBeVisible();
  await current(page).getByText('曲目 30', { exact: true }).click({ button: 'right' });
  await expect(page.locator('[data-queue-menu="current"]')).toContainText('曲目 30');
  expect(player.errors).toEqual([]);
});

test('双击前面的一行从那一首播起；键盘上下键在这一段里挪', async ({ page }) => {
  const player = await openLargeQueue(page, 200);
  await playAt(player, 30);
  await current(page).hover();
  await page.mouse.wheel(0, -300);
  const row = earlierRow(page, '曲目 27');
  await row.dblclick();
  await expect
    .poll(() => player.host.callsTo('playlist.playTrack').at(-1))
    .toMatchObject({ index: 27 });
  await row.click();
  await page.keyboard.press('ArrowDown');
  await expect(earlierRow(page, '曲目 28')).toBeFocused();
  expect(player.errors).toEqual([]);
});

// 节头粘住时的位置是被测行为
test('「接下来」只有几首、占不满视口时，也能滚到它的节头贴在顶上，滚到底就停在这里', async ({
  page,
}) => {
  const player = await openLargeQueue(page, 12);
  await playAt(player, 8);
  await expect(current(page)).toContainText('曲目 8');
  await expect.poll(() => cardOffset(page)).toBe(PINNED);
  const headOffset = () =>
    page.evaluate(() => {
      const scroller = document.querySelector('[data-queue-page]')?.parentElement;
      const head = document.querySelector('[data-queue-head="upnext"]');
      const row = document.querySelector('[data-queue-section="upnext"] [data-queue-row]');
      if (!scroller || !head || !row) return null;
      const top = scroller.getBoundingClientRect().top;
      const { height } = head.getBoundingClientRect();
      return [
        Math.round(head.getBoundingClientRect().top - top),
        Math.round(row.getBoundingClientRect().top - top - height),
      ];
    });
  await current(page).hover();
  await page.mouse.wheel(0, 4000);
  // 节头贴着滚动区上沿，第一行紧接在它下面，没有滚进节头里
  await expect.poll(headOffset).toEqual([0, 0]);
  expect(player.errors).toEqual([]);
});
