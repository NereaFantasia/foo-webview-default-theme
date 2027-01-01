// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FocusCue } from '../../../../src/lyrics/focus/focusCues.ts';
import { strengthOf } from '../../../../src/lyrics/focus/focusMotion.ts';
import {
  startFocusStage,
  type FocusSettings,
  type FocusStage,
} from '../../../../src/lyrics/focus/focusStage.ts';
import type { LyricsClockFace } from '../../../../src/lyrics/lyricsDriver.ts';

// 换句的时机与收尾。动画由浏览器推进，这里只有够用的替身；画面在浏览器用例里核对

type Change = Parameters<Parameters<LyricsClockFace['onChange']>[0]>[0];

/** 还没播完的动画；`finish()` 让退场播完 */
let playing: { finish: () => void }[] = [];
let resize: () => void = () => undefined;
let host: HTMLElement;
let size = { width: 1280, height: 800 };

interface TestClock extends Omit<LyricsClockFace, 'state'> {
  state: LyricsClockFace['state'];
  readonly listeners: ReadonlySet<(change: Change) => void>;
  /** 换到这个位置与状态，并通知监听 */
  move(position: number, state?: LyricsClockFace['state'], reason?: Change['reason']): void;
}

function createClock(): TestClock {
  const listeners = new Set<(change: Change) => void>();
  let origin = 0;
  let base = performance.now();
  const clock: TestClock = {
    state: 'playing',
    position: () =>
      clock.state === 'playing' ? origin + (performance.now() - base) / 1000 : origin,
    onChange(listener: (change: Change) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    listeners,
    move(position, state = clock.state, reason = 'seek') {
      origin = position;
      base = performance.now();
      clock.state = state;
      for (const listener of listeners) listener({ reason, state, position });
    },
  };
  return clock;
}

const cue = (text: string, start: number, end: number, more: Partial<FocusCue> = {}): FocusCue => ({
  text,
  words: [{ text, start, end, gap: 'row' }],
  backing: null,
  subs: [],
  foot: '',
  quiet: false,
  start,
  end,
  ...more,
});
const CUES = [cue('一', 1, 3), cue('二', 3, 5), cue('三', 20, 22)];
const SETTINGS: FocusSettings = {
  cues: CUES,
  motion: 'depth',
  reduced: false,
  scale: 1,
  offset: 0,
  fontFamily: '',
  fontWeight: null,
  unsung: 0.34,
  translationSize: 0.34,
  speed: 1,
  interlude: true,
};

/** 画面上还没退场的一句；换句途中旧句在前、新句在后 */
const current = (): string | undefined =>
  [...host.children].at(-1)?.querySelector('[data-focus-text]')?.textContent ?? undefined;
const texts = (): number => host.childElementCount;
const settleExits = async (): Promise<void> => {
  for (const one of playing) one.finish();
  await vi.advanceTimersByTimeAsync(0);
};

let stage: FocusStage;
function start(settings: Partial<FocusSettings> = {}, position = 0) {
  const clock = createClock();
  clock.move(position);
  stage = startFocusStage(host, clock);
  stage.update({ ...SETTINGS, ...settings });
  stage.setActive(true);
  return clock;
}

beforeEach(() => {
  vi.useFakeTimers();
  playing = [];
  size = { width: 1280, height: 800 };
  host = document.createElement('div');
  Object.defineProperties(host, {
    clientWidth: { get: () => size.width },
    clientHeight: { get: () => size.height },
  });
  document.body.replaceChildren(host);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  Object.defineProperty(document, 'fonts', { configurable: true, value: new EventTarget() });
  Element.prototype.getAnimations = () => [];
  Element.prototype.animate = () => {
    let finish = (): void => undefined;
    const finished = new Promise<void>((resolve) => (finish = resolve));
    playing.push({ finish });
    return { finished, cancel() {}, pause() {}, startTime: 0, currentTime: 0 } as never;
  };
});
afterEach(() => {
  stage.dispose();
  Reflect.deleteProperty(Element.prototype, 'animate');
  Reflect.deleteProperty(Element.prototype, 'getAnimations');
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('startFocusStage', () => {
  it('随播放换句，旧句退场播完后移除', async () => {
    start({}, 1);
    expect(current()).toBe('一');
    await vi.advanceTimersByTimeAsync(1950);
    expect(current()).toBe('二');
    expect(texts()).toBe(2);
    await settleExits();
    expect(texts()).toBe(1);
  });

  it('暂停时不换句，继续后照常', async () => {
    const clock = start({}, 2);
    clock.move(2, 'paused');
    await vi.advanceTimersByTimeAsync(5000);
    expect(current()).toBe('一');
    clock.move(2, 'playing');
    await vi.advanceTimersByTimeAsync(1000);
    expect(current()).toBe('二');
  });

  it('暂停中跳到另一句，也换过去；跳到间奏显示圆点，跳到曲尾清空', async () => {
    const clock = start({}, 2);
    clock.move(4, 'paused');
    expect(current()).toBe('二');
    clock.move(10);
    await settleExits();
    expect(host.children[0]?.children[0]?.childElementCount).toBe(3);
    expect(host.dataset['focusBox']).toBeDefined();
    clock.move(100);
    await settleExits();
    expect(texts()).toBe(0);
    expect(host.dataset['focusBox']).toBeUndefined();
  });

  it('关掉间奏圆点后间奏留空，当场打开又出现', async () => {
    const clock = start({ interlude: false }, 2);
    clock.move(10, 'paused');
    await settleExits();
    expect(texts()).toBe(0);
    stage.update(SETTINGS);
    expect(host.children[0]?.children[0]?.childElementCount).toBe(3);
  });

  it('换句速度只加快进场与退场，扫亮仍按播放位置走', async () => {
    const made: { playbackRate?: number }[] = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const animation = animate.apply(this, args);
      made.push(animation);
      return animation;
    };
    Element.prototype.getAnimations = () => [...made] as never;
    start({ speed: 1.5 }, 1);
    expect(made.length).toBeGreaterThan(0);
    // 打开时直接显示到位，这一句只有扫亮
    const sung = [...made];
    await vi.advanceTimersByTimeAsync(1950);
    expect(current()).toBe('二');
    const later = made.slice(sung.length);
    expect(sung.every((animation) => animation.playbackRate === undefined)).toBe(true);
    expect(later.some((animation) => animation.playbackRate === 1.5)).toBe(true);
    expect(later.some((animation) => animation.playbackRate === undefined)).toBe(true);
  });

  it('跳到间奏快结束的地方不显示圆点，往回跳照常显示', async () => {
    const clock = start({}, 2);
    clock.move(18, 'paused');
    await settleExits();
    expect(host.childElementCount).toBe(0);
    clock.move(10);
    expect(host.childElementCount).toBe(1);
  });

  it('时钟校准小幅后退时留在当前句，跳转照常回到上一句', async () => {
    const clock = start({}, 2);
    await vi.advanceTimersByTimeAsync(1000);
    expect(current()).toBe('二');
    const shown = host.lastElementChild;
    clock.move(2.7, 'playing', 'resync');
    expect(host.lastElementChild).toBe(shown);
    clock.move(2.7);
    expect(current()).toBe('一');
  });

  it('和声与主唱各自逐字，排在同一句里', () => {
    const words = [{ text: 'ooh', start: 1.5, end: 2, gap: 'row' }] as const;
    start({ cues: [cue('一', 1, 3, { backing: { text: 'ooh', words } })] }, 1);
    const lines = [...host.querySelectorAll('[data-focus-text]')].map((node) => node.textContent);
    expect(lines).toEqual(['一', 'ooh']);
  });

  it('播放校正让歌词延后', () => {
    start({ offset: 1 }, 3.5);
    expect(current()).toBe('一');
  });

  it('只换译文或字号时原地重排，换了一首才退场', async () => {
    start({}, 2);
    stage.update({ ...SETTINGS, cues: [cue('一', 1, 3, { subs: ['one'] })] });
    expect(texts()).toBe(1);
    expect(host.textContent).toContain('one');
    stage.update({ ...SETTINGS, cues: [cue('另一首', 1, 3)] });
    expect(texts()).toBe(2);
    expect(current()).toBe('另一首');
  });

  it('窗口尺寸变化后原地重排', () => {
    start({}, 2);
    const before = host.children[0];
    size = { width: 900, height: 600 };
    resize();
    expect(texts()).toBe(1);
    expect(host.children[0]).not.toBe(before);
    expect(current()).toBe('一');
  });

  it('看不见时清空并停止换句，再看见时直接是此刻的一句', async () => {
    const clock = start({}, 1);
    await vi.advanceTimersByTimeAsync(1950);
    stage.setActive(false);
    expect(texts()).toBe(0);
    clock.move(21);
    await vi.advanceTimersByTimeAsync(1000);
    expect(texts()).toBe(0);
    clock.move(21);
    stage.setActive(true);
    expect(current()).toBe('三');
  });

  it('释放后不再听时钟，画面清空', () => {
    const clock = start({}, 2);
    stage.dispose();
    expect(clock.listeners.size).toBe(0);
    expect(texts()).toBe(0);
  });

  it.each(['depth', 'stage'] as const)('词的时间有重叠、长度为零时照样能排：%s', (motion) => {
    const words = [
      { text: 'a', start: 1, end: 2.5, gap: 'row' },
      { text: 'b', start: 1.5, end: 1.5, gap: 'glued' },
      { text: 'c', start: 1.2, end: 3, gap: 'space' },
    ] as const;
    start({ motion, cues: [cue('ab c', 1, 3, { words })] }, 1);
    expect(current()).toBe('ab c');
  });
});

it('半秒以内的词不强调，越长越突出，两秒到顶；一行的最后一个词更强', () => {
  const strength = (seconds: number, closing = false) =>
    strengthOf({ text: 'a', start: 1, end: 1 + seconds, gap: 'space' }, closing);
  expect(strength(0.5)).toBe(0);
  expect(strength(0.5, true)).toBe(0);
  expect(strength(1.5)).toBeGreaterThan(strength(1));
  expect(strength(2)).toBeCloseTo(1);
  expect(strength(6)).toBe(1);
  expect(strength(1, true)).toBeGreaterThan(strength(1));
});
