import { expect, type Page } from '@playwright/test';
import type { LocatedTrack, Track } from 'foo-webview-sdk';
import type { PageHost } from './pageHost.ts';
import { openPlayer } from './playerPage.ts';
import { makeTrack } from './tracks.ts';

export const QUEUE_LIST_GUID = '{11111111-1111-1111-1111-111111111111}';

/** 换曲事件的载荷：`track` 从那张大列表的第 `index` 行起播 */
export const playingAt = (track: Track, index: number): LocatedTrack => ({
  ...track,
  playlist: 0,
  playlistGuid: QUEUE_LIST_GUID,
  index,
});

/** 让宿主答出一张在播的大列表：只按被读页生成曲目，避免替身自己先为几十万首分配对象。`name` 是那张表的名字 */
export function answerLargeQueue(
  host: PageHost,
  total: number,
  delayMs = 0,
  name = '完整播放来源',
) {
  host.answer('playlist.getAll', {
    success: true,
    count: 1,
    playlists: [
      {
        guid: QUEUE_LIST_GUID,
        index: 0,
        name,
        trackCount: total + 1,
        isActive: true,
        isPlaying: true,
        isLocked: false,
        canReorder: true,
        isAutoplaylist: false,
      },
    ],
  });
  host.answer('playback.getCurrentTrackIndex', {
    success: true,
    found: true,
    playlist: 0,
    playlistGuid: QUEUE_LIST_GUID,
    index: 0,
  });
  host.answer('config.getPlaybackFollowCursor', { success: true, enabled: false, value: false });
  host.answer(
    'playlist.getTracks',
    (params) => {
      const start = Number(params['start']);
      const count = Math.min(Number(params['count']), total + 1 - start);
      return {
        success: true,
        playlist: 0,
        start,
        count,
        total: total + 1,
        tracks: Array.from({ length: count }, (_, i) => ({
          ...makeTrack({
            path: `file://E:/Music/queue/${start + i}.flac`,
            title: `曲目 ${start + i}`,
            artist: '很长的艺人姓名以及合作艺人',
            album: '很长的专辑名称与附加说明',
            duration: 4567,
          }),
          index: start + i,
        })),
      };
    },
    { delayMs },
  );
}

/** 打开右侧卡的队列页，在播的是那张大列表的第 0 首 */
export async function openLargeQueue(
  page: Page,
  total = 120000,
  delayMs = 0,
  name = '完整播放来源',
) {
  const player = await openPlayer(page);
  const { host } = player;
  answerLargeQueue(host, total, delayMs, name);
  await host.waitForListener('playback:trackChanged');
  await host.waitForListener('playback:followCursorChanged');
  await host.emit('playback:followCursorChanged', { enabled: false });
  player.state.track = makeTrack({ path: 'file://E:/Music/queue/0.flac', title: '曲目 0' });
  await host.emit('playback:trackChanged', playingAt(player.state.track, 0));
  await page.locator('[data-right-card-key="queue"]').click();
  await expect(
    page.locator('[data-queue-row]').filter({ hasText: '曲目 1' }).first(),
  ).toBeVisible();
  return player;
}

export const queueScroller = (page: Page) => page.locator('[data-queue-page]').locator('..');

export type RightCardPageName = 'queue' | 'lyrics' | 'info' | 'bio';

const PAGE_LABELS: Readonly<Record<RightCardPageName, string>> = {
  queue: '队列',
  lyrics: '歌词',
  info: '信息',
  bio: '简介',
};

/**
 * 开到右侧卡的某一页：有这一页的键就点它；窄到歌词、信息、简介收进菜单键时，从它的菜单里选
 * 卡已开在这一页时点键会收起，调用前先确认不在那一页
 */
export async function openRightCardPage(page: Page, name: RightCardPageName): Promise<void> {
  // 页面刚打开时键还没画出来，等任意一枚出现再认是哪种排法
  await page.locator('[data-right-card-key]').first().waitFor();
  const key = page.locator(`[data-right-card-key="${name}"]`);
  // 窗口刚改过宽度时两种排法正在交替，认出的那枚键可能在点之前就换掉了：点不到时重新认
  await expect(async () => {
    if (await key.count()) return key.click({ timeout: 2000 });
    await page.locator('[data-right-card-key="pages"]').click({ timeout: 2000 });
    await page
      .getByRole('menuitemradio', { name: PAGE_LABELS[name], exact: true })
      .click({ timeout: 2000 });
  }).toPass();
}
