import { createStore } from 'jotai/vanilla';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  chooseSleepFinishTrack,
  sleepEndTextAtom,
  sleepTimerAtom,
  startSleepTimer,
} from '../../../src/playback/sleepTimer.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

const MINUTE = 60_000;

beforeEach(() => void vi.useFakeTimers({ now: new Date(2026, 0, 1, 23, 0) }));
afterEach(() => void vi.useRealTimers());

function setup(state: 'playing' | 'paused' | 'stopped' = 'playing') {
  const host = installFakeHost();
  host.answer('playback.getState', { success: true, state, canSeek: true, canPause: true });
  const store = createStore();
  const timer = startSleepTimer(store, host.fb);
  onTestFinished(() => timer.dispose());
  const stops = () =>
    host.calls
      .map(({ method }) => method)
      .filter((method) => /^playback\.(pause|setStopAfterCurrent)$/.test(method));
  return { host, store, timer, stops };
}

describe('startSleepTimer', () => {
  it('到时间请宿主播完当前曲目后停止，定时随即清除', async () => {
    const { host, store, timer, stops } = setup();
    timer.set(30);
    expect(store.get(sleepEndTextAtom)).toContain('30');
    await vi.advanceTimersByTimeAsync(30 * MINUTE - 1);
    expect(stops()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(host.callsTo('playback.setStopAfterCurrent')).toEqual([{ enabled: true }]);
    expect(store.get(sleepTimerAtom)).toBeNull();
    expect(store.get(sleepEndTextAtom)).toBe('');
  });

  it('不要求播完当前曲目时到时间直接暂停', async () => {
    const { store, timer, stops } = setup();
    chooseSleepFinishTrack(store, false);
    timer.set(15);
    await vi.advanceTimersByTimeAsync(15 * MINUTE);
    expect(stops()).toEqual(['playback.pause']);
  });

  it('改选时长从头计时，取消后不再停止', async () => {
    const { timer, stops } = setup();
    timer.set(15);
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    timer.set(30);
    await vi.advanceTimersByTimeAsync(20 * MINUTE);
    expect(stops()).toEqual([]);
    timer.set(null);
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(stops()).toEqual([]);
  });

  it('到时间时没在播放就什么也不做', async () => {
    const { timer, stops } = setup('paused');
    timer.set(15);
    await vi.advanceTimersByTimeAsync(15 * MINUTE);
    expect(stops()).toEqual([]);
  });

  it('电脑睡过了时刻，醒来后不中断正在听的音乐', async () => {
    const { store, timer, stops } = setup();
    timer.set(15);
    vi.setSystemTime(Date.now() + 8 * 60 * MINUTE);
    await vi.advanceTimersByTimeAsync(15 * MINUTE);
    expect(stops()).toEqual([]);
    expect(store.get(sleepTimerAtom)).toBeNull();
  });
});
