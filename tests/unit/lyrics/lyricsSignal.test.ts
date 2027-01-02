import { atom, createStore } from 'jotai/vanilla';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LyricsSourceName } from '../../../src/lyrics/lyricsArchive.ts';
import type { LyricsState } from '../../../src/lyrics/lyricsService.ts';
import { FOUND_MS, lyricsSignalAtom, startLyricsSignal } from '../../../src/lyrics/lyricsSignal.ts';
import { SPIN_AFTER_MS } from '../../../src/kit/spinDelay.ts';

const loading = (stage: 'local' | 'online' = 'online'): LyricsState => ({
  status: 'loading',
  key: 'k',
  stage,
});
const ready = (source: LyricsSourceName): LyricsState => ({
  status: 'ready',
  key: 'k',
  source,
  content: { kind: 'plain', lines: ['词'] },
});
const missing: LyricsState = { status: 'missing', key: 'k', reason: 'online' };

function setup(first: LyricsState = { status: 'idle' }) {
  const store = createStore();
  const state = atom<LyricsState>(first);
  const subject = atom('一');
  const service = startLyricsSignal(store, { state, subject });
  return {
    set: (next: LyricsState) => store.set(state, next),
    /** 换曲：曲目先换，歌词状态随后变 */
    change(next: LyricsState, name = '二') {
      store.set(subject, name);
      store.set(state, next);
    },
    shown: () => store.get(lyricsSignalAtom),
    stop: () => service.dispose(),
  };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('歌词键的转圈与来源标识', () => {
  it('取得慢时转圈，取到后短暂显示来源，再回到平时', () => {
    const env = setup();
    env.change(loading('local'));
    vi.advanceTimersByTime(SPIN_AFTER_MS / 2);
    // 读完本地接着联网，仍是同一次读取，计时不从头来
    env.set(loading('online'));
    expect(env.shown()).toEqual({ kind: 'rest' });
    vi.advanceTimersByTime(SPIN_AFTER_MS / 2);
    expect(env.shown()).toEqual({ kind: 'searching' });
    env.set(ready('qq'));
    expect(env.shown()).toEqual({ kind: 'found', source: 'qq' });
    vi.advanceTimersByTime(FOUND_MS);
    expect(env.shown()).toEqual({ kind: 'rest' });
  });

  it('换曲后很快取到的不转圈，也不显示来源', () => {
    const env = setup(ready('embedded'));
    env.change(loading());
    vi.advanceTimersByTime(SPIN_AFTER_MS - 1);
    env.set(ready('netease'));
    expect(env.shown()).toEqual({ kind: 'rest' });
    vi.advanceTimersByTime(SPIN_AFTER_MS);
    expect(env.shown()).toEqual({ kind: 'rest' });
  });

  it('同一首重新读取、换用另一份歌词时，再快也显示来源', () => {
    const env = setup(ready('embedded'));
    env.set(loading('local'));
    env.set(ready('kugou'));
    expect(env.shown()).toEqual({ kind: 'found', source: 'kugou' });
    vi.advanceTimersByTime(FOUND_MS);
    env.set(ready('lrclib'));
    expect(env.shown()).toEqual({ kind: 'found', source: 'lrclib' });
  });

  it('同一份歌词重新写入状态时不显示来源', () => {
    const same = ready('qq');
    const env = setup(same);
    env.set({ ...same });
    expect(env.shown()).toEqual({ kind: 'rest' });
  });

  it('开关制作名单的显示时不显示来源', () => {
    const whole = ready('qq');
    const env = setup(whole);
    if (whole.status !== 'ready') throw new Error('缺少歌词');
    env.set({ ...whole, content: { kind: 'plain', lines: [] }, original: whole.content });
    expect(env.shown()).toEqual({ kind: 'rest' });
    env.set(whole);
    expect(env.shown()).toEqual({ kind: 'rest' });
  });

  it('没找到时直接回到平时', () => {
    const env = setup(loading());
    vi.advanceTimersByTime(SPIN_AFTER_MS);
    expect(env.shown()).toEqual({ kind: 'searching' });
    env.set(missing);
    expect(env.shown()).toEqual({ kind: 'rest' });
  });

  it('显示来源或转圈途中换曲，立刻回到平时，重新计时', () => {
    const env = setup(loading());
    vi.advanceTimersByTime(SPIN_AFTER_MS);
    env.set(ready('qq'));
    env.change(loading('local'));
    expect(env.shown()).toEqual({ kind: 'rest' });
    vi.advanceTimersByTime(SPIN_AFTER_MS);
    expect(env.shown()).toEqual({ kind: 'searching' });
    env.change(loading('local'), '三');
    expect(env.shown()).toEqual({ kind: 'rest' });
  });

  it('歌词界面打开后才开始取的，按快慢决定，不算重新读取', () => {
    const env = setup({ status: 'waiting', key: 'k' });
    env.set(loading());
    env.set(ready('qq'));
    expect(env.shown()).toEqual({ kind: 'rest' });
  });

  it('停止后回到平时，不再有动静', () => {
    const env = setup(loading());
    vi.advanceTimersByTime(SPIN_AFTER_MS);
    env.stop();
    expect(env.shown()).toEqual({ kind: 'rest' });
    env.set(ready('qq'));
    vi.advanceTimersByTime(SPIN_AFTER_MS);
    expect(env.shown()).toEqual({ kind: 'rest' });
  });
});
