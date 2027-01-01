import { atom, type Atom } from 'jotai/vanilla';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { startLitBeats, type LitBeat } from '../../../src/playback/litBeats.ts';
import { flush, startPlayingTrack } from '../../fixtures/playingTrack.ts';
import { makeTrack } from '../../fixtures/tracks.ts';

beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }));
afterEach(() => void vi.useRealTimers());

const TRACK = makeTrack({ path: 'file://E:/Music/a.flac', duration: 200 });
const OTHER = makeTrack({ path: 'file://E:/Music/b.flac', duration: 200 });
const BEATS = Array.from({ length: 200 }, (_, at): LitBeat => ({ time: at + 0.5, kind: 'main' }));

/** 正在播放一首歌，位置按假时钟走，每秒一个拍点 */
async function setup() {
  const player = await startPlayingTrack();
  player.play(TRACK);
  player.host.emit('playback:stateChanged', {
    state: 'playing',
    position: 0,
    duration: 200,
    canSeek: true,
    hostTime: 0,
  });
  await flush();
  const { store } = player;
  let offset = 0;
  const times = atom<readonly LitBeat[] | null>(BEATS);
  const visible = atom(true);
  let wanted: Atom<boolean> | null = null;
  const service = startLitBeats(store, {
    times,
    visible,
    clock: { position: () => offset + performance.now() / 1000 },
    analyse: (request) => {
      wanted = request;
      return { dispose: () => void (wanted = null) };
    },
  });
  let count = 0;
  return {
    ...player,
    times,
    visible,
    service,
    watch: () => service.watch(() => void (count += 1)),
    /** 往后播 `seconds` 秒，答其间通知了几次 */
    advance(seconds: number): number {
      const before = count;
      vi.advanceTimersByTime(seconds * 1000);
      return count - before;
    },
    jump: (seconds: number) => void (offset += seconds),
    analysing: () => wanted !== null && store.get(wanted),
    requested: () => wanted !== null,
  };
}

test('每个拍点通知一次，注销后不再通知', async () => {
  const { watch, advance } = await setup();
  const stop = watch();
  expect(advance(5)).toBe(5);
  stop();
  expect(advance(5)).toBe(0);
});

test('主光与补光按同一时钟通知，补光力度原样传给播放栏', async () => {
  const { store, times, service, advance } = await setup();
  const sequence: LitBeat[] = [
    { time: 0.5, kind: 'main' },
    { time: 1.034, kind: 'fill', strength: 0.65 },
    { time: 1.568, kind: 'main' },
  ];
  store.set(times, sequence);
  const seen: LitBeat[] = [];
  const unsubscribe = service.watch((beat) => seen.push(beat));
  advance(0.8);
  expect(seen).toEqual(sequence.slice(0, 1));
  advance(0.5);
  expect(seen).toEqual(sequence.slice(0, 2));
  advance(0.5);
  expect(seen).toEqual(sequence);
  unsubscribe();
});

test('跳过补光时不追闪，恢复可见时只响应后续的拍点', async () => {
  const { store, times, visible, service, advance, jump } = await setup();
  const seen: LitBeat[] = [];
  store.set(times, [
    { time: 0.5, kind: 'main' },
    { time: 1, kind: 'fill', strength: 0.8 },
    { time: 1.5, kind: 'main' },
    { time: 2, kind: 'fill', strength: 0.5 },
    { time: 2.5, kind: 'main' },
  ]);
  const unsubscribe = service.watch((beat) => seen.push(beat));
  jump(1);
  advance(0.7);
  store.set(visible, false);
  advance(0.5);
  store.set(visible, true);
  advance(0.5);
  expect(seen).toEqual([
    { time: 1.5, kind: 'main' },
    { time: 2.5, kind: 'main' },
  ]);
  unsubscribe();
});

test('跳转略过的拍点不补', async () => {
  const { watch, advance, jump } = await setup();
  watch();
  advance(2);
  jump(60);
  expect(advance(3)).toBe(3);
  jump(-30);
  expect(advance(3)).toBe(3);
});

test('看不见、停止播放与没有拍点时不通知', async () => {
  const { watch, advance, store, visible, times, stop } = await setup();
  watch();
  store.set(visible, false);
  expect(advance(3)).toBe(0);
  store.set(visible, true);
  expect(advance(3)).toBe(3);
  store.set(times, null);
  expect(advance(3)).toBe(0);
  store.set(times, BEATS);
  stop();
  await flush();
  expect(advance(3)).toBe(0);
});

test('有使用方、并且播稳之后才分析，换曲重新等', async () => {
  const { watch, advance, analysing, requested, play } = await setup();
  expect(requested()).toBe(false);
  const stop = watch();
  expect(analysing()).toBe(false);
  advance(3);
  expect(analysing()).toBe(true);
  play(OTHER);
  await flush();
  expect(analysing()).toBe(false);
  advance(3);
  expect(analysing()).toBe(true);
  stop();
  expect(requested()).toBe(false);
});

test('播放 Apple Music 时立即请求拍点，换回普通曲目仍等待播放稳定', async () => {
  const { watch, play, analysing, advance } = await setup();
  watch();
  play(makeTrack({ path: 'http://127.0.0.1:5198/music/stream/am/45.m4a?q=flac24bit' }));
  await flush();
  expect(analysing()).toBe(true);
  play(OTHER);
  await flush();
  expect(analysing()).toBe(false);
  advance(3);
  expect(analysing()).toBe(true);
});

test('新一段鼓点到达时不漏掉刚经过的主光，也不重放旧拍', async () => {
  const { service, store, times, advance, jump } = await setup();
  const seen: LitBeat[] = [];
  const stop = service.watch((beat) => seen.push(beat));
  advance(0.28);
  jump(0.22);
  store.set(times, [...BEATS, { time: 201, kind: 'fill', strength: 0.7 }]);
  expect(seen).toEqual(BEATS.slice(0, 1));
  store.set(times, [...BEATS]);
  advance(0.2);
  expect(seen).toEqual(BEATS.slice(0, 1));
  stop();
});
