import { atom, createStore } from 'jotai/vanilla';
import type { Track } from 'foo-webview-sdk';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { preferredTier, type VideoQualityChoice } from '../../../src/video/videoQualityPref.ts';
import { startVideo } from '../../../src/video/videoService.ts';
import { startOnlineTracks } from '../../../src/playback/onlineTracks.ts';
import type { MusicRef, MusicTrack } from '../../../src/server/musicObjects.ts';
import type { MusicVideo } from '../../../src/server/musicVideo.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';
import { makeTrack } from '../../fixtures/tracks.ts';
import { hostFailure } from '../../fixtures/hostAnswers.ts';

const VIDEO = {
  success: true as const,
  recognized: true,
  tracks: [{ id: '1', type: 'video' as const, codec: 'avc1' }],
  attachments: [],
};

const CHAPTERS = [
  { start: 0, end: 20, subsong: 1 },
  { start: 20, end: 45, subsong: 2 },
];

function setup(seek?: (seconds: number) => Promise<void>) {
  const host = installFakeHost();
  host.answer('media.getContainerInfo', VIDEO);
  const store = createStore();
  const current = atom<Track | null>(null);
  const service = startVideo(store, current, undefined, seek);
  onTestFinished(() => service.dispose());
  return { host, store, current, service };
}

describe('视频容器状态', () => {
  it('按公开 SDK 读取，只有视频轨才出现入口', async () => {
    const { host, store, current, service } = setup();
    const track = makeTrack({ path: 'E:\\movie.mp4', handle: 'E:\\movie.mp4', subsong: 0 });
    store.set(current, track);
    await expect.poll(() => store.get(service.state).status).toBe('ready');
    expect(store.get(service.state).path).toBe(track.handle);
    expect(host.callsTo('media.getContainerInfo')[0]).toEqual({ path: track.handle });
    host.answer('media.getContainerInfo', {
      ...VIDEO,
      tracks: [{ id: '1', type: 'image', codec: 'jpeg' }],
    });
    service.retry();
    await expect.poll(() => store.get(service.state).status).toBe('none');
    expect(store.get(service.state).track).toBeNull();
  });

  it('换曲立即清空旧画面，旧应答不能覆盖新曲目', async () => {
    const { host, store, current, service } = setup();
    const held = host.hold('media.getContainerInfo');
    store.set(current, makeTrack({ path: 'E:\\a.mp4' }));
    await expect.poll(() => held.pending.length).toBe(1);
    store.set(current, makeTrack({ path: 'E:\\b.mp4' }));
    expect(store.get(service.state).path).toBeNull();
    await expect.poll(() => held.pending.length).toBe(2);
    held.respond(1, { ...VIDEO, tracks: [] });
    await expect.poll(() => store.get(service.state).status).toBe('none');
    held.respond(0, VIDEO);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(store.get(service.state).status).toBe('none');
  });

  it('没有章节信息的子曲目保留视频事实但不装载', async () => {
    const { store, current, service } = setup();
    store.set(current, makeTrack({ subsong: 2 }));
    await expect.poll(() => store.get(service.state).status).toBe('subsong');
    expect(store.get(service.state).path).toBeNull();
    expect(store.get(service.state).track?.type).toBe('video');
  });

  it('章节表里没有当前子曲目号时同样不装载', async () => {
    const { host, store, current, service } = setup();
    host.answer('media.getContainerInfo', { ...VIDEO, chapters: CHAPTERS });
    store.set(current, makeTrack({ subsong: 3 }));
    await expect.poll(() => store.get(service.state).status).toBe('subsong');
    expect(store.get(service.state).path).toBeNull();
  });

  it('子曲目按所在章节的起点装载，地址不带子曲目后缀', async () => {
    const { host, store, current, service } = setup();
    host.answer('media.getContainerInfo', { ...VIDEO, chapters: CHAPTERS });
    store.set(current, makeTrack({ path: 'E:\\movie.mp4', subsong: 2 }));
    await expect.poll(() => store.get(service.state).status).toBe('ready');
    expect(store.get(service.state)).toMatchObject({ path: 'E:\\movie.mp4', timelineOffset: 20 });
    expect(host.callsTo('media.getContainerInfo')[0]).toEqual({ path: 'E:\\movie.mp4' });
  });

  it('同一文件的章节之间切换不再问宿主，也不经过加载中', async () => {
    const { host, store, current, service } = setup();
    host.answer('media.getContainerInfo', { ...VIDEO, chapters: CHAPTERS });
    store.set(current, makeTrack({ path: 'E:\\movie.mp4', subsong: 1 }));
    await expect.poll(() => store.get(service.state).status).toBe('ready');
    const seen: string[] = [];
    store.sub(service.state, () => seen.push(store.get(service.state).status));
    store.set(current, makeTrack({ path: 'E:\\movie.mp4', subsong: 2 }));
    expect(store.get(service.state)).toMatchObject({ status: 'ready', timelineOffset: 20 });
    store.set(current, makeTrack({ path: 'E:\\movie.mp4', subsong: 1 }));
    expect(store.get(service.state)).toMatchObject({ status: 'ready', timelineOffset: 0 });
    expect(seen).not.toContain('loading');
    expect(host.callsTo('media.getContainerInfo')).toHaveLength(1);
    store.set(current, makeTrack({ path: 'E:\\other.mp4', subsong: 1 }));
    expect(store.get(service.state).status).toBe('loading');
    await expect.poll(() => host.callsTo('media.getContainerInfo').length).toBe(2);
    service.retry();
    await expect.poll(() => host.callsTo('media.getContainerInfo').length).toBe(3);
  });

  it('宿主不认的封装：扩展名是视频才出入口，并带上封装名', async () => {
    const { host, store, current, service } = setup();
    host.answer('media.getContainerInfo', {
      success: true as const,
      recognized: false,
      tracks: [],
      attachments: [],
    });
    store.set(current, makeTrack({ path: 'E:\\clip.AVI' }));
    await expect.poll(() => store.get(service.state).status).toBe('container');
    expect(store.get(service.state)).toMatchObject({ format: 'AVI', path: null, track: null });
    store.set(current, makeTrack({ path: 'E:\\song.flac' }));
    await expect.poll(() => store.get(service.state).status).toBe('none');
    expect(store.get(service.state).format).toBeNull();
  });

  it('失败可重试，停止清空，释放后不再收迟到应答', async () => {
    const { host, store, current, service } = setup();
    host.answer('media.getContainerInfo', hostFailure('NOT_SUPPORTED'));
    store.set(current, makeTrack());
    await expect.poll(() => store.get(service.state).status).toBe('failed');
    host.answer('media.getContainerInfo', VIDEO);
    service.retry();
    await expect.poll(() => store.get(service.state).status).toBe('ready');
    store.set(current, null);
    expect(store.get(service.state).status).toBe('idle');
    const held = host.hold('media.getContainerInfo');
    store.set(current, makeTrack());
    await expect.poll(() => held.pending.length).toBe(1);
    service.dispose();
    held.respond(0, VIDEO);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(store.get(service.state).status).toBe('loading');
  });
});

describe('视频章节', () => {
  const MOVIE = 'E:\\movie.mkv';

  it('整个文件是一首时按起点排好章节，多个 edition 只留第一个，不足两章时没有章节', async () => {
    const { host, store, current, service } = setup();
    host.answer('media.getContainerInfo', {
      ...VIDEO,
      chapters: [
        { start: 300, title: 'B', edition: 0 },
        { start: 0, title: 'A', edition: 0 },
        { start: 100, title: 'X', edition: 1 },
      ],
    });
    store.set(current, makeTrack({ path: MOVIE, handle: MOVIE, subsong: 0 }));
    await expect.poll(() => store.get(service.state).status).toBe('ready');
    expect(store.get(service.state).chapters.map((item) => item.title)).toEqual(['A', 'B']);
    expect(store.get(service.state).playingChapter).toBeNull();
    host.answer('media.getContainerInfo', { ...VIDEO, chapters: [{ start: 0, title: 'A' }] });
    service.retry();
    await expect.poll(() => store.get(service.state).chapters).toEqual([]);
  });

  const chapterTrack = (subsong: number, file = MOVIE) =>
    makeTrack({ path: file, handle: `${file}|subsong:${subsong}`, subsong });

  /** 正在播第二章（20–45 秒）；列表第 4、5 行是这个文件的第一、二章 */
  async function playingSecond() {
    const seeks: number[] = [];
    const context = setup(async (seconds) => {
      seeks.push(seconds);
    });
    const { host, store, current, service } = context;
    host.answer('media.getContainerInfo', { ...VIDEO, chapters: CHAPTERS });
    host.answer('playback.getCurrentTrackIndex', {
      success: true,
      found: true,
      playlist: 0,
      playlistGuid: '{G}',
      index: 5,
    });
    host.answer('playlist.getTracksAt', {
      success: true,
      playlist: 0,
      total: 9,
      count: 3,
      tracks: [
        { index: 3, handle: `${MOVIE}|subsong:1` },
        { index: 4, handle: `${MOVIE}|subsong:1` },
        { index: 5, handle: `${MOVIE}|subsong:2` },
      ],
    });
    // 宿主换曲后推送新曲目
    host.answer('playlist.playTrack', () => {
      store.set(current, chapterTrack(1));
      return { success: true };
    });
    store.set(current, chapterTrack(2));
    await expect.poll(() => store.get(service.state).status).toBe('ready');
    return { ...context, seeks };
  }

  it('章节拆成子曲目时记下正在播的那一章；跳到别的章时在列表里找到那一首来播，换过去后再在章内跳', async () => {
    const { host, store, service, seeks } = await playingSecond();
    expect(store.get(service.state).playingChapter).toBe(1);
    // 两行都是第一章时取离估计位置近的那一行：当前在第 5 行、播的是第二章，第一章估在第 4 行
    await expect(service.seekFile(5)).resolves.toBe(true);
    expect(host.callsTo('playlist.playTrack')).toEqual([
      expect.objectContaining({ playlistGuid: '{G}', index: 4 }),
    ]);
    expect(seeks).toEqual([5]);
  });

  it('落在正在播的这一章里时直接在章内跳，不换曲', async () => {
    const { host, service, seeks } = await playingSecond();
    await expect(service.seekFile(30)).resolves.toBe(true);
    expect(seeks).toEqual([10]);
    expect(host.callsTo('playlist.playTrack')).toEqual([]);
  });

  it('换曲没完成时又跳了几次：只做最后一次，换曲之前的那次不再跳', async () => {
    const { host, store, current, service, seeks } = await playingSecond();
    const held = host.hold('playlist.playTrack');
    const first = service.seekFile(5);
    await expect.poll(() => held.pending.length).toBe(1);
    const second = service.seekFile(30);
    const third = service.seekFile(12);
    store.set(current, chapterTrack(1));
    held.respond(0, { success: true });
    await expect(Promise.all([first, second, third])).resolves.toEqual([true, true, true]);
    expect(seeks).toEqual([12]);
  });

  it('换曲等待中换到了别的文件时答 false，不再跳', async () => {
    const { host, store, current, service, seeks } = await playingSecond();
    host.answer('playlist.playTrack', () => {
      store.set(current, chapterTrack(1, 'E:\\other.mkv'));
      return { success: true };
    });
    await expect(service.seekFile(5)).resolves.toBe(false);
    expect(seeks).toEqual([]);
  });

  it('宿主迟迟不换曲时等满 3 秒答 false', async () => {
    const { host, service, seeks } = await playingSecond();
    host.answer('playlist.playTrack', { success: true });
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    let result: boolean | null = null;
    void service.seekFile(5).then((value) => {
      result = value;
    });
    await vi.advanceTimersByTimeAsync(2999);
    expect(result).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(result).toBe(false);
    expect(seeks).toEqual([]);
  });

  it('拆成子曲目且有多个 edition 时，只列正在播的那一章所属的 edition', async () => {
    const { host, store, current, service } = setup();
    host.answer('media.getContainerInfo', {
      ...VIDEO,
      chapters: [
        { start: 0, end: 10, title: 'A1', edition: 0, subsong: 1 },
        { start: 10, end: 20, title: 'A2', edition: 0, subsong: 2 },
        { start: 0, end: 15, title: 'B1', edition: 1, subsong: 3 },
        { start: 15, end: 30, title: 'B2', edition: 1, subsong: 4 },
      ],
    });
    store.set(current, makeTrack({ path: MOVIE, handle: `${MOVIE}|subsong:4`, subsong: 4 }));
    await expect.poll(() => store.get(service.state).status).toBe('ready');
    expect(store.get(service.state).chapters.map((item) => item.title)).toEqual(['B1', 'B2']);
    expect(store.get(service.state)).toMatchObject({ playingChapter: 1, timelineOffset: 15 });
  });

  it('要去的那一章不在当前曲目附近的行里时答 false，也不播放、不跳', async () => {
    const seeks: number[] = [];
    const { host, store, current, service } = setup(async (seconds) => {
      seeks.push(seconds);
    });
    host.answer('media.getContainerInfo', { ...VIDEO, chapters: CHAPTERS });
    host.answer('playback.getCurrentTrackIndex', {
      success: true,
      found: true,
      playlist: 0,
      playlistGuid: '{G}',
      index: 0,
    });
    host.answer('playlist.getTracksAt', {
      success: true,
      playlist: 0,
      total: 3,
      count: 1,
      tracks: [{ index: 0, handle: `${MOVIE}|subsong:2` }],
    });
    store.set(current, makeTrack({ path: MOVIE, handle: `${MOVIE}|subsong:2`, subsong: 2 }));
    await expect.poll(() => store.get(service.state).status).toBe('ready');
    await expect(service.seekFile(5)).resolves.toBe(false);
    expect(host.callsTo('playlist.playTrack')).toEqual([]);
    expect(seeks).toEqual([]);
  });
});

describe('在线曲目的同轨画面', () => {
  const ID = 'BV1PPYk6jEQr_41871804935';
  const PLACEHOLDER = `http://127.0.0.1:5123/music/stream/bl/${ID}.m4a?q=128k`;
  const KEY = 'a'.repeat(32);
  const ANSWER: MusicVideo = {
    stream: `/music/video/bl/${ID}.mp4?k=${KEY}`,
    chapters: [
      { start: 140, end: 465, title: '天外来物' },
      { start: 0, end: 140, title: '开场MV' },
    ],
    chapterAuthor: '超级爱下雨天',
    subtitles: [
      {
        language: 'zh',
        name: '中文（自动生成）',
        generated: true,
        cues: [{ start: 1, end: 2, text: '你好' }],
      },
    ],
    subtitlesNeedLogin: false,
    format: {
      codecs: 'avc1.640033',
      width: 852,
      height: 480,
      frameRate: 30000 / 1001,
      bitrate: 838445,
      dynamicRange: 'sdr',
      tier: { id: 32, name: '480P 标清' },
    },
    tiers: [
      { id: 80, name: '1080P 高清', locked: 'login' },
      { id: 32, name: '480P 标清', locked: null },
      { id: 16, name: '360P 流畅', locked: null },
    ],
  };

  function track(video: boolean): MusicTrack {
    return {
      ref: { platform: 'bl', id: ID },
      title: '演唱会',
      subtitle: null,
      artists: [],
      album: null,
      durationMs: 1000,
      artwork: null,
      qualities: ['128k'],
      access: null,
      ...(video ? { video: { qualities: [480] } } : {}),
    };
  }

  /**
   * `answer` 是后端对每次要画面的答复，缺省都答 `ANSWER`；`path` 是只要视频路由时的答复，缺省取 `answer` 里的
   */
  function online(
    answer: (tier?: number) => Promise<MusicVideo> = async () => ANSWER,
    path: (tier?: number) => Promise<string> = async (tier) => (await answer(tier)).stream,
    choice: VideoQualityChoice = 'auto',
  ) {
    installFakeHost();
    const store = createStore();
    const current = atom<Track | null>(null);
    const showing = atom(false);
    const requested = atom<MusicRef | null>(null);
    const port = atom<number | null>(6001);
    const tracks = startOnlineTracks(store, { tracks: async () => [] });
    const fetched: MusicRef[] = [];
    const asked: (number | undefined)[] = [];
    const fetch = vi.fn(async (ref: MusicRef, _signal: AbortSignal, tier?: number) => {
      fetched.push(ref);
      asked.push(tier);
      return answer(tier);
    });
    const stream = async (_ref: MusicRef, _signal: AbortSignal, tier?: number) => path(tier);
    const service = startVideo(store, current, undefined, undefined, {
      fetch,
      stream,
      port,
      showing,
      preferred: (platform) => preferredTier(choice, platform),
      requested,
    });
    onTestFinished(() => {
      service.dispose();
      tracks.dispose();
    });
    const play = () => store.set(current, makeTrack({ path: PLACEHOLDER }));
    return { store, current, showing, requested, port, tracks, fetched, asked, service, play };
  }

  it('带同轨画面的在线曲目出入口，视频页显示后才向后端要画面；地址是后端端口加视频路由，带排好的分节与字幕', async () => {
    const { store, showing, tracks, fetched, service, play } = online();
    tracks.remember([track(true)]);
    play();
    await expect.poll(() => store.get(service.state).status).toBe('loading');
    expect(store.get(service.state).online).toEqual({ platform: 'bl', id: ID });
    expect(fetched).toEqual([]);
    store.set(showing, true);
    await expect.poll(() => store.get(service.state).status).toBe('ready');
    expect(store.get(service.state)).toMatchObject({
      path: `http://127.0.0.1:6001/music/video/bl/${ID}.mp4?k=${KEY}`,
      chapters: [{ title: '开场MV' }, { title: '天外来物' }],
      chapterAuthor: '超级爱下雨天',
      playingChapter: null,
      subtitles: ANSWER.subtitles,
    });
    expect(fetched).toHaveLength(1);
  });

  it('画面地址不等详情：详情还没答时画面已就绪，详情到了再补上分节、字幕、要登录的标记与各档', async () => {
    let answer: (video: MusicVideo) => void = () => {};
    const later = new Promise<MusicVideo>((resolve) => (answer = resolve));
    const { store, showing, tracks, service, play } = online(
      () => later,
      async () => ANSWER.stream,
    );
    tracks.remember([track(true)]);
    store.set(showing, true);
    play();
    await expect.poll(() => store.get(service.state).status).toBe('ready');
    expect(store.get(service.state)).toMatchObject({
      path: `http://127.0.0.1:6001/music/video/bl/${ID}.mp4?k=${KEY}`,
      chapters: [],
      subtitles: [],
      subtitlesNeedLogin: false,
      tiers: [],
    });
    answer({ ...ANSWER, subtitlesNeedLogin: true });
    await expect.poll(() => store.get(service.state).chapters).toHaveLength(2);
    expect(store.get(service.state)).toMatchObject({
      status: 'ready',
      subtitles: ANSWER.subtitles,
      subtitlesNeedLogin: true,
      tiers: ANSWER.tiers,
    });
  });

  it('后端报的画面参数写成在线画面的视频轨，后端不报时没有视频轨', async () => {
    let format = ANSWER.format;
    const { store, showing, tracks, service, play, current } = online(async () => ({
      ...ANSWER,
      format,
    }));
    tracks.remember([track(true)]);
    store.set(showing, true);
    play();
    await expect.poll(() => store.get(service.state).status).toBe('ready');
    expect(store.get(service.state).track).toEqual({
      id: 'online',
      type: 'video',
      codec: 'avc1',
      codecs: 'avc1.640033',
      width: 852,
      height: 480,
      frameRate: 30000 / 1001,
      bitrate: 838445,
      colorTransfer: 1,
    });
    format = null;
    store.set(current, null);
    play();
    await expect.poll(() => store.get(service.state).status).toBe('ready');
    expect(store.get(service.state).track).toBeNull();
  });

  it('不带画面的在线曲目没有视频；曲目信息晚到且带着画面时再判', async () => {
    const { store, showing, tracks, service, play } = online();
    store.set(showing, true);
    play();
    await expect.poll(() => store.get(service.state).status).toBe('none');
    tracks.remember([track(false)]);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(store.get(service.state).status).toBe('none');
    tracks.remember([track(true)]);
    await expect.poll(() => store.get(service.state).status).toBe('ready');
  });

  it('后端换了端口时重新要画面；地址失效时 renew 按当前端口答新地址', async () => {
    const { store, showing, port, tracks, fetched, service, play } = online();
    tracks.remember([track(true)]);
    store.set(showing, true);
    play();
    await expect.poll(() => store.get(service.state).status).toBe('ready');
    store.set(port, 6002);
    await expect.poll(() => store.get(service.state).path).toContain('127.0.0.1:6002/');
    expect(fetched).toHaveLength(2);
    await expect(service.renew()).resolves.toBe(
      `http://127.0.0.1:6002/music/video/bl/${ID}.mp4?k=${KEY}`,
    );
    expect(fetched).toHaveLength(3);
  });

  it('后端答不出画面时显示失败，重试后重新要', async () => {
    let failing = true;
    const { store, showing, tracks, fetched, service, play } = online(async () => {
      if (failing) throw new Error('后端不可用');
      return ANSWER;
    });
    tracks.remember([track(true)]);
    store.set(showing, true);
    play();
    await expect.poll(() => store.get(service.state).status).toBe('failed');
    failing = false;
    service.retry();
    await expect.poll(() => store.get(service.state).status).toBe('ready');
    expect(fetched).toHaveLength(2);
  });

  it('画质菜单换档：画面原地换源，分节与字幕不动，地址失效时按选的档重取；后端没答时仍放原来那一档；换曲回到自动', async () => {
    let failing = false;
    const { store, current, showing, tracks, asked, service, play } = online(async (tier) => {
      if (failing) throw new Error('后端不可用');
      return tier === 16
        ? {
            ...ANSWER,
            stream: `${ANSWER.stream}&q=16`,
            format: ANSWER.format && { ...ANSWER.format, tier: { id: 16, name: '360P 流畅' } },
          }
        : ANSWER;
    });
    tracks.remember([track(true)]);
    store.set(showing, true);
    play();
    await expect.poll(() => store.get(service.state).status).toBe('ready');
    expect(store.get(service.state)).toMatchObject({
      tiers: ANSWER.tiers,
      tier: null,
      playingTier: { id: 32, name: '480P 标清' },
    });
    const before = store.get(service.state);
    await expect(service.chooseTier(16)).resolves.toBe(true);
    expect(store.get(service.state)).toMatchObject({
      status: 'ready',
      path: `http://127.0.0.1:6001/music/video/bl/${ID}.mp4?k=${KEY}&q=16`,
      tier: 16,
      playingTier: { id: 16, name: '360P 流畅' },
    });
    expect(store.get(service.state).subtitles).toBe(before.subtitles);
    expect(store.get(service.state).chapters).toBe(before.chapters);
    await expect(service.renew()).resolves.toContain('&q=16');
    failing = true;
    await expect(service.chooseTier(null)).resolves.toBe(false);
    expect(store.get(service.state).tier).toBe(16);
    failing = false;
    store.set(current, null);
    play();
    await expect.poll(() => store.get(service.state).status).toBe('ready');
    expect(store.get(service.state).tier).toBeNull();
    expect(asked.at(-1)).toBeUndefined();
  });

  it('默认画质：开始播放就要那一档，视频没有时菜单选中实际放的那一档；另选只管这一个视频', async () => {
    const { store, current, showing, tracks, asked, service, play } = online(
      async () => ANSWER,
      async (tier) => `${ANSWER.stream}&q=${tier}`,
      '720',
    );
    tracks.remember([track(true)]);
    store.set(showing, true);
    play();
    await expect.poll(() => store.get(service.state).playingTier?.id).toBe(32);
    expect(store.get(service.state)).toMatchObject({
      path: `http://127.0.0.1:6001${ANSWER.stream}&q=64`,
      tier: 32,
    });
    await service.chooseTier(null);
    service.retry();
    await expect.poll(() => store.get(service.state).status).toBe('ready');
    expect(store.get(service.state).tier).toBeNull();
    expect(asked.at(-1)).toBeUndefined();
    store.set(current, null);
    play();
    await expect.poll(() => asked.at(-1)).toBe(64);
  });

  it('点播 Apple MV 时先让后端按默认画质打开画面，宿主还没换曲也不等；同一支只开一次，其他平台不提前开', async () => {
    const opened: string[] = [];
    let answer!: () => void;
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init: RequestInit) => {
        opened.push(`${url} ${new Headers(init.headers).get('Range')}`);
        return new Promise<Response>((resolve) => {
          answer = () => resolve(new Response('x', { status: 206 }));
        });
      }),
    );
    onTestFinished(() => void vi.unstubAllGlobals());
    const { store, requested, service } = online(
      undefined,
      async (tier) => `/music/video/am/mv_1.mp4?k=${KEY}&q=${tier}`,
      '720',
    );
    store.set(requested, { platform: 'bl', id: ID });
    store.set(requested, { platform: 'am', id: 'mv_1' });
    store.set(requested, { platform: 'am', id: 'mv_1' });
    await vi.waitFor(() => expect(opened).toHaveLength(1));
    expect(opened[0]).toBe(
      `http://127.0.0.1:6001/music/video/am/mv_1.mp4?k=${KEY}&q=720 bytes=0-0`,
    );
    expect(store.get(service.state).status).toBe('idle');
    answer();
  });

  it('默认画质换成各平台的档位编号，自动与不分档的平台不要档位', () => {
    expect(preferredTier('1080', 'bl')).toBe(80);
    expect(preferredTier('480', 'am')).toBe(480);
    expect(preferredTier('720', 'wy')).toBeUndefined();
    expect(preferredTier('auto', 'bl')).toBeUndefined();
  });

  const mv: MusicRef = { platform: 'am', id: 'mv_1001' };
  const levels = [1080, 720, 480].map((id) => ({ id, name: `${id}P`, locked: null }));
  function details(tier?: number): MusicVideo {
    const id = tier ?? 1080;
    return {
      ...ANSWER,
      stream: `/music/video/am/${mv.id}.mp4?k=${KEY}${tier ? `&q=${tier}` : ''}`,
      format: ANSWER.format && { ...ANSWER.format, height: id, tier: { id, name: `${id}P` } },
      tiers: levels,
    };
  }

  async function apple(
    answer: (tier?: number) => Promise<MusicVideo> = async (tier) => details(tier),
  ) {
    const session = online(answer, async (tier) => details(tier).stream);
    const { tracks, store, current, showing, service } = session;
    tracks.remember([{ ...track(true), ref: mv }]);
    store.set(showing, true);
    store.set(
      current,
      makeTrack({ path: `http://127.0.0.1:5123/music/stream/am/${mv.id}.m4a?q=320k` }),
    );
    const read = () => store.get(service.state);
    await expect.poll(() => read().playingTier?.id).toBe(1080);
    return { ...session, read };
  }

  it('Apple 画质只采纳最后一次选择，旧档更晚返回也不能盖住已经出帧的画面', async () => {
    let release = () => {};
    const { service, read } = await apple(async (tier) => {
      if (tier === 720) await new Promise<void>((done) => (release = done));
      return details(tier);
    });
    const earlier = service.chooseTier(720);
    const latest = service.chooseTier(480);
    await expect.poll(() => read().candidate?.tier ?? read().tier).toBe(480);
    read().candidate?.complete(true);
    await expect(latest).resolves.toBe(true);
    release();
    await expect(earlier).resolves.toBe(true);
    expect(read()).toMatchObject({ tier: 480, playingTier: { id: 480 }, track: { height: 480 } });
    expect(read().path).toContain('&q=480');
  });

  it('Apple 画质试播失败时恢复旧档，续签只跟随当时正在加载的源', async () => {
    const { service, read } = await apple();
    const original = read().path;
    const changing = service.chooseTier(720);
    await expect.poll(() => read().candidate?.tier ?? read().tier).toBe(720);
    expect(read()).toMatchObject({ path: original, tier: null, playingTier: { id: 1080 } });
    await expect(service.renew()).resolves.toContain('&q=720');
    read().candidate?.complete(false);
    await expect(changing).resolves.toBe(false);
    expect(read()).toMatchObject({
      candidate: null,
      path: original,
      tier: null,
      playingTier: { id: 1080 },
    });
    await expect(service.renew()).resolves.toBe(original);
  });

  it('Apple 画质试播中离页，返回后旧帧和旧档失败都不生效', async () => {
    const { service, store, showing, read } = await apple();
    const changing = service.chooseTier(480);
    await expect.poll(() => read().candidate?.tier ?? read().tier).toBe(480);
    const previous = read().candidate;
    store.set(showing, false);
    store.set(showing, true);
    await expect(changing).resolves.toBe(true);
    previous?.complete(true);
    previous?.complete(false);
    expect(read().playingTier?.id).toBe(1080);
    expect(read().path).not.toContain('&q=');
  });

  it('Apple 画质长时间没有第一帧会回到原档，迟来的第一帧无效', async () => {
    const { service, read } = await apple();
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const changing = service.chooseTier(480);
    await vi.advanceTimersByTimeAsync(1);
    const previous = read().candidate;
    await vi.advanceTimersByTimeAsync(15_000);
    await expect(changing).resolves.toBe(false);
    previous?.complete(true);
    expect(read().playingTier?.id).toBe(1080);
  });

  it('Apple 画质重选时缺少资料只保留同一地址的参数，不能套给新档', async () => {
    let missing = false;
    const { service, read } = await apple(async (tier) =>
      missing ? { ...details(tier), format: null, tiers: [] } : details(tier),
    );
    const track = read().track;
    missing = true;
    await expect(service.chooseTier(null)).resolves.toBe(true);
    expect(read()).toMatchObject({ track, tiers: levels, playingTier: { id: 1080 } });
    const changing = service.chooseTier(720);
    await expect.poll(() => read().candidate?.tier).toBe(720);
    read().candidate?.complete(true);
    await expect(changing).resolves.toBe(true);
    expect(read()).toMatchObject({ tiers: levels, track: null, playingTier: null });
  });

  it('Apple 画质从自动改选同档保留原地址，另选一档时列表偶发读不到也能换回来', async () => {
    const { service, read } = await apple(async (tier) => ({
      ...details(tier),
      tiers: tier === 720 ? [] : levels,
    }));
    const original = read().path;
    await expect(service.chooseTier(1080)).resolves.toBe(true);
    expect(read()).toMatchObject({ tier: 1080, path: original });
    const changing = service.chooseTier(720);
    await expect.poll(() => read().candidate?.tier).toBe(720);
    read().candidate?.complete(true);
    await expect(changing).resolves.toBe(true);
    expect(read()).toMatchObject({ tiers: levels, playingTier: { id: 720 } });
  });
});
