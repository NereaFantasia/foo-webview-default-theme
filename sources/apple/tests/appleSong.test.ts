import { describe, expect, it, vi } from 'vitest';
import { MusicError } from '../../../src/server/musicError.ts';
import { readMusicAbout, readMusicFacts } from '../../../src/server/musicFacts.ts';
import { readMusicAlbum, readMusicTrack } from '../../../src/server/musicObjects.ts';
import type { AppleHost } from '../appleHost.ts';
import { readAppleAlbum, readAppleSong } from '../appleRecords.ts';
import { createAppleSong } from '../appleSong.ts';

const signal = new AbortController().signal;
const REF = { platform: 'am', id: '535824738' } as const;
const MANIFEST = 'https://aod.itunes.apple.com/9.m3u8';

const photo = (path: string) => ({
  url: `https://is1-ssl.mzstatic.com/image/thumb/${path}/{w}x{h}{c}.{f}`,
  width: 300,
  height: 300,
});

const three = (main: unknown, ending: unknown = main) => ({ beginning: main, main, ending });

const SONG = {
  kind: 'songs',
  id: REF.id,
  name: '晴天',
  isrc: 'TWK970300503',
  genres: ['国语流行', '音乐', '国际流行'],
  traits: ['lossless', 'atmos'],
  locale: 'zh-Hans-CN',
  master: true,
  manifest: MANIFEST,
  artists: [{ id: '300117743', name: '周杰伦' }],
  composers: [{ id: '300117700', name: '杨瑞代' }],
  album: {
    kind: 'albums',
    id: '1',
    name: '叶惠美',
    artists: [{ id: '300117743', name: '周杰伦' }],
    label: 'JVR',
    upc: '8869',
    copyright: '℗ 2003',
  },
  credits: [
    {
      kind: 'performer',
      title: '出演艺人',
      people: [
        { name: '周杰伦', roles: ['声乐', '声乐', '伴唱'], image: photo('A/jay.png') },
        { name: '陈任佑', roles: ['贝斯'], image: photo('gen') },
        { name: '没有角色', roles: [] },
      ],
    },
    {
      kind: 'composer-and-lyrics',
      title: '作曲和作词',
      people: [
        { name: '周杰伦', roles: ['词曲作者'] },
        { name: '杨瑞代', roles: ['编曲'] },
      ],
    },
  ],
  analysis: {
    bpm: three(68.4),
    key: three({ tonic: 'F', mode: 'major' }, { tonic: 'F#', mode: 'major' }),
    loudness: three({ value: -10.5, range: 3.8, peak: 0.18 }),
    energy: three(0.4),
    valence: three(1.02),
    beats: { beatsInMilliseconds: [500, 1383, 2265], barsInMilliseconds: [500] },
    vocalActivity: [
      { endInMilliseconds: 1500, strength: 'very-low' },
      { startInMilliseconds: 29_000, endInMilliseconds: 30_000, strength: 'very-high' },
      { startInMilliseconds: 5000, endInMilliseconds: 5000, strength: 'high' },
      { startInMilliseconds: 6000, endInMilliseconds: 7000, strength: '没见过的' },
    ],
  },
};

const VARIANTS = [
  { sampleRate: 44_100, bitDepth: 16, bitRate: 944_805 },
  { sampleRate: 96_000, bitDepth: 24, bitRate: 2_472_826 },
  { sampleRate: 48_000, bitDepth: 24, bitRate: 1_166_859 },
];

function setup(answers: { song?: unknown; variants?: unknown }) {
  const call = vi.fn((operation: string) => {
    const answer = operation === 'song' ? answers.song : answers.variants;
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  });
  const host: AppleHost = { call, dispose: () => Promise.resolve() };
  return { call, song: createAppleSong(host, () => Promise.resolve('cn')) };
}

describe('Apple 单曲资料', () => {
  it('制作名单保留分组，艺人与作曲者能跳转，Apple 生成的字母图不当头像', async () => {
    const { song } = setup({ song: SONG });
    const facts = await song.facts(REF, signal);
    const jay = { ref: { platform: 'am', id: '300117743' }, name: '周杰伦' };
    expect(facts).toEqual({
      staff: [
        {
          ...jay,
          roles: ['声乐', '伴唱'],
          group: '出演艺人',
          avatar: 'https://is1-ssl.mzstatic.com/image/thumb/A/jay.png/144x144bb.jpg',
        },
        { ref: null, name: '陈任佑', roles: ['贝斯'], group: '出演艺人' },
        { ...jay, roles: ['词曲作者'], group: '作曲和作词' },
        {
          ref: { platform: 'am', id: '300117700' },
          name: '杨瑞代',
          roles: ['编曲'],
          group: '作曲和作词',
        },
      ],
    });
    // 页面与后端用同一套校验，原样通过
    expect(readMusicFacts(facts)).toEqual(facts);
    await expect(
      setup({ song: { ...SONG, credits: undefined } }).song.facts(REF, signal),
    ).rejects.toMatchObject({ code: 'not-found' });
  });

  it('介绍带音频分析、发行信息与按清单列的各档规格', async () => {
    const { song } = setup({ song: SONG, variants: VARIANTS });
    const about = await song.about(REF, signal);
    expect(about).toMatchObject({
      genres: ['国语流行', '国际流行'],
      bpm: 68,
      locale: 'zh-Hans-CN',
      editions: ['Dolby Atmos', 'Apple Digital Master'],
      release: {
        label: 'JVR',
        isrc: 'TWK970300503',
        upc: '8869',
        copyright: '℗ 2003',
        albumArtists: ['周杰伦'],
      },
      specs: {
        flac: { sampleRate: 48_000, bitDepth: 24, kbps: 1167 },
        flac24bit: { sampleRate: 96_000, bitDepth: 24, kbps: 2473 },
      },
      analysis: {
        key: { tonic: 'F', mode: 'major' },
        endKey: { tonic: 'F#', mode: 'major' },
        loudness: -10.5,
        loudnessRange: 3.8,
        truePeak: 0.18,
        traits: { energy: 0.4, valence: 1 },
        beats: { times: [0.5, 1.383, 2.265], bars: [0.5] },
        vocals: [
          { start: 0, end: 1.5, level: 0.2 },
          { start: 29, end: 30, level: 1 },
        ],
      },
    });
    expect(readMusicAbout(about)).toEqual(about);
  });

  it('所属专辑没有艺人数组时回退到专辑署名文本', async () => {
    const compilation = {
      ...SONG,
      album: { kind: 'albums', id: '2', name: '合辑', artistName: '群星' },
    };
    const about = await setup({ song: compilation, variants: [] }).song.about(REF, signal);
    expect(about.release?.albumArtists).toEqual(['群星']);
    expect(readMusicAbout(about)).toEqual(about);
  });

  it('没有歌词内容的曲目不留人声时段；调性没有变化时不写结尾', async () => {
    const quiet = {
      ...SONG,
      locale: 'zxx',
      analysis: { ...SONG.analysis, key: three({ tonic: 'G', mode: 'minor' }) },
    };
    const about = await setup({ song: quiet, variants: [] }).song.about(REF, signal);
    expect(about.analysis).toMatchObject({ vocals: [], endKey: null });
  });

  it('作曲署名整串带出；纯音乐只认列表项上的标记', async () => {
    const credited = { ...SONG, composer: '周杰伦 & 方文山' };
    const about = await setup({ song: credited, variants: [] }).song.about(REF, signal);
    expect(about.composer).toBe('周杰伦 & 方文山');
    expect(readMusicAbout(about)).toEqual(about);
    for (const instrumental of [true, undefined]) {
      const track = readAppleSong({ ...SONG, lyrics: 'none', instrumental });
      expect(track?.instrumental).toBe(instrumental);
      expect(readMusicTrack(track)).toEqual(track);
    }
  });

  it('列规格时交上曲目 ID 与 Hi-Res 标记', async () => {
    for (const [traits, hiRes] of [
      [['lossless'], false],
      [['lossless', 'hi-res-lossless'], true],
    ] as const) {
      const { call, song } = setup({ song: { ...SONG, traits }, variants: VARIANTS });
      await song.about(REF, signal);
      expect(call).toHaveBeenCalledWith(
        'variants',
        { id: REF.id, manifest: MANIFEST, hiRes },
        signal,
      );
    }
  });

  it('清单取不到时规格为 null，其余照常；没有清单时一档无损也没有', async () => {
    const broken = setup({ song: SONG, variants: new MusicError('upstream-unavailable') });
    expect(await broken.song.about(REF, signal)).toMatchObject({ bpm: 68, specs: null });
    const plain = setup({ song: { ...SONG, manifest: undefined } });
    expect((await plain.song.about(REF, signal)).specs).toEqual({});
    expect(plain.call).toHaveBeenCalledTimes(1);
  });

  it('响度均衡用整曲的响度与真峰值；没有分析时答 null', async () => {
    const { song } = setup({ song: SONG });
    expect(await song.loudness(REF, signal)).toEqual({ integrated: -10.5, truePeak: 0.18 });
    const bare = setup({ song: { ...SONG, analysis: undefined } });
    expect(await bare.song.loudness(REF, signal)).toBeNull();
  });

  it('制作名单与介绍共用一次请求；失败的不留', async () => {
    const { call, song } = setup({ song: SONG, variants: VARIANTS });
    await Promise.all([song.facts(REF, signal), song.about(REF, signal)]);
    expect(call.mock.calls.map(([operation]) => operation)).toEqual(['song', 'variants']);
    const failing = setup({ song: new MusicError('timeout') });
    await expect(failing.song.facts(REF, signal)).rejects.toMatchObject({ code: 'timeout' });
    await expect(failing.song.about(REF, signal)).rejects.toMatchObject({ code: 'timeout' });
    expect(failing.call).toHaveBeenCalledTimes(2);
  });

  it('标为儿童不宜的曲目与专辑带标记，净化版与没标的不带', () => {
    const album = { ...SONG.album, artists: SONG.artists };
    for (const rating of ['explicit', 'clean', undefined]) {
      const expected = rating === 'explicit' ? true : undefined;
      const track = readAppleSong({ ...SONG, rating });
      const owner = readAppleAlbum({ ...album, rating });
      expect([track?.explicit, owner?.explicit]).toEqual([expected, expected]);
      expect(readMusicTrack(track)).toEqual(track);
      expect(readMusicAlbum(owner)).toEqual(owner);
    }
  });
});
