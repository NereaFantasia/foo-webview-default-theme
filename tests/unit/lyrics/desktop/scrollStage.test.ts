// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_DESKTOP_LYRICS } from '../../../../src/lyrics/desktop/desktopLyricsPrefs.ts';
import {
  startScrollStage,
  type ScrollSettings,
  type ScrollStage,
} from '../../../../src/lyrics/desktop/scrollStage.ts';
import type { FocusCue } from '../../../../src/lyrics/focus/focusCues.ts';
import type { LyricsClockFace } from '../../../../src/lyrics/lyricsDriver.ts';

// 换行、翻看与跳转。动画由浏览器推进，这里只有够用的替身；画面在浏览器用例里核对

const ROW = 40;
const HEIGHT = 200;

let host: HTMLElement;
let stage: ScrollStage;
let seek: ReturnType<typeof vi.fn<(seconds: number) => void>>;

interface TestClock extends Omit<LyricsClockFace, 'state'> {
  state: LyricsClockFace['state'];
  readonly listeners: ReadonlySet<unknown>;
  /** 换到这个位置与状态，并通知监听 */
  move(position: number, state?: LyricsClockFace['state']): void;
}

function createClock(): TestClock {
  const listeners = new Set<Parameters<LyricsClockFace['onChange']>[0]>();
  let origin = 0;
  let base = performance.now();
  const clock: TestClock = {
    state: 'playing',
    position: () =>
      clock.state === 'playing' ? origin + (performance.now() - base) / 1000 : origin,
    onChange(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    listeners,
    move(position, state = clock.state) {
      origin = position;
      base = performance.now();
      clock.state = state;
      for (const listener of listeners) listener({ reason: 'seek', state, position });
    },
  };
  return clock;
}

const cue = (text: string, start: number, end: number): FocusCue => ({
  text,
  words: [{ text, start, end, gap: 'row' }],
  backing: null,
  subs: [],
  foot: '',
  quiet: false,
  start,
  end,
});
const SETTINGS: ScrollSettings = {
  cues: [cue('一', 1, 3), cue('二', 3, 5), cue('三', 5, 7), cue('四', 20, 22)],
  fontSize: 26,
  motion: DEFAULT_DESKTOP_LYRICS.multiMotion,
  reduced: false,
  offset: 0,
  advance: true,
  overscan: 300,
};

function start(settings: Partial<ScrollSettings> = {}, position = 0) {
  const clock = createClock();
  clock.move(position);
  stage = startScrollStage(host, clock, seek);
  stage.update({ ...SETTINGS, ...settings });
  stage.setActive(true);
  return clock;
}

const rows = (): HTMLElement[] => [...host.children] as HTMLElement[];
/** 一行的正文。正文里另有一份同样的字，只画阴影 */
const textOf = (element: HTMLElement): string | undefined =>
  SETTINGS.cues.find(({ text }) =>
    element.querySelector('[data-focus-text]')?.textContent?.includes(text),
  )?.text;
const row = (text: string): HTMLElement => {
  const found = rows().find((one) => textOf(one) === text);
  if (!found) throw new Error(`没有「${text}」这一行`);
  return found;
};
const lit = (): HTMLElement | undefined => rows().find((one) => one.dataset['on'] !== undefined);
const shown = (): string | undefined => {
  const now = lit();
  return now?.dataset['dots'] === '' ? '间奏' : now && textOf(now);
};
/** 一行此刻的上沿 */
const top = (element: HTMLElement): number =>
  Number(/translate3d\(0, (-?[\d.]+)px/.exec(element.style.transform)?.[1]);

beforeEach(() => {
  vi.useFakeTimers();
  seek = vi.fn<(seconds: number) => void>();
  host = document.createElement('div');
  Object.defineProperties(host, {
    clientWidth: { get: () => 560 },
    clientHeight: { get: () => HEIGHT },
  });
  document.body.replaceChildren(host);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(ROW);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  Object.defineProperty(document, 'fonts', { configurable: true, value: new EventTarget() });
  Element.prototype.animate = () =>
    ({ cancel() {}, pause() {}, startTime: 0, currentTime: 0 }) as never;
});
afterEach(() => {
  stage.dispose();
  Reflect.deleteProperty(Element.prototype, 'animate');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('startScrollStage', () => {
  it('随播放换行，当前行停在设定的位置', async () => {
    start({}, 1);
    expect(shown()).toBe('一');
    expect(top(row('一')) + ROW / 2).toBe(HEIGHT / 2);
    await vi.advanceTimersByTimeAsync(2050);
    expect(shown()).toBe('二');
    expect(top(row('二')) + ROW / 2).toBe(HEIGHT / 2);
    stage.update({ ...SETTINGS, motion: { ...SETTINGS.motion, alignPosition: 0.2 } });
    expect(top(row('二')) + ROW / 2).toBe(HEIGHT * 0.2);
  });

  it('暂停时不换行，继续后照常；播放校正让换行延后', async () => {
    const clock = start({}, 2);
    clock.move(2, 'paused');
    await vi.advanceTimersByTimeAsync(5000);
    expect(shown()).toBe('一');
    clock.move(2, 'playing');
    await vi.advanceTimersByTimeAsync(1050);
    expect(shown()).toBe('二');
    clock.move(5.5, 'paused');
    expect(shown()).toBe('三');
    stage.update({ ...SETTINGS, offset: 1 });
    expect(shown()).toBe('二');
  });

  it('关掉提前显示后，开始唱才换行', () => {
    const cues = [cue('一', 1, 2), cue('二', 4, 5)];
    const clock = start({ cues }, 3.8);
    clock.move(3.8, 'paused');
    expect(shown()).toBe('二');
    stage.update({ ...SETTINGS, cues, advance: false });
    expect(shown()).toBe('一');
    clock.move(4);
    expect(shown()).toBe('二');
  });

  it('屏外渲染距离之外的行不画', () => {
    const cues = Array.from({ length: 30 }, (_, i) => cue(`第${i}行`, i * 2, i * 2 + 2));
    const drawn = () => rows().filter((one) => one.dataset['far'] === undefined).length;
    const clock = start({ cues, overscan: 0 }, 30);
    clock.move(30.5, 'paused');
    const near = drawn();
    expect(near).toBeLessThan(10);
    stage.update({ ...SETTINGS, cues, overscan: 200 });
    expect(drawn()).toBe(near + 10);
  });

  it('间奏自成一行，轮到时才占位置', () => {
    const clock = start({}, 5.5);
    clock.move(5.5, 'paused');
    expect(top(row('四')) - top(row('三'))).toBe(ROW);
    clock.move(12);
    expect(shown()).toBe('间奏');
    expect(top(row('四')) - top(row('三'))).toBeGreaterThan(ROW);
    clock.move(20.5);
    expect(shown()).toBe('四');
  });

  it('点一行跳到它的开头', () => {
    start({}, 1);
    row('三').click();
    expect(seek).toHaveBeenCalledWith(5);
  });

  it('滚轮翻看，停手后回到当前行；不会翻出歌词两头', async () => {
    const clock = start({}, 3.5);
    clock.move(3.5, 'paused');
    const rest = top(row('二'));
    stage.wheel(ROW);
    expect(top(row('二'))).toBe(rest - ROW);
    stage.wheel(-10_000);
    expect(top(row('一'))).toBe(HEIGHT / 2);
    await vi.advanceTimersByTimeAsync(4000);
    expect(top(row('二'))).toBe(rest);
  });

  it('隐藏已唱歌词：唱过的行看不见，翻看时又看得见', () => {
    const clock = start({ motion: { ...SETTINGS.motion, hidePassedLines: true } }, 3.5);
    clock.move(3.5, 'paused');
    expect(row('一').style.opacity).toBe('0');
    expect(Number(row('三').style.opacity)).toBeGreaterThan(0);
    stage.wheel(-10);
    expect(Number(row('一').style.opacity)).toBeGreaterThan(0);
  });

  it('看不见时停止换行，再看见时直接是此刻的一行', async () => {
    const clock = start({}, 1);
    stage.setActive(false);
    expect(lit()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(2500);
    expect(lit()).toBeUndefined();
    clock.move(5.5);
    stage.setActive(true);
    expect(shown()).toBe('三');
  });

  it('释放后不再听时钟，画面清空', () => {
    const clock = start({}, 1);
    stage.dispose();
    expect(clock.listeners.size).toBe(0);
    expect(host.childElementCount).toBe(0);
  });
});
