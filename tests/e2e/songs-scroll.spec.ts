import { expect, test, type Locator } from '@playwright/test';
import { PLAYER_BAR_STORAGE_KEY } from '../../src/theme/playerBarStyle.ts';
import { trackRow } from '../fixtures/libraryRows.ts';
import { openSongs } from '../fixtures/songsPage.ts';
import { makeTrack } from '../fixtures/tracks.ts';
import { wholeLibrary } from '../fixtures/wholeLibrary.ts';

const TRACKS = Array.from({ length: 200 }, (_, index) =>
  trackRow('Album', `Track ${String(index + 1).padStart(4, '0')}`, { index }),
);

async function bottom(target: Locator): Promise<number> {
  const box = await target.boundingBox();
  if (!box) throw new Error('元素不在页面上');
  return box.y + box.height;
}

for (const scenario of [
  { style: 'capsule', widths: [1280, 390], colorScheme: 'dark' },
  { style: 'titlebar', widths: [900, 1280, 900], colorScheme: 'light' },
  { style: 'bottom', widths: [1280, 390], colorScheme: 'light' },
] as const) {
  test(`${scenario.style}：歌曲视口铺满余高，胶囊只占滚动尾部，键盘定位避开遮挡`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scenario.colorScheme });
    await page.setViewportSize({ width: scenario.widths[0], height: 700 });
    await page.addInitScript(({ key, style }) => localStorage.setItem(key, style), {
      key: PLAYER_BAR_STORAGE_KEY,
      style: scenario.style,
    });
    const songs = await openSongs(page, {
      configure(host) {
        // 宿主正放着一首：没有当前曲目时胶囊不出
        host.answer('playback.getState', {
          success: true,
          state: 'playing',
          canSeek: true,
          canPause: true,
        });
        host.answer('playback.getCurrentTrack', {
          success: true,
          found: true,
          track: makeTrack(),
        });
        host.answer('library.search', wholeLibrary(TRACKS));
        host.answer('library.query', {
          success: true,
          tracks: TRACKS.map(({ handle, index }) => ({ handle, index })),
          total: TRACKS.length,
        });
      },
    });
    const scroller = songs.grid.locator('> div[tabindex="-1"]');
    const viewport = scroller.locator('[role="rowgroup"] > [role="none"]');
    const capsule = page.locator('[data-player-capsule]');

    for (const width of scenario.widths) {
      await page.setViewportSize({ width, height: 700 });
      const hasCapsule =
        scenario.style === 'capsule' || (scenario.style === 'titlebar' && width < 1008);
      await expect(capsule).toHaveCount(hasCapsule ? 1 : 0);
      // 滚动尾部 = 页面底边距 16 + 胶囊占的高度：胶囊自身（高度随版式档位）加它与卡底的间距 16。
      // 取布局高度，不受入场动画的变换影响
      const height = hasCapsule
        ? await capsule.evaluate((element) =>
            element instanceof HTMLElement ? element.offsetHeight : 0,
          )
        : 0;
      const inset = hasCapsule ? height + 16 : 0;
      const tail = 16 + inset;
      await expect
        .poll(() =>
          scroller.evaluate((element) =>
            Number.parseFloat(getComputedStyle(element).paddingBottom),
          ),
        )
        .toBe(tail);
      await songs.grid.press('Home');
      await expect(songs.row('Track 0001')).toHaveAttribute('data-row-focus', 'true');
      await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBe(0);

      // 滚动区连同它下面的横向滚动条一直伸到页面底边，页面底边距在滚动区的内边距里，末尾预留不从可见高度扣掉
      const horizontal = songs.grid.locator('[data-table-horizontal]');
      await expect
        .poll(async () => Math.round((await bottom(songs.view)) - (await bottom(horizontal))))
        .toBe(0);
      await expect
        .poll(async () => Math.round((await bottom(viewport)) - (await bottom(scroller))))
        .toBe(0);
      if (hasCapsule) {
        const cover = await capsule.boundingBox();
        expect(cover).not.toBeNull();
        expect(await bottom(viewport)).toBeGreaterThan((cover?.y ?? 0) + 40);
        const edge = await bottom(viewport);
        const coversEdge = await songs.grid.locator('[role="row"][aria-selected]').evaluateAll(
          (rows, y) =>
            rows.some((row) => {
              const box = row.getBoundingClientRect();
              return box.top < y && box.bottom >= y;
            }),
          edge,
        );
        expect(coversEdge).toBe(true);
      }

      const pageRows = await scroller.evaluate(
        (element, covered) => Math.floor((element.clientHeight - covered) / 40),
        tail,
      );
      await songs.grid.press('PageDown');
      const next = `Track ${String(pageRows + 1).padStart(4, '0')}`;
      await expect(songs.row(next)).toHaveAttribute('data-row-focus', 'true');
      await songs.grid.press('End');
      const last = songs.row('Track 0200');
      await expect(last).toHaveAttribute('data-row-focus', 'true');
      await expect
        .poll(async () => Math.round((await bottom(scroller)) - (await bottom(last))))
        .toBe(tail);
      if (hasCapsule) {
        const cover = await capsule.boundingBox();
        expect(await bottom(last)).toBeLessThanOrEqual(cover?.y ?? 0);
      }
    }
    expect(songs.errors).toEqual([]);
  });
}

test('定位键：正在播放的那一首滚出视口时出现，点击与 F2 都把焦点落回那一行', async ({ page }) => {
  const playing = TRACKS[150];
  if (!playing) throw new Error('缺第 151 首');
  const songs = await openSongs(page, {
    configure(host) {
      host.answer('playback.getState', {
        success: true,
        state: 'playing',
        canSeek: true,
        canPause: true,
      });
      host.answer('playback.getCurrentTrack', {
        success: true,
        found: true,
        track: makeTrack({ path: playing.path, title: playing.title }),
      });
      host.answer('library.search', wholeLibrary(TRACKS));
      host.answer('library.query', {
        success: true,
        tracks: TRACKS.map(({ handle, index }) => ({ handle, index })),
        total: TRACKS.length,
      });
    },
  });
  const key = songs.view.locator('[data-table-locate]');
  const target = songs.row('Track 0151');
  await expect(key).toHaveAttribute('data-table-locate', 'shown');

  await key.locator('button').click();
  await expect(target).toHaveAttribute('data-row-focus', 'true');
  await expect(target).toBeInViewport();
  await expect(songs.grid).toBeFocused();
  await expect(key).toHaveAttribute('data-table-locate', 'hidden');

  await songs.grid.press('Home');
  await expect(key).toHaveAttribute('data-table-locate', 'shown');
  await songs.grid.press('F2');
  await expect(target).toHaveAttribute('data-row-focus', 'true');
  await expect(key).toHaveAttribute('data-table-locate', 'hidden');
  expect(songs.errors).toEqual([]);
});
