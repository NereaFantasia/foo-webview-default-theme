import { atom } from 'jotai/vanilla';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { ANIMATED_COVER_PREF } from '../../../src/covers/animatedCover.ts';
import type { MotionVideoResult } from '../../../src/covers/appleMotionVideo.ts';
import {
  playingMotionAtom,
  startMotionCovers,
  wantPlayingMotion,
  type MotionCoversOptions,
} from '../../../src/covers/motionCover.ts';
import { onlineListKey, type OnlineListState } from '../../../src/playback/onlineLists.ts';
import { startOnlineTracks } from '../../../src/playback/onlineTracks.ts';
import type { MusicAlbum, MusicRef } from '../../../src/server/musicObjects.ts';
import { onlineAddress } from '../../../src/server/onlineAddress.ts';
import { musicAlbum, musicTrack } from '../../fixtures/music.ts';
import { flush, startPlayingTrack } from '../../fixtures/playingTrack.ts';
import { makeTrack } from '../../fixtures/tracks.ts';

const MOTION = { video: 'https://mvod.itunes.apple.com/a/one.m3u8', frame: null };
const am = (id: string): MusicRef => ({ platform: 'am', id });
const ok = (url: string): MotionVideoResult => ({ ok: true, url });

beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }));
afterEach(() => void vi.useRealTimers());

/** 起播放、在线曲目与动态封面三个服务；`albums` 是取得到的专辑 */
async function setup(
  options: Partial<MotionCoversOptions> & { readonly albums?: readonly MusicAlbum[] } = {},
) {
  const env = await startPlayingTrack();
  const { store } = env;
  const tracks = startOnlineTracks(store, { tracks: async () => [] });
  const states = atom<ReadonlyMap<string, OnlineListState>>(new Map());
  const wanted: string[] = [];
  const covers = startMotionCovers(store, {
    resolve: async (video) => ok(`${video}#mp4`),
    ...options,
    lists: {
      lists: states,
      want(list) {
        wanted.push(list.ref.id);
        const owner = options.albums?.find((album) => album.ref.id === list.ref.id) ?? null;
        const state: OnlineListState = {
          phase: 'ready',
          failure: null,
          owner,
          about: null,
          items: [],
          total: null,
          cursor: null,
          loadingMore: false,
          moreFailed: false,
        };
        store.set(states, new Map([[onlineListKey(list), state]]));
        return () => {};
      },
    },
  });
  onTestFinished(() => {
    covers.dispose();
    tracks.dispose();
    env.playback.dispose();
  });
  const settle = async () => {
    await vi.advanceTimersByTimeAsync(1000);
    await flush();
  };
  return {
    store,
    covers,
    wanted,
    settle,
    shown: () => store.get(playingMotionAtom),
    async play(id: string, album: MusicRef | null) {
      const ref: MusicRef = { platform: album?.platform ?? 'am', id };
      tracks.remember([musicTrack(id, { ref, album: album && { ref: album, title: '专辑' } })]);
      const path = onlineAddress(1, ref, 'flac');
      if (!path) throw new Error('没有占位地址');
      env.play(makeTrack({ path }));
      await flush();
    },
  };
}

describe('正在播放的在线曲目的动态封面', () => {
  it('有界面要播放时取所属专辑的短片，同一张专辑里换曲不中断，换专辑先撤下', async () => {
    const env = await setup({
      albums: [
        musicAlbum('1', { ref: am('1'), motion: MOTION }),
        musicAlbum('2', { ref: am('2') }),
      ],
    });
    await env.play('11', am('1'));
    await env.settle();
    expect(env.shown()).toBeNull();

    const release = wantPlayingMotion(env.store);
    await env.settle();
    expect(env.shown()).toBe(`${MOTION.video}#mp4`);
    await env.play('12', am('1'));
    expect(env.shown()).toBe(`${MOTION.video}#mp4`);

    await env.play('21', am('2'));
    expect(env.shown()).toBeNull();
    await env.settle();
    expect(env.shown()).toBeNull();

    release();
  });

  it('连续切歌时只取停下来的那一张；不是 Apple 的不取', async () => {
    const env = await setup({ albums: [musicAlbum('3', { ref: am('3'), motion: MOTION })] });
    wantPlayingMotion(env.store);
    await env.play('11', am('1'));
    await env.play('21', am('2'));
    await env.play('31', am('3'));
    await env.settle();
    expect(env.wanted).toEqual(['3']);
    expect(env.shown()).not.toBeNull();

    await env.play('41', { platform: 'wy', id: '4' });
    await env.settle();
    expect(env.wanted).toEqual(['3']);
    expect(env.shown()).toBeNull();
  });

  it('没换曲时重新打开界面不再等防抖', async () => {
    const env = await setup({ albums: [musicAlbum('1', { ref: am('1'), motion: MOTION })] });
    const release = wantPlayingMotion(env.store);
    await env.play('11', am('1'));
    await env.settle();
    release();
    expect(env.shown()).toBeNull();

    wantPlayingMotion(env.store);
    await vi.advanceTimersByTimeAsync(0);
    await flush();
    expect(env.shown()).toBe(`${MOTION.video}#mp4`);
  });

  it('关掉「动态封面」立即撤下', async () => {
    const env = await setup({ albums: [musicAlbum('1', { ref: am('1'), motion: MOTION })] });
    wantPlayingMotion(env.store);
    await env.play('11', am('1'));
    await env.settle();
    expect(env.shown()).not.toBeNull();
    ANIMATED_COVER_PREF.set(env.store, false, null);
    expect(env.shown()).toBeNull();
  });
});

describe('解析短片地址', () => {
  it('同一段只解析一次；失败后到重试时间才再试', async () => {
    let answer: MotionVideoResult = { ok: false, retryAt: Date.now() + 60_000 };
    const resolve = vi.fn(async () => answer);
    const { covers } = await setup({ resolve });
    expect(await covers.videoOf(MOTION)).toBeNull();
    expect(await covers.videoOf(MOTION)).toBeNull();
    expect(resolve).toHaveBeenCalledTimes(1);

    answer = ok('https://example.com/a.mp4');
    vi.setSystemTime(Date.now() + 61_000);
    expect(await Promise.all([covers.videoOf(MOTION), covers.videoOf(MOTION)])).toEqual([
      'https://example.com/a.mp4',
      'https://example.com/a.mp4',
    ]);
    expect(await covers.videoOf(MOTION)).toBe('https://example.com/a.mp4');
    expect(resolve).toHaveBeenCalledTimes(2);
  });

  it('图块取比详情页小的一档，铺满窗口高的取大的一档，各档各留各的', async () => {
    const { covers } = await setup({
      resolve: async (_video, width) => ok(`https://example.com/${width}.mp4`),
    });
    const page = await covers.videoOf(MOTION);
    const tile = await covers.videoOf(MOTION, 'tile');
    const widthOf = (url: string | null) => Number(/(\d+)\.mp4$/.exec(url ?? '')?.[1]);
    expect(widthOf(tile)).toBeLessThan(widthOf(page));
    expect(widthOf(await covers.videoOf(MOTION, 'full'))).toBeGreaterThan(widthOf(page));
    expect(await covers.videoOf(MOTION)).toBe(page);
  });

  it('分成多个文件的按顺序拼成一个，有一个取不到就算失败；服务停掉时收回', async () => {
    const made: Blob[] = [];
    const create = vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      made.push(blob as Blob);
      return 'blob:joined';
    });
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    onTestFinished(() => {
      create.mockRestore();
      revoke.mockRestore();
    });
    const { covers } = await setup({
      request: async (url) =>
        String(url).endsWith('gone')
          ? new Response('', { status: 404 })
          : new Response(String(url)),
      resolve: async (video, _width, join) => {
        const url = await join(video.endsWith('bad') ? ['init', 'gone'] : ['init', 'one', 'two']);
        return url ? ok(url) : { ok: false, retryAt: Date.now() + 1000 };
      },
    });
    expect(await covers.videoOf(MOTION)).toBe('blob:joined');
    expect(await made[0]?.text()).toBe('initonetwo');
    expect(await covers.videoOf({ video: 'https://example.com/bad', frame: null })).toBeNull();
    covers.dispose();
    await flush();
    expect(revoke).toHaveBeenCalledWith('blob:joined');
  });
});
