import { expect, type Page } from '@playwright/test';
import { HOME_CHANNELS_KEY } from '../../src/library/home/homeChannels.ts';
import { albumsAnswer, albumTracksAnswer, albumsTracks, SAMPLE_ALBUMS } from './albumLibrary.ts';
import { hostFailure, listParam, stringParam, numberParam } from './hostAnswers.ts';
import type { HostParams } from './fakeHost.ts';
import { collectPageErrors, installPageHost, type PageHost } from './pageHost.ts';
import { wholeLibrary } from './wholeLibrary.ts';
import type { ConfigGetSuccess } from 'foo-webview-sdk';

/**
 * 播放统计的求值应答：逐首给五段（添加时间、最近播放、首次播放、次数、评分），答 null 的那首这一行失败。
 * `index` 是这一首在本应答里第几个被问到，跨请求累计，重问时不变
 */
export function statsAnswer(row: (path: string, index: number) => string | null) {
  const seen = new Map<string, number>();
  return (params: HostParams) => {
    const results = listParam(params, 'paths').map((value) => {
      const path = String(value);
      const index = seen.get(path) ?? seen.size;
      seen.set(path, index);
      const result = row(path, index);
      return result === null
        ? { path, success: false, error: 'Failed to open file' }
        : { path, success: true, result };
    });
    return {
      success: true as const,
      pattern: stringParam(params, 'pattern'),
      total: results.length,
      successCount: results.filter((result) => result.success).length,
      errorCount: results.filter((result) => !result.success).length,
      results,
    };
  };
}

export async function openHome(
  page: Page,
  options: {
    readonly statistics?: boolean;
    readonly configure?: (host: PageHost) => void;
  } = {},
) {
  const errors = collectPageErrors(page);
  const tracks = albumsTracks(SAMPLE_ALBUMS);
  const host = await installPageHost(page, {
    answers: {
      library: {
        getAlbums: albumsAnswer(SAMPLE_ALBUMS),
        getAlbumTracks: albumTracksAnswer,
        search: wholeLibrary(tracks),
        getRecentlyAdded: {
          success: true,
          tracks: tracks.map((track) => ({ ...track, added: '2025-01-01 00:00:00' })),
          total: tracks.length,
          limit: 300,
          sortBy: options.statistics === false ? 'modified' : 'added',
          fallback: options.statistics === false,
        },
        getStats: {
          success: true,
          totalTracks: tracks.length,
          totalAlbums: SAMPLE_ALBUMS.length,
          totalArtists: new Set(tracks.map((track) => track.artist)).size,
          totalDuration: tracks.reduce((sum, track) => sum + track.duration, 0),
          totalSize: 0,
          cacheValid: true,
          lastModified: 0,
        },
        query: (params) => {
          const query = stringParam(params, 'query');
          if (query === 'invalid%') return hostFailure('INVALID_PARAMS');
          const selected = query === 'NONE' ? [] : tracks;
          return {
            success: true,
            tracks: selected.slice(0, numberParam(params, 'limit') ?? 100_000),
            total: selected.length,
          };
        },
      },
    },
  });
  // 以替身的初值为起点：其中带有「已走完新人引导」的记录，首页的用例不会被引导挡住
  const config = new Map<string, ConfigGetSuccess['value']>(host.config);
  host.answer('config.get', (params) => {
    const key = stringParam(params, 'key');
    return { success: true, key, found: config.has(key), value: config.get(key) ?? null };
  });
  host.answer('config.set', (params) => {
    const key = stringParam(params, 'key');
    const value: ConfigGetSuccess['value'] = JSON.parse(JSON.stringify(params['value'] ?? null));
    config.set(key, value);
    return { success: true, key };
  });
  host.answer('config.getComponents', {
    success: true,
    count: options.statistics === false ? 0 : 1,
    components:
      options.statistics === false
        ? []
        : [{ filename: 'foo_playcount', name: '播放统计信息', version: '3.1.5' }],
  });
  host.answer(
    'titleformat.evalBatch',
    statsAnswer(() => '2025-01-01 00:00:00|2020-01-01 00:00:00||1|5'),
  );
  options.configure?.(host);
  await page.goto('/');
  await expect(page.locator('[data-page="albums"]')).toBeVisible();
  const entry = page
    .getByRole('navigation', { name: '侧边栏' })
    .getByRole('button', { name: '首页', exact: true });
  if (!(await entry.isVisible()))
    await page.getByRole('button', { name: '展开侧边栏', exact: true }).click();
  await entry.click();
  const view = page.locator('[data-page="home"]');
  await expect(view.getByRole('heading', { name: '首页', exact: true })).toBeVisible();
  // 快捷入口在量到行宽后才出，出了说明各行已按宽度排好
  await expect(view.locator('[data-home-section="quick"]')).toBeVisible();
  return { host, view, errors, channels: () => config.get(HOME_CHANNELS_KEY) };
}
