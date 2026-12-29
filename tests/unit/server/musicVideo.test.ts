import { describe, expect, it } from 'vitest';
import {
  findTimestamps,
  readMusicVideo,
  readMusicVideoFormat,
  readMusicVideoInfo,
  readMusicVideoKeyframes,
  readMusicVideoShots,
} from '../../../src/server/musicVideo.ts';

const STREAM = `/music/video/bl/BV1PPYk6jEQr_41871804935.mp4?k=${'a'.repeat(32)}`;

const VIDEO = {
  stream: STREAM,
  chapters: [{ start: 0, end: 140, title: '开场MV' }],
  chapterAuthor: '超级爱下雨天',
  subtitles: [
    {
      language: 'zh',
      name: '中文（自动生成）',
      generated: true,
      cues: [{ start: 1, end: 2.5, text: '你好' }],
    },
  ],
  subtitlesNeedLogin: false,
  format: {
    codecs: 'avc1.64001F',
    width: 640,
    height: 480,
    frameRate: 30000 / 1001,
    bitrate: 413607,
    dynamicRange: 'sdr',
    tier: { id: 32, name: '480P 标清' },
  },
  tiers: [
    { id: 80, name: '1080P 高清', locked: 'login' },
    { id: 32, name: '480P 标清', locked: null },
  ],
};

describe('readMusicVideo', () => {
  it('读出视频路由、分节与字幕', () => {
    expect(readMusicVideo(VIDEO)).toEqual(VIDEO);
  });

  it('分节不是取自评论时作者记为 null；作者名不是文字时整份不认', () => {
    expect(readMusicVideo({ ...VIDEO, chapterAuthor: undefined })?.chapterAuthor).toBeNull();
    expect(readMusicVideo({ ...VIDEO, chapterAuthor: null })?.chapterAuthor).toBeNull();
    for (const chapterAuthor of [' ', 7, 'x'.repeat(129)])
      expect(readMusicVideo({ ...VIDEO, chapterAuthor })).toBeNull();
  });

  it('字幕要登录的标记照来源交出，来源没给时为 false', () => {
    expect(readMusicVideo({ ...VIDEO, subtitlesNeedLogin: true })?.subtitlesNeedLogin).toBe(true);
    expect(readMusicVideo({ ...VIDEO, subtitlesNeedLogin: undefined })?.subtitlesNeedLogin).toBe(
      false,
    );
  });

  it('视频路由不是后端的视频路径时不认，页面不会把别的地址交给 <video>', () => {
    for (const stream of [
      'https://example.com/a.mp4',
      '/music/stream/bl/BV1PPYk6jEQr_41871804935.m4a?q=128k',
      `/music/video/bl/BV1.mp4?k=${'a'.repeat(32)}&x=1`,
    ])
      expect(readMusicVideo({ ...VIDEO, stream })).toBeNull();
  });

  it('起止颠倒或不是数的分节与字幕条目让整份答复不认', () => {
    expect(readMusicVideo({ ...VIDEO, chapters: [{ start: 5, end: 1, title: 'x' }] })).toBeNull();
    const [subtitle] = VIDEO.subtitles;
    expect(
      readMusicVideo({
        ...VIDEO,
        subtitles: [{ ...subtitle, cues: [{ start: Number.NaN, end: 1, text: 'x' }] }],
      }),
    ).toBeNull();
  });
});

describe('画质的各档', () => {
  it('视频路由可以带档位；各档的锁定原因只认四种，档位编号重复时整份不认，不分档的来源可以省略', () => {
    expect(readMusicVideo({ ...VIDEO, stream: `${STREAM}&q=80` })?.stream).toBe(`${STREAM}&q=80`);
    expect(readMusicVideo({ ...VIDEO, stream: `${STREAM}&q=0` })).toBeNull();
    expect(readMusicVideo({ ...VIDEO, tiers: undefined })?.tiers).toEqual([]);
    for (const locked of ['vip', 'codec', 'unavailable'])
      expect(
        readMusicVideo({ ...VIDEO, tiers: [{ id: 120, name: '4K 超高清', locked }] })?.tiers,
      ).toHaveLength(1);
    expect(
      readMusicVideo({ ...VIDEO, tiers: [{ id: 120, name: '4K 超高清', locked: 'paid' }] }),
    ).toBeNull();
    const [first] = VIDEO.tiers;
    expect(readMusicVideo({ ...VIDEO, tiers: [first, first] })).toBeNull();
  });
});

describe('readMusicVideoFormat', () => {
  it('来源没给的项为 null；答复里没有画面参数时整份记为 null，视频照常', () => {
    const empty = {
      codecs: null,
      width: null,
      height: null,
      frameRate: null,
      bitrate: null,
      dynamicRange: null,
      tier: null,
    };
    expect(readMusicVideoFormat(empty)).toEqual(empty);
    expect(readMusicVideoFormat({ ...empty, tier: undefined })).toEqual(empty);
    expect(readMusicVideo({ ...VIDEO, format: undefined })?.format).toBeNull();
    expect(readMusicVideo({ ...VIDEO, format: null })?.format).toBeNull();
  });

  it('宽高不是正整数、帧率或码率不是正数、动态范围不认得、编码串过长时不认，整份视频答复也不认', () => {
    for (const patch of [
      { width: 640.5 },
      { height: 0 },
      { frameRate: Number.POSITIVE_INFINITY },
      { bitrate: -1 },
      { dynamicRange: 'dolby' },
      { codecs: 'x'.repeat(129) },
      { codecs: 7 },
      { tier: { id: 0, name: '360P' } },
      { tier: { id: 16, name: ' ' } },
    ]) {
      const format = { ...VIDEO.format, ...patch };
      expect(readMusicVideoFormat(format)).toBeUndefined();
      expect(readMusicVideo({ ...VIDEO, format })).toBeNull();
    }
  });
});

describe('readMusicVideoShots', () => {
  const SHOTS = {
    sheets: ['https://i0.hdslb.com/bfs/videoshot/317843818.jpg'],
    columns: 10,
    rows: 10,
    width: 160,
    height: 90,
    times: [0, 6, 12],
  };

  it('读出拼图、格数、每格尺寸与各格的秒', () => {
    expect(readMusicVideoShots(SHOTS)).toEqual(SHOTS);
  });

  it('拼图不是 https、时间点倒退或多于格子数时不认', () => {
    expect(readMusicVideoShots({ ...SHOTS, sheets: ['http://i0.hdslb.com/a.jpg'] })).toBeNull();
    expect(readMusicVideoShots({ ...SHOTS, times: [0, 12, 6] })).toBeNull();
    expect(readMusicVideoShots({ ...SHOTS, columns: 1, rows: 2 })).toBeNull();
    expect(readMusicVideoShots({ ...SHOTS, sheets: [] })).toBeNull();
  });
});

const INFO = {
  followers: 4038,
  publishedAt: 1775276051000,
  description: '第一段\n第二段',
  plays: 164377,
  likes: 6044,
  coins: 324,
  favorites: 3108,
  tags: ['吉他', 'JPOP'],
  original: true,
  series: {
    ref: { platform: 'bl', id: 'season_6142581' },
    title: 'C师傅直播回放',
    index: 5,
    count: 54,
  },
  song: null,
};

describe('readMusicVideoInfo', () => {
  it('读出信息区的各项；来源给不出的为 null 或空', () => {
    expect(readMusicVideoInfo(INFO)).toEqual(INFO);
    const empty = {
      ...INFO,
      followers: null,
      publishedAt: null,
      description: null,
      plays: null,
      likes: null,
      coins: null,
      favorites: null,
      tags: [],
      original: null,
      series: null,
    };
    expect(readMusicVideoInfo(empty)).toEqual(empty);
  });

  it('原曲要是完整的曲目记录', () => {
    const song = {
      ref: { platform: 'wy', id: '449818741' },
      title: '光年之外',
      subtitle: null,
      artists: [{ ref: { platform: 'wy', id: '7763' }, name: 'G.E.M.邓紫棋' }],
      album: { ref: { platform: 'wy', id: '35093341' }, title: '光年之外' },
      durationMs: 235505,
      artwork: 'https://p1.music.126.net/a.jpg',
      qualities: ['128k'],
      access: 'free',
      mv: { platform: 'wy', id: '5404646' },
    };
    expect(readMusicVideoInfo({ ...INFO, song })?.song).toEqual(song);
    expect(readMusicVideoInfo({ ...INFO, song: { ...song, title: '' } })).toEqual({
      ...INFO,
      song: null,
    });
  });

  it('哪一项形状不对就只当那一项没给，其余照用', () => {
    for (const [bad, gone] of [
      [{ ...INFO, likes: -1 }, { likes: null }],
      [{ ...INFO, plays: 1.5 }, { plays: null }],
      [{ ...INFO, series: { ...INFO.series, index: 3, count: 2 } }, { series: null }],
      [{ ...INFO, series: { ...INFO.series, index: 0, count: 2 } }, { series: null }],
      [{ ...INFO, tags: [' ', 'JPOP'] }, { tags: ['JPOP'] }],
      [
        { ...INFO, tags: Array.from({ length: 31 }, (_, index) => `标签${index}`) },
        { tags: Array.from({ length: 30 }, (_, index) => `标签${index}`) },
      ],
      [{ ...INFO, original: 1 }, { original: null }],
      [{ ...INFO, publishedAt: 0 }, { publishedAt: null }],
      [{ ...INFO, description: '' }, { description: null }],
      [{ ...INFO, song: undefined }, { song: null }],
    ] as const)
      expect(readMusicVideoInfo(bad)).toEqual({ ...INFO, ...gone });
    expect(readMusicVideoInfo('x')).toBeNull();
  });

  it('来源包比页面旧、合集还没有列表引用时只缺合集，作者数据、标签与简介照常', () => {
    const old = { title: INFO.series.title, index: INFO.series.index, count: INFO.series.count };
    expect(readMusicVideoInfo({ ...INFO, series: old })).toEqual({ ...INFO, series: null });
  });
});

describe('findTimestamps', () => {
  it('认出 m:ss、mm:ss、h:mm:ss、全角冒号与括号，起止连同括号', () => {
    const text = '开场 0:05，（1：23）副歌 1:02:03 结尾';
    expect(findTimestamps(text)).toEqual([
      { start: 5, from: 3, to: 7 },
      { start: 83, from: 8, to: 14 },
      { start: 3723, from: 17, to: 24 },
    ]);
  });

  it('秒数超过 59、带小时时分钟超过 59、嵌在更长的数字里的不算时间点', () => {
    expect(findTimestamps('1:60 1:75:00 2026:12:09 12:345')).toEqual([]);
  });
});

describe('视频预览索引', () => {
  const first = { time: 0, offset: 100, size: 20 };
  const last = { time: 1.25, offset: 200, size: 30 };
  const index = {
    codec: 'avc1.64001f',
    description: 'AWQAH//hAAFnAQABaA==',
    size: 230,
    frames: [first, last],
  };

  it('可正常读取由显示时间与文件范围组成的关键帧列表', () => {
    expect(readMusicVideoKeyframes(index)).toEqual(index);
  });

  it('不接收无效的描述、时间倒序、重叠、越界或过大的关键帧', () => {
    for (const bad of [
      { codec: 'avc1' },
      { description: 'https://invalid.example' },
      { frames: [] },
      { frames: [last, first] },
      { frames: [first, { ...last, time: 0 }] },
      { frames: [{ ...first, time: Number.NaN }] },
      { frames: [first, { ...last, offset: 119 }] },
      { size: 229 },
      { frames: [{ ...last, offset: 0.5 }] },
      { size: 20_000_000, frames: [{ ...first, size: 10_000_000 }] },
    ])
      expect(readMusicVideoKeyframes({ ...index, ...bad })).toBeNull();
  });
});
