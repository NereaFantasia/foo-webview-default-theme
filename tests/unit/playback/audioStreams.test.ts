import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it } from 'vitest';
import {
  fileOf,
  startAudioStreams,
  type AudioStream,
  type AudioStreamsPlayback,
} from '../../../src/playback/audioStreams.ts';
import { makeTrack } from '../../fixtures/tracks.ts';
import { hostFailure, stringParam } from '../../fixtures/hostAnswers.ts';
import { installFakeHost, type UnitHost } from '../../fixtures/unitHost.ts';

const FILE = 'E:\\Videos\\two-audio.mkv';
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function stream(index: number, extra: Partial<AudioStream> = {}): AudioStream {
  return { index, default: index === 0, selected: index === 0, info: {}, ...extra };
}

const STREAMS = [stream(0), stream(1), stream(2)];

function start(streams: readonly AudioStream[] = STREAMS, playback?: AudioStreamsPlayback) {
  const host = installFakeHost();
  host.answer('audio.getAudioStreams', (params) => ({
    success: true,
    path: stringParam(params, 'path'),
    streams: [...streams],
  }));
  host.answer('audio.setAudioStream', (params) => ({
    success: true,
    path: stringParam(params, 'path'),
    selectedIndex: typeof params['index'] === 'number' ? params['index'] : 0,
    restarted: true,
  }));
  const store = createStore();
  const service = startAudioStreams(store, host.fb, playback);
  const entry = () => store.get(service.entries).get(FILE);
  return { host, store, service, entry };
}

function metadbChanged(host: UnitHost, handles: string[], fromHook = false) {
  host.emit('metadb:changed', {
    tracks: [],
    count: Math.max(1, handles.length),
    handles,
    truncated: false,
    fromHook,
    timestamp: 0,
  });
}

describe('音频流服务', () => {
  it('同一文件的各章节共用一次查询；最后一处不再用到时丢掉，再用到时重新查询', async () => {
    const { host, service, entry } = start();
    const first = service.retain(fileOf(`${FILE}|subsong:1`));
    const second = service.retain(fileOf(`${FILE}|subsong:2`));
    await settle();
    expect(host.callsTo('audio.getAudioStreams')).toEqual([{ path: FILE }]);
    expect(entry()).toEqual({ streams: STREAMS, selected: 0 });

    first();
    expect(entry()).toBeDefined();
    second();
    expect(entry()).toBeUndefined();
    service.retain(FILE);
    await settle();
    expect(host.callsTo('audio.getAudioStreams')).toHaveLength(2);
  });

  it('不再用到之后才到的查询应答不写入', async () => {
    const { host, service, entry } = start();
    const held = host.hold('audio.getAudioStreams');
    const release = service.retain(FILE);
    await settle();
    release();
    held.release();
    await settle();
    expect(entry()).toBeUndefined();
  });

  it('选一路按应答更新勾选；选回默认流时清除偏好，不记成序号', async () => {
    const { host, service, entry } = start();
    service.retain(FILE);
    await settle();
    await service.select(FILE, stream(1));
    expect(entry()?.selected).toBe(1);
    await service.select(FILE, stream(0));
    expect(entry()?.selected).toBe(0);
    expect(host.callsTo('audio.setAudioStream')).toEqual([
      { path: FILE, index: 1 },
      { path: FILE },
    ]);
  });

  it('切的是正在播的文件时按住当前进度，按宿主答的是否已重开交还；切别的文件不按住', async () => {
    const holds: number[] = [];
    const releases: boolean[] = [];
    const playing = atom({
      track: makeTrack({ path: FILE, handle: `${FILE}|subsong:2`, subsong: 2 }),
      position: 42,
    });
    const { host, store, service } = start(STREAMS, {
      state: playing,
      holdPosition: (position) => {
        holds.push(position);
        return (resumed) => releases.push(resumed);
      },
    });
    service.retain(FILE);
    await settle();
    await service.select(FILE, stream(1));
    expect(holds).toEqual([42]);
    expect(releases).toEqual([true]);

    host.answer('audio.setAudioStream', {
      success: true,
      path: FILE,
      selectedIndex: 2,
      restarted: false,
    });
    await service.select(FILE, stream(2));
    expect(releases).toEqual([true, false]);

    store.set(playing, { track: makeTrack({ path: 'E:\\other.mkv' }), position: 3 });
    await service.select(FILE, stream(1));
    expect(holds).toEqual([42, 42]);
  });

  it('连续切换只采用最后一次的应答', async () => {
    const { host, service, entry } = start();
    service.retain(FILE);
    await settle();
    const held = host.hold('audio.setAudioStream');
    const first = service.select(FILE, stream(1));
    const second = service.select(FILE, stream(2));
    await settle();
    held.respond(1, { success: true, path: FILE, selectedIndex: 2, restarted: true });
    await second;
    held.respond(0, { success: true, path: FILE, selectedIndex: 1, restarted: true });
    await first;
    expect(entry()?.selected).toBe(2);
  });

  it('文件不能选流时提示并重新查询，入口随结果隐藏；其他失败只提示', async () => {
    const { host, store, service, entry } = start();
    service.retain(FILE);
    await settle();
    host.answer('audio.setAudioStream', hostFailure('OPERATION_FAILED'));
    await service.select(FILE, stream(1));
    expect(store.get(service.notice)).toBe('failed');
    expect(entry()?.selected).toBe(0);

    service.clearNotice();
    host.answer('audio.setAudioStream', hostFailure('NOT_SUPPORTED'));
    host.answer('audio.getAudioStreams', { success: true, path: FILE, streams: [stream(0)] });
    await service.select(FILE, stream(1));
    await settle();
    expect(store.get(service.notice)).toBe('unsupported');
    expect(entry()?.streams).toHaveLength(1);
  });

  it('别处改了选择时跟着变：写入事件直接更新，文件的 metadb:changed 之后回读', async () => {
    const { host, service, entry } = start();
    service.retain(FILE);
    await settle();
    host.emit('audio:audioStreamChanged', { path: `${FILE}|subsong:3`, selectedIndex: 2 });
    expect(entry()?.selected).toBe(2);

    host.answer('audio.getAudioStreamSelection', { success: true, path: FILE, selectedIndex: 1 });
    metadbChanged(host, ['E:\\Music\\other.flac'], false);
    metadbChanged(host, [`${FILE}|subsong:1`], true);
    await settle();
    expect(host.callsTo('audio.getAudioStreamSelection')).toHaveLength(0);
    metadbChanged(host, [`${FILE}|subsong:1`]);
    await settle();
    expect(host.callsTo('audio.getAudioStreamSelection')).toEqual([{ path: FILE }]);
    expect(entry()?.selected).toBe(1);
  });
});
