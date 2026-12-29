import { QUEUE_LIST_GUID } from '../fixtures/rightCardPage.ts';
import { expect, test, type Page } from '@playwright/test';
import { DEFAULT_QUEUE_ROW_HEIGHT as ROW } from '../../src/playback/queue/queueRowHeight.ts';
import { openLargeQueue, playingAt, queueScroller } from '../fixtures/rightCardPage.ts';
import { installFakeQueue, queueTracks } from '../fixtures/fakeQueue.ts';
import { makeTrack } from '../fixtures/tracks.ts';

interface MotionLog {
  kind: string;
  exit: boolean;
  transforms: string[];
  duration: number;
  delay: number;
}

async function record(page: Page) {
  await page.evaluate(() => {
    const logs: MotionLog[] = [];
    Reflect.set(window, 'queueMotionLog', logs);
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      if (
        this instanceof HTMLElement &&
        (this.dataset.kind || this.hasAttribute('data-queue-exit'))
      ) {
        logs.push({
          kind: this.dataset.kind ?? '',
          exit: this.hasAttribute('data-queue-exit'),
          transforms: Array.isArray(frames)
            ? frames.flatMap((frame) =>
                typeof frame.transform === 'string' ? [frame.transform] : [],
              )
            : [],
          duration: typeof options === 'object' ? Number(options.duration) : Number(options),
          delay: typeof options === 'object' ? Number(options.delay ?? 0) : 0,
        });
      }
      return animate.call(this, frames, options);
    };
  });
}
const logs = (page: Page): Promise<MotionLog[]> =>
  page.evaluate(() => Reflect.get(window, 'queueMotionLog'));
const clear = (page: Page) =>
  page.evaluate(() => {
    Reflect.get(window, 'queueMotionLog').length = 0;
  });
const sourceTrack = (index: number) =>
  makeTrack({ path: `file://E:/Music/queue/${index}.flac`, title: `曲目 ${index}` });

test('入队从右进入，移除向右退场，重排按实际位移且副本不能操作', async ({ page }) => {
  const player = await openLargeQueue(page, 50);
  const tracks = queueTracks('第一首', '第二首', '第三首');
  const queue = installFakeQueue(player.host, tracks);
  await player.host.emit('playback:queueChanged', {
    origin: 'user_added',
    count: 3,
    contentVersion: '1',
  });
  await expect(page.locator('[data-kind="queued"]')).toHaveCount(3);
  await expect
    .poll(() =>
      page
        .locator('[data-kind="queued"]')
        .first()
        .evaluate((node) => node.getAnimations().length),
    )
    .toBe(0);
  await record(page);
  queue.set([tracks[2], tracks[0], tracks[1]]);
  await player.host.emit('playback:queueChanged', {
    origin: 'unknown',
    count: 3,
    contentVersion: '1',
  });
  await expect
    .poll(async () =>
      (await logs(page)).some(
        (log) =>
          log.kind === 'queued' &&
          log.duration === 250 &&
          log.transforms[0] === `translateY(${2 * ROW}px)`,
      ),
    )
    .toBe(true);
  await clear(page);
  queue.set([tracks[2], tracks[1]]);
  await player.host.emit('playback:queueChanged', {
    origin: 'user_removed',
    count: 2,
    contentVersion: '1',
  });
  await expect
    .poll(async () =>
      (await logs(page)).some(
        (log) => log.exit && log.transforms.at(-1) === 'translate(16px, 0px)',
      ),
    )
    .toBe(true);
  expect(
    await page
      .locator('[data-queue-exit]')
      .evaluateAll((nodes) =>
        nodes.every(
          (node) =>
            node instanceof HTMLElement &&
            node.inert &&
            node.getAttribute('aria-hidden') === 'true' &&
            !node.hasAttribute('data-queue-row'),
        ),
      ),
  ).toBe(true);
  await expect.poll(() => page.locator('[data-queue-exit]').count()).toBe(0);
  await clear(page);
  queue.set(tracks);
  await player.host.emit('playback:queueChanged', {
    origin: 'user_added',
    count: 3,
    contentVersion: '1',
  });
  await expect
    .poll(async () =>
      (await logs(page)).some(
        (log) =>
          log.kind === 'queued' &&
          log.transforms[0] === 'translate(16px, 0px)' &&
          log.delay === 167,
      ),
    )
    .toBe(true);
  await expect.poll(() => page.locator('[data-queue-exit]').count()).toBe(0);
  expect(player.errors).toEqual([]);
});

test('播放序列里挪动一首：被挪的行按实际位移滑到新位置，让位的行反向补位，都走重排的时长', async ({
  page,
}) => {
  const player = await openLargeQueue(page, 50);
  const upnext = page.locator('[data-kind="upnext"]');
  await expect(upnext.first()).toContainText('曲目 1');
  await expect.poll(() => upnext.first().evaluate((node) => node.getAnimations().length)).toBe(0);
  await record(page);
  // 第 5 首挪到当前曲目紧后：第 1 行起依次是 5、1、2、3、4、6……
  const trackAt = (row: number) => (row === 1 ? 5 : row >= 2 && row <= 5 ? row - 1 : row);
  player.host.answer('playlist.getTracks', (params) => {
    const start = Number(params['start']);
    const count = Math.min(Number(params['count']), 51 - start);
    return {
      success: true,
      playlist: 0,
      start,
      count,
      total: 51,
      tracks: Array.from({ length: count }, (_, i) => ({
        ...sourceTrack(trackAt(start + i)),
        index: start + i,
      })),
    };
  });
  await player.host.emit('playlist:itemsReordered', {
    playlistGuid: QUEUE_LIST_GUID,
    playlist: 0,
    count: 51,
    contentVersion: '2',
  });
  await expect(upnext.first()).toContainText('曲目 5');
  const moves = async () =>
    (await logs(page))
      .filter((log) => log.kind === 'upnext' && log.duration === 250)
      .map((log) => Number(/translateY\((-?[\d.]+)px\)/.exec(log.transforms[0] ?? '')?.[1] ?? 0));
  await expect.poll(async () => (await moves()).some((delta) => delta > 0)).toBe(true);
  expect((await moves()).some((delta) => delta < 0)).toBe(true);
  await expect.poll(() => page.locator('[data-queue-exit]').count()).toBe(0);
  expect(player.errors).toEqual([]);
});

test('顺序换曲时已播的行连同刚播完的那首一起挪一行，新的一首从换曲方向淡入，「接下来」同时补位', async ({
  page,
}) => {
  const player = await openLargeQueue(page, 40);
  const playAt = async (index: number) => {
    player.state.track = sourceTrack(index);
    await player.host.emit('playback:trackChanged', playingAt(player.state.track, index));
  };
  // 只数脚本发起的补位动画；节头下沿的渐隐是常驻的滚动时间线动画
  const settled = () =>
    expect
      .poll(() =>
        page
          .locator('[data-queue-page]')
          .evaluate(
            (node) =>
              node
                .getAnimations({ subtree: true })
                .filter((animation) => !(animation instanceof CSSAnimation)).length,
          ),
      )
      .toBe(0);
  await playAt(6);
  await expect(page.locator('[data-queue-current]')).toContainText('曲目 6');
  await expect(page.locator('[data-kind="earlier"]').filter({ hasText: '曲目 5' })).toBeVisible();
  await settled();
  await record(page);
  const shifts = async (kind: string) =>
    (await logs(page))
      .filter((log) => log.kind === kind && !log.exit && log.transforms.length)
      .map((log) => log.transforms);

  await playAt(7);
  await expect(page.locator('[data-queue-current]')).toContainText('曲目 7');
  // 已播的几行与刚播完的第 6 首一起上移一行，新的第 7 首从下方 12 像素淡入，「接下来」后面几行上移一行
  await expect.poll(async () => (await shifts('earlier')).length).toBeGreaterThan(1);
  expect(await shifts('earlier')).toContainEqual([`translateY(${ROW}px)`, 'translateY(0)']);
  expect(await shifts('current')).toEqual([['translate(0px, 12px)', 'translate(0, 0)']]);
  expect(await shifts('upnext')).toContainEqual([`translateY(${ROW}px)`, 'translateY(0)']);
  await settled();

  // 往回切：第 6 首从已播末行下移回到正在播，第 7 首向下退场
  await clear(page);
  await playAt(6);
  await expect(page.locator('[data-queue-current]')).toContainText('曲目 6');
  await expect
    .poll(() => shifts('earlier'))
    .toContainEqual([`translateY(-${ROW}px)`, 'translateY(0)']);
  expect(await shifts('current')).toEqual([[`translateY(-${ROW}px)`, 'translateY(0)']]);
  expect((await logs(page)).filter((log) => log.exit).map((log) => log.transforms)).toContainEqual([
    'translate(0, 0)',
    'translate(0px, 12px)',
  ]);
  expect(player.errors).toEqual([]);
});

test('来源延迟保留不可操作的旧布局，快切与减弱动效清理，补页不飞入', async ({ page }) => {
  const player = await openLargeQueue(page, 120000);
  await record(page);
  const held = player.host.hold('playlist.getTracks');
  for (const index of [1, 2, 3]) {
    player.state.track = sourceTrack(index);
    await player.host.emit('playback:trackChanged', playingAt(player.state.track, index));
  }
  await expect(page.locator('[data-queue-virtual-list]')).toHaveAttribute('inert', '');
  // 正在播的这一行与两段同一份快照：读回之前三处都停在旧的样子，同一首不会同时出现在正在播与「接下来」
  await expect(page.locator('[data-queue-current]')).toContainText('曲目 0');
  await expect(page.locator('[data-kind="upnext"]').first()).toContainText('曲目 1');
  await expect.poll(() => page.locator('[data-queue-exit]').count()).toBe(0);
  held.release();
  await expect(page.locator('[data-queue-current]')).toContainText('曲目 3');
  await expect(page.locator('[data-kind="upnext"]').first()).toContainText('曲目 4');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect
    .poll(() =>
      page
        .locator('[data-queue-page]')
        .evaluate((node) => getComputedStyle(node).getPropertyValue('--motion-fast').trim()),
    )
    .toBe('1ms');
  await clear(page);
  await player.host.emit('playback:trackChanged', playingAt(sourceTrack(4), 4));
  await expect.poll(() => page.locator('[data-queue-exit]').count()).toBe(0);
  expect((await logs(page)).every((log) => log.duration <= 1 && log.delay === 0)).toBe(true);
  await clear(page);
  await queueScroller(page).evaluate((box, row) => {
    box.scrollTop = row * 50000;
  }, ROW);
  await expect.poll(() => page.locator('[data-kind="upnext"]').count()).toBeGreaterThan(0);
  expect(await page.locator('[data-kind="upnext"]').count()).toBeLessThan(80);
  expect((await logs(page)).filter((log) => log.kind === 'upnext')).toEqual([]);
  expect(player.errors).toEqual([]);
});
