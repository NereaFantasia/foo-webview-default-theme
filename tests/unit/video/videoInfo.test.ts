import { describe, expect, it } from 'vitest';
import type { MusicVideoInfo } from '../../../src/server/musicVideo.ts';
import {
  agoText,
  descriptionParts,
  loadVideoInfo,
  type VideoInfoSource,
} from '../../../src/video/videoInfo.ts';

const signal = new AbortController().signal;

const unused: VideoInfoSource['online'] = () => Promise.reject(new Error('不该调用'));

describe('loadVideoInfo', () => {
  it('在线视频照后端答的交出；后端失败时答 null，信息区只剩曲目本身的几项', async () => {
    const info: MusicVideoInfo = {
      followers: null,
      publishedAt: null,
      description: null,
      plays: 1,
      likes: null,
      coins: null,
      favorites: null,
      tags: [],
      original: null,
      series: null,
      song: null,
    };
    const ref = { platform: 'bl', id: 'BV1B1DKBCEbg_1' } as const;
    expect(await loadVideoInfo({ online: ref }, { online: async () => info }, signal)).toBe(info);
    expect(
      await loadVideoInfo({ online: ref }, { online: () => Promise.reject(new Error()) }, signal),
    ).toBeNull();
  });

  it('本地视频的简介取 COMMENT，没有时取 DESCRIPTION，标签名不分大小写；都没有或读取失败时答 null', async () => {
    const load = (tags: Record<string, unknown> | null) =>
      loadVideoInfo({ handle: 'C:\\a.mkv' }, { online: unused, tags: async () => tags }, signal);
    expect((await load({ comment: [' 第一行\n0:30 副歌 '], description: 'x' }))?.description).toBe(
      '第一行\n0:30 副歌',
    );
    expect((await load({ DESCRIPTION: '简介' }))?.description).toBe('简介');
    expect(await load({ comment: ' ', title: 'x' })).toBeNull();
    expect(await load(null)).toBeNull();
  });
});

describe('descriptionParts', () => {
  it('时间点切成可点的段，超过视频时长的当普通文字', () => {
    expect(descriptionParts('开场 0:05，2:00 结尾 99:00', 600)).toEqual([
      { text: '开场 ' },
      { text: '0:05', seconds: 5 },
      { text: '，' },
      { text: '2:00', seconds: 120 },
      { text: ' 结尾 99:00' },
    ]);
    expect(descriptionParts('没有时间点', 600)).toEqual([{ text: '没有时间点' }]);
  });
});

describe('agoText', () => {
  it('一周内按天，一个月内按周，一年内按月，再久按年', () => {
    const now = new Date(2026, 11, 9, 12).getTime();
    const ago = (days: number) => agoText(now - days * 86_400_000, now, 'zh-CN');
    expect(ago(0)).toBe('今天');
    expect(ago(3)).toBe('3天前');
    expect(ago(14)).toBe('2周前');
    expect(ago(90)).toBe('3个月前');
    expect(ago(800)).toBe('2年前');
  });
});
