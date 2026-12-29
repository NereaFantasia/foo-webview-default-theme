import { describe, expect, it } from 'vitest';
import type { Translate } from '../../../../src/i18n/translate.ts';
import { zhCN } from '../../../../src/i18n/zhCN.ts';
import {
  DEFAULT_DOWNLOAD_SORT,
  sortDownloads,
  toggleDownloadSort,
} from '../../../../src/library/downloads/DownloadHeader.tsx';
import type { MusicPlatform, MusicQuality } from '../../../../src/server/musicObjects.ts';
import type { DownloadItem } from '../../../../src/track/download/records.ts';

const t: Translate = (key) => zhCN[key];

const item = (
  id: string,
  title: string,
  platform: MusicPlatform,
  more: { readonly quality?: MusicQuality; readonly bytes?: number; readonly at: number },
): DownloadItem => ({
  id: `${platform}:${id}`,
  track: {
    ref: { platform, id },
    title,
    subtitle: null,
    artists: [],
    album: null,
    durationMs: null,
    artwork: null,
    qualities: [],
    access: null,
  },
  status: 'done',
  ...more,
});

describe('下载列表排序', () => {
  const items = [
    item('1', 'Beta', 'wy', { quality: 'flac', bytes: 30_000, at: 100 }),
    item('2', 'Alpha', 'am', { quality: 'flac24bit', bytes: 200_000, at: 300 }),
    item('3', 'Gamma', 'am', { quality: '320k', bytes: 10_000, at: 200 }),
  ];

  it('首次点击数值列降序、文字列升序，再点同一列切换方向', () => {
    expect(DEFAULT_DOWNLOAD_SORT).toEqual({ key: 'time', descending: true });
    expect(toggleDownloadSort(DEFAULT_DOWNLOAD_SORT, 'time')).toEqual({
      key: 'time',
      descending: false,
    });
    expect(toggleDownloadSort(DEFAULT_DOWNLOAD_SORT, 'size')).toEqual({
      key: 'size',
      descending: true,
    });
    expect(toggleDownloadSort(DEFAULT_DOWNLOAD_SORT, 'title')).toEqual({
      key: 'title',
      descending: false,
    });
  });

  it('按标题、来源、音质、大小与完成时间排序', () => {
    const ids = (key: Parameters<typeof toggleDownloadSort>[1], descending: boolean) =>
      sortDownloads(items, { key, descending }, 'zh-CN', t, (row) => row.track.title).map(
        (row) => row.id,
      );

    expect(ids('time', true)).toEqual(['am:2', 'am:3', 'wy:1']);
    expect(ids('time', false)).toEqual(['wy:1', 'am:3', 'am:2']);
    expect(ids('size', true)).toEqual(['am:2', 'wy:1', 'am:3']);
    expect(ids('quality', true)).toEqual(['am:2', 'wy:1', 'am:3']);
    expect(ids('title', false)).toEqual(['am:2', 'wy:1', 'am:3']);
    // 中文排序下汉字在前、英文在后，同一来源按完成时间倒序稳定排列
    expect(ids('platform', false)).toEqual(['wy:1', 'am:2', 'am:3']);
    expect(ids('platform', true)).toEqual(['am:2', 'am:3', 'wy:1']);
  });
});
