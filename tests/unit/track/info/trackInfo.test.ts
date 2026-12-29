import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import { startTrackInfo } from '../../../../src/track/info/trackInfo.ts';
import { briefNoticeAtom } from '../../../../src/kit/briefNotice.ts';
import { infoSections } from '../../../../src/track/info/trackInfoModel.ts';
import { trackInfoRows } from '../../../../src/track/info/trackInfoRows.ts';
import { startOnlineTracks } from '../../../../src/playback/onlineTracks.ts';
import type { MusicRef, MusicTrack } from '../../../../src/server/musicObjects.ts';
import type { MusicFacts } from '../../../../src/server/musicFacts.ts';
import type { MusicVideoFormat } from '../../../../src/server/musicVideo.ts';
import { createTrackInfoTarget } from '../../../../src/shell/track-info/trackInfoTarget.ts';
import { installFakeHost } from '../../../fixtures/unitHost.ts';
import { hostFailure } from '../../../fixtures/hostAnswers.ts';
import { answerTrackInfo, INFO_TRACK, INFO_TAGS } from '../../../fixtures/trackInfoAnswers.ts';
import { makeTrack } from '../../../fixtures/tracks.ts';
import { flush } from '../../../fixtures/playingTrack.ts';
import type { Track } from 'foo-webview-sdk';
import { createTranslate } from '../../../../src/i18n/translate.ts';
import { en } from '../../../../src/i18n/en.ts';

const t = createTranslate(en, {});

/** 一次改了很多首：事件里不逐首列全，看着的这一首当作也变了 */
const MANY_CHANGED = {
  count: 60,
  tracks: [],
  handles: [],
  truncated: true,
  fromHook: true,
  timestamp: 0,
};

function infoHost() {
  const host = installFakeHost();
  answerTrackInfo(host);
  return host;
}

async function setup(visible = true, host = infoHost(), readsFile = false) {
  const store = createStore();
  const playing = atom<Track | null>(INFO_TRACK);
  const target = createTrackInfoTarget(store, playing);
  const active = atom(visible);
  const service = startTrackInfo(store, { track: target.track, active, readsFile }, host.fb);
  onTestFinished(() => service.dispose());
  await service.ready;
  await flush();
  return { host, store, playing, target, active, service, state: () => store.get(service.state) };
}

describe('曲目信息读取', () => {
  test('组件模块名没有扩展名时照常读取播放统计', async () => {
    const host = infoHost();
    host.answer('config.getComponents', {
      success: true,
      count: 1,
      components: [{ name: '播放统计信息', version: '3.1.10', filename: 'foo_playcount' }],
    });
    const { state } = await setup(true, host);
    expect(state().statistics).toMatchObject({ status: 'ready', value: { playCount: 12 } });
    expect(host.callsTo('playcount.get')).toHaveLength(1);
  });

  test('先订阅再读取；文件信息只在要求时读，其余打开就读', async () => {
    const { host, state } = await setup();
    expect(host.listenerCount('metadb:changed')).toBe(1);
    expect(state().metadata).toMatchObject({ status: 'ready', value: { tags: INFO_TAGS } });
    expect(state().audio).toEqual({
      status: 'ready',
      value: { bitDepth: '16', encoding: 'lossless', tool: 'reference libFLAC 1.4.3' },
    });
    expect(state().file.status).toBe('idle');
    expect(host.callsTo('file.getInfo')).toEqual([]);
    expect(state().statistics).toMatchObject({ status: 'ready', value: { playCount: 12 } });
    expect(state().replayGain).toMatchObject({ status: 'ready', value: { trackGain: '-7.25 dB' } });
    const full = await setup(true, infoHost(), true);
    expect(full.state().file).toMatchObject({ status: 'ready', value: { size: 20_000_000 } });
  });

  test('切曲清旧数据，旧请求晚到不能覆盖新目标；分轨用 handle，文件属性用物理路径', async () => {
    const { host, target, state } = await setup(true, infoHost(), true);
    const held = host.hold('metadata.read');
    const cue = makeTrack({ path: 'file://E:/Music/album.cue', subsong: 3, title: '第三轨' });
    target.select(cue);
    await flush();
    expect(state().metadata.status).toBe('loading');
    expect(host.callsTo('file.getInfo').at(-1)).toEqual({ path: cue.absolutePath });
    expect(host.callsTo('titleformat.evalFields').at(-1)?.['path']).toBe(cue.handle);
    const next = makeTrack({ path: 'file://E:/Music/next.flac', title: '下一首' });
    target.select(next);
    await flush();
    const info = { duration: 1, bitrate: 1, sampleRate: 1, channels: 1, codec: 'FLAC' };
    held.respond(1, { success: true, path: next.handle, tags: { TITLE: '新标签' }, info });
    await flush();
    held.respond(0, { success: true, path: cue.handle, tags: { TITLE: '旧标签' }, info });
    await flush();
    expect(state().metadata).toMatchObject({
      status: 'ready',
      value: { tags: { TITLE: '新标签' } },
    });
    expect(state().track?.handle).toBe(next.handle);
  });

  test('预览不跟随播放换曲；返回后读取最新正在播放，预览对象仍保留', async () => {
    const { store, playing, target, state, host } = await setup();
    const selected = makeTrack({ path: 'file://E:/chosen.flac' });
    const next = makeTrack({ path: 'file://E:/next.flac' });
    target.select(selected);
    store.set(playing, next);
    await flush();
    expect(state().track).toEqual(selected);
    target.follow('playing');
    await flush();
    expect(state().track).toEqual(next);
    expect(store.get(target.preview)).toEqual(selected);
    expect(host.callsTo('playback.play')).toEqual([]);
    expect(host.callsTo('playlist.playTrack')).toEqual([]);
  });

  test('隐藏时不读取，隐藏期间切曲再显示才读；隐藏使进行中的请求失效', async () => {
    const { store, active, target, host, state } = await setup(false);
    expect(host.callsTo('metadata.read')).toEqual([]);
    const chosen = makeTrack({ path: 'file://E:/chosen.flac' });
    target.select(chosen);
    await flush();
    expect(host.callsTo('metadata.read')).toEqual([]);
    const held = host.hold('metadata.read');
    store.set(active, true);
    await flush();
    store.set(active, false);
    held.respond(0);
    await flush();
    expect(state().metadata.status).toBe('idle');
    store.set(active, true);
    await flush();
    held.respond(0);
    await flush();
    expect(state().metadata.status).toBe('ready');
  });

  test('缺组件与读取失败分开，不能把缺组件误记成零播放', async () => {
    const host = infoHost();
    host.answer('config.getComponents', { success: true, count: 0, components: [] });
    const { service, state } = await setup(true, host);
    expect(state().statistics).toEqual({ status: 'unavailable' });
    expect(host.callsTo('playcount.get')).toEqual([]);
    host.answer('metadata.readRaw', hostFailure('OPERATION_FAILED'));
    service.refresh();
    await flush();
    expect(state().metadata).toEqual({ status: 'failed' });
    host.answer('metadata.readRaw', {
      success: true,
      path: INFO_TRACK.handle,
      tags: {},
      source: 'file',
      info: { duration: 0, bitrate: 0, sampleRate: 0, channels: 0, codec: '' },
    });
    service.refresh();
    await flush();
    expect(state().metadata).toMatchObject({ status: 'ready', value: { tags: {} } });
    expect(state().tagSource).toBe('file');
  });

  test('视频文件读容器的视频轨，没有视频轨时记为不适用；音频文件不读容器', async () => {
    const { host, store, playing, state } = await setup();
    expect(state().video.status).toBe('notApplicable');
    expect(host.callsTo('media.getContainerInfo')).toEqual([]);
    const container = {
      success: true as const,
      recognized: true,
      attachments: [],
      tracks: [
        { id: '1', type: 'audio' as const, codec: 'A_AAC' },
        { id: '2', type: 'video' as const, codec: 'V_VP9', width: 1920, height: 1080 },
      ],
    };
    host.answer('media.getContainerInfo', container);
    store.set(
      playing,
      makeTrack({ path: 'E:\\movie.mkv', handle: 'E:\\movie.mkv|subsong:2', subsong: 2 }),
    );
    await flush();
    expect(state().video).toMatchObject({
      status: 'ready',
      value: { codec: 'V_VP9', width: 1920 },
    });
    expect(host.callsTo('media.getContainerInfo')).toEqual([{ path: 'E:\\movie.mkv|subsong:2' }]);

    host.answer('media.getContainerInfo', { ...container, tracks: [container.tracks[0]] });
    store.set(playing, makeTrack({ path: 'E:\\music.mp4', handle: 'E:\\music.mp4' }));
    await flush();
    expect(state().video.status).toBe('notApplicable');
  });

  test('在线视频按后端报的画面参数出「视频」节，行与本地一致；曲目信息晚到时补读，不带画面的在线曲目不出；读不到时记失败', async () => {
    const ID = 'BV18q1pzLEag_43955063261';
    const host = installFakeHost();
    answerTrackInfo(host);
    const store = createStore();
    const tracks = startOnlineTracks(store, { tracks: async () => [] });
    const playing = atom<Track | null>(null);
    const target = createTrackInfoTarget(store, playing);
    const asked: MusicRef[] = [];
    let answer = async (): Promise<MusicVideoFormat | null> => ({
      codecs: 'avc1.640033',
      width: 852,
      height: 480,
      frameRate: 30000 / 1001,
      bitrate: 838445,
      dynamicRange: 'sdr',
      tier: { id: 32, name: '480P 标清' },
    });
    const service = startTrackInfo(
      store,
      {
        track: target.track,
        active: atom(true),
        videoFormat: (ref) => {
          asked.push(ref);
          return answer();
        },
      },
      host.fb,
    );
    onTestFinished(() => {
      service.dispose();
      tracks.dispose();
    });
    await service.ready;
    const state = () => store.get(service.state);
    const online = (id: string, video: boolean): MusicTrack => ({
      ref: { platform: 'bl', id },
      title: '演唱会',
      subtitle: null,
      artists: [],
      album: null,
      durationMs: 1000,
      artwork: null,
      qualities: ['128k'],
      access: null,
      ...(video ? { video: { qualities: [480] } } : {}),
    });
    const play = (id: string) =>
      store.set(
        playing,
        makeTrack({ path: `http://127.0.0.1:5123/music/stream/bl/${id}.m4a?q=128k` }),
      );

    play(ID);
    await flush();
    expect(state().video.status).toBe('notApplicable');
    expect(infoSections(state().track, state().video)).not.toContain('video');
    tracks.remember([online(ID, true)]);
    await expect.poll(() => state().video.status).toBe('ready');
    expect(asked).toEqual([{ platform: 'bl', id: ID }]);
    expect(infoSections(state().track, state().video)).toContain('video');
    expect(
      trackInfoRows(state(), 'video', t, 'en').map(({ label, values }) => [label, values]),
    ).toEqual([
      ['trackInfo.videoTier', ['480P 标清']],
      ['trackInfo.codec', ['H.264']],
      ['trackInfo.resolution', ['852 × 480']],
      ['trackInfo.frameRate', ['29.97 fps']],
      ['trackInfo.bitrate', ['838 kbps']],
      ['trackInfo.dynamicRange', ['SDR']],
    ]);

    tracks.remember([online('BV1audio_1', false)]);
    play('BV1audio_1');
    await flush();
    expect(infoSections(state().track, state().video)).not.toContain('video');

    answer = () => Promise.reject(new Error('限流'));
    tracks.remember([online('BV1other_2', true)]);
    play('BV1other_2');
    await expect.poll(() => state().video.status).toBe('failed');
    expect(infoSections(state().track, state().video)).toContain('video');
  });

  test('在线曲目停留片刻才取资料与播放次数，连续换选时只取最后一首；一样取不到不影响另一样', async () => {
    const host = infoHost();
    const store = createStore();
    const playing = atom<Track | null>(null);
    const asked: string[] = [];
    let facts: () => Promise<MusicFacts | null> = async () => ({
      likes: 3,
      comments: 1,
      staff: [],
    });
    const service = startTrackInfo(
      store,
      {
        track: playing,
        active: atom(true),
        facts: (ref) => {
          asked.push(ref.id);
          return facts();
        },
        plays: async () => 47,
      },
      host.fb,
    );
    onTestFinished(() => service.dispose());
    await service.ready;
    const state = () => store.get(service.state);
    const play = (id: string) =>
      store.set(
        playing,
        makeTrack({ path: `http://127.0.0.1:5123/music/stream/wy/${id}.flac?q=flac` }),
      );
    for (const id of ['1', '2', '3']) play(id);
    await expect.poll(() => state().facts).toMatchObject({ status: 'ready', value: { likes: 3 } });
    expect(asked).toEqual(['3']);
    expect(state().plays).toEqual({ status: 'ready', value: 47 });

    facts = () => Promise.reject(new Error('限流'));
    play('4');
    await expect.poll(() => state().facts.status).toBe('failed');
    expect(state().plays).toEqual({ status: 'ready', value: 47 });
    facts = async () => null;
    play('5');
    await expect.poll(() => state().facts.status).toBe('notApplicable');
  });

  test('同一首重新报来时保留已读到的内容、不再请求，只换曲目本身的字段', async () => {
    const local = await setup();
    const before = local.state();
    const reads = local.host.calls.length;
    local.store.set(local.playing, { ...INFO_TRACK, bitrate: 901 });
    expect(local.state()).toEqual({ ...before, track: { ...INFO_TRACK, bitrate: 901 } });
    await flush();
    expect(local.host.calls).toHaveLength(reads);

    const store = createStore();
    const song = (quality: string) =>
      makeTrack({ path: `http://127.0.0.1:5123/music/stream/wy/7.flac?q=${quality}` });
    const playing = atom<Track | null>(song('flac'));
    const facts = vi.fn(async (): Promise<MusicFacts> => ({ likes: 3, comments: 1, staff: [] }));
    const host = infoHost();
    const service = startTrackInfo(
      store,
      { track: playing, active: atom(true), facts, plays: async () => 2 },
      host.fb,
    );
    onTestFinished(() => service.dispose());
    await service.ready;
    await expect.poll(() => store.get(service.state).facts.status).toBe('ready');
    store.set(playing, song('320k'));
    host.emit('metadb:changed', MANY_CHANGED);
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(store.get(service.state)).toMatchObject({
      track: { path: song('320k').path },
      facts: { status: 'ready' },
      plays: { status: 'ready', value: 2 },
    });
    expect(facts).toHaveBeenCalledTimes(1);
  });

  test('读到过的平台介绍在同一首上留着，藏起再显示不重取', async () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const store = createStore();
    const active = atom(true);
    const about = vi.fn(() =>
      Promise.resolve({
        genres: [],
        language: null,
        bpm: 80,
        tags: [],
        screen: [],
        awards: [],
        similar: [],
        playlists: [],
      }),
    );
    const track = makeTrack({ path: 'http://127.0.0.1:5123/music/stream/am/7.flac?q=flac' });
    const service = startTrackInfo(
      store,
      { track: atom<Track | null>(track), active, about },
      infoHost().fb,
    );
    onTestFinished(() => service.dispose());
    await vi.advanceTimersByTimeAsync(400);
    expect(store.get(service.state).about.status).toBe('ready');
    store.set(active, false);
    store.set(active, true);
    expect(store.get(service.state).about.status).toBe('ready');
    await vi.advanceTimersByTimeAsync(400);
    expect(about).toHaveBeenCalledTimes(1);
  });

  test('标签或统计变了就重读，读到之前留着原来的内容', async () => {
    const { host, state } = await setup();
    const held = host.hold('metadata.read');
    host.answer('playcount.get', {
      success: true,
      count: 1,
      results: [{ path: INFO_TRACK.path, success: true, playCount: 13, inLibrary: true }],
    });
    const reads = host.callsTo('metadata.read').length;
    host.emit('metadb:changed', MANY_CHANGED);
    await expect.poll(() => host.callsTo('metadata.read').length).toBe(reads + 1);
    await flush();
    expect(state().metadata).toMatchObject({ status: 'ready', value: { tags: INFO_TAGS } });
    expect(state().statistics).toMatchObject({ status: 'ready', value: { playCount: 13 } });
    const info = { duration: 1, bitrate: 1, sampleRate: 1, channels: 1, codec: 'FLAC' };
    held.respond(0, { success: true, path: INFO_TRACK.handle, tags: { TITLE: '改过' }, info });
    await flush();
    expect(state().metadata).toMatchObject({ value: { tags: { TITLE: '改过' } } });
  });

  test('网络流不发本地请求，复制 URL 可用、打开文件夹不可用', async () => {
    const { host, target, state, service } = await setup(false, infoHost(), true);
    target.select(makeTrack({ path: 'https://radio.example/live' }));
    await flush();
    expect(await service.openFolder()).toBe(false);
    expect(host.callsTo('metadata.read')).toEqual([]);
    expect(host.callsTo('file.getInfo')).toEqual([]);
    expect(state().track?.path).toBe('https://radio.example/live');
    expect(await service.copy('https://radio.example/live')).toBe(true);
  });

  test('可见的网络流也跳过元数据、字段求值、评分和统计读取', async () => {
    const { host, target, state } = await setup(true, infoHost(), true);
    const previous = [
      'metadata.read',
      'file.getInfo',
      'playcount.get',
      'titleformat.evalFields',
    ] as const;
    const counts = previous.map((method) => host.callsTo(method).length);
    target.select(makeTrack({ path: 'mms://radio.example/live' }));
    await flush();
    expect(previous.map((method) => host.callsTo(method).length)).toEqual(counts);
    expect(state().metadata.status).toBe('notApplicable');
    expect(state().statistics.status).toBe('notApplicable');
  });

  test('复制保留原始字段和多值；失败提示可恢复；文件夹调用不带子曲目后缀', async () => {
    const { host, service, store, target } = await setup();
    const notice = () => store.get(briefNoticeAtom)?.text;
    expect(await service.copyTags()).toBe(true);
    const call = host.callsTo('clipboard.write').at(-1);
    expect(JSON.parse(String(call?.['text']))).toEqual(INFO_TAGS);
    expect(notice()).toBe('trackInfo.copied');
    host.answer('clipboard.write', hostFailure('OPERATION_FAILED'));
    expect(await service.copy('x')).toBe(false);
    expect(notice()).toBe('trackInfo.copyFailed');
    host.answer('clipboard.write', { success: true });
    await service.copy('ok');
    expect(notice()).toBe('trackInfo.copied');
    target.select(makeTrack({ path: 'file://E:/album.cue', subsong: 2 }));
    await flush();
    expect(await service.openFolder()).toBe(true);
    expect(host.callsTo('shell.showInExplorer').at(-1)).toEqual({ path: 'E:/album.cue' });
  });

  test('复制全部字段时补读文件信息，等已发出的读取都答回', async () => {
    const { host, service, state } = await setup();
    const held = host.hold('file.getInfo');
    const copying = service.copyAll(t, 'en');
    await flush();
    expect(state().copying).toBe(true);
    expect(await service.copyAll(t, 'en')).toBe(false);
    expect(host.callsTo('clipboard.write')).toEqual([]);
    expect(held.pending).toHaveLength(1);
    held.respond(0);
    expect(await copying).toBe(true);
    const data = JSON.parse(String(host.callsTo('clipboard.write').at(-1)?.['text']));
    expect(data).toMatchObject({
      Metadata: { Title: 'Feather', Artist: ['Nujabes', 'Cise Starr, Akin'], Rating: '4' },
      Audio: { Duration: '2:55', Codec: 'FLAC', 'Sample rate': '44.1 kHz' },
      'File and location': { 'File size': '19.07 MiB' },
      'Playback records': { 'Play count': '12' },
      ReplayGain: { 'Track gain': '-7.25 dB' },
      'All tags': INFO_TAGS,
    });
    expect(state().copying).toBe(false);
  });

  test.each(['switch', 'hide', 'dispose'])(
    '全部字段读取期间 %s 不写入过期剪贴板',
    async (action) => {
      const { host, service, store, active, target } = await setup();
      const held = host.hold('file.getInfo');
      const copying = service.copyAll(t, 'en');
      await flush();
      if (action === 'switch') target.select(makeTrack({ path: 'file://E:/next.flac' }));
      if (action === 'hide') store.set(active, false);
      if (action === 'dispose') service.dispose();
      held.respond(0);
      expect(await copying).toBe(false);
      expect(host.callsTo('clipboard.write')).toEqual([]);
    },
  );

  test('全部字段保留不可用状态；网络流不读取同步文件接口，真实空值可复制', async () => {
    const host = infoHost();
    host.answer('config.getComponents', { success: true, count: 0, components: [] });
    host.answer('file.getInfo', hostFailure('OPERATION_FAILED'));
    const { service, target } = await setup(true, host);
    expect(await service.copyAll(t, 'en')).toBe(true);
    expect(JSON.parse(String(host.callsTo('clipboard.write').at(-1)?.['text']))).toMatchObject({
      'Playback records': 'Playback statistics unavailable',
      'File and location': { 'File size': 'Unknown' },
    });
    const methods = [
      'metadata.read',
      'titleformat.evalFields',
      'file.getInfo',
      'playcount.get',
    ] as const;
    const before = methods.map((method) => host.callsTo(method).length);
    target.select(makeTrack({ path: 'https://radio.example/live' }));
    expect(await service.copyAll(t, 'en')).toBe(true);
    expect(methods.map((method) => host.callsTo(method).length)).toEqual(before);
    expect(JSON.parse(String(host.callsTo('clipboard.write').at(-1)?.['text']))).toMatchObject({
      'File and location': { Path: 'https://radio.example/live' },
    });
    expect(await service.copy('')).toBe(true);
    expect(host.callsTo('clipboard.write').at(-1)?.['text']).toBe('');
  });

  test('同一文件的其他分轨事件不重读；目标变化事件刷新，释放后应答不落地', async () => {
    const { host, service, target, state } = await setup();
    const cue = makeTrack({ path: 'file://E:/album.cue', subsong: 2 });
    target.select(cue);
    await flush();
    const held = host.hold('metadata.read');
    host.emit('metadb:changed', {
      tracks: [{ handle: 'E:/album.cue|subsong:1', path: 'E:/album.cue', subsong: 1 }],
      handles: ['E:/album.cue|subsong:1'],
      count: 1,
      fromHook: false,
      truncated: false,
      timestamp: Date.now(),
    });
    await new Promise((resolve) => setTimeout(resolve, 90));
    expect(held.pending).toEqual([]);
    host.emit('metadb:changed', {
      tracks: [{ handle: cue.handle, path: cue.absolutePath, subsong: 2 }],
      handles: [cue.handle],
      count: 1,
      fromHook: true,
      truncated: false,
      timestamp: Date.now(),
    });
    await new Promise((resolve) => setTimeout(resolve, 90));
    expect(held.pending).toHaveLength(1);
    const before = state().metadata;
    expect(before.status).toBe('ready');
    service.dispose();
    held.respond(0);
    await flush();
    expect(state().metadata).toBe(before);
    expect(host.listenerCount('metadb:changed')).toBe(0);
    expect(host.listenerCount('metadata:writeComplete')).toBe(0);
  });
});
