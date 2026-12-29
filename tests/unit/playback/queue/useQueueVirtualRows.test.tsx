// @vitest-environment jsdom
import { act, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  DEFAULT_QUEUE_ROW_HEIGHT as ROW,
  SPLIT_HEAD_HEIGHT as HEAD,
} from '../../../../src/playback/queue/queueRowHeight.ts';
import {
  useQueueVirtualRows,
  type QueueSlot,
} from '../../../../src/playback/queue/useQueueVirtualRows.ts';

const COUNT = 3000;
const VIEW_ROWS = 10;
const FRAME_MS = 16;

/** 列表这一次提交的样子：读取窗口、画出的行、其中只画文字的行 */
interface Drawn {
  first: number;
  last: number;
  racing: boolean;
  rows: number[];
  textOnly: number[];
}

/** 挂一张原生滚动的长列表。jsdom 不排版，列表贴着滚动容器的上沿，视口高写死 */
function mountList(splitAt: number | null = null) {
  const log: Drawn[] = [];
  let slots: readonly QueueSlot[] = [];
  let height = 0;
  let reveal: (index: number) => void = () => {};
  function List() {
    const root = useRef<HTMLDivElement>(null);
    const list = useQueueVirtualRows(root, COUNT, undefined, { sticky: false, splitAt });
    slots = list.visible;
    height = list.height;
    reveal = list.reveal;
    const rows = list.visible.map((slot) => slot.index);
    log.push({
      first: list.first,
      last: list.last,
      racing: list.racing,
      rows,
      textOnly: rows.filter(list.textOnly),
    });
    return (
      <div ref={root}>
        <div ref={list.element} />
      </div>
    );
  }
  const box = document.createElement('div');
  Object.defineProperty(box, 'clientHeight', { value: VIEW_ROWS * ROW });
  document.body.append(box);
  const root = createRoot(box);
  act(() => root.render(<List />));
  onTestFinished(() => {
    act(() => root.unmount());
    box.remove();
  });
  return {
    renders: () => log.length,
    now: () => log.at(-1)!,
    topOf: (index: number) => slots.find((slot) => slot.index === index)?.top,
    height: () => height,
    /** 两端各让出这么高之后，让第 `index` 行露出来；答滚动位置 */
    revealWithin(index: number, top: number, bottom: number) {
      box.style.setProperty('--queue-reveal-top', `${top}px`);
      box.style.setProperty('--queue-reveal-bottom', `${bottom}px`);
      reveal(index);
      return box.scrollTop;
    },
    /** 每帧滚 `step` 像素，滚 `frames` 帧 */
    scroll(step: number, frames = 1) {
      for (let frame = 0; frame < frames; frame += 1)
        act(() => {
          vi.advanceTimersByTime(FRAME_MS);
          box.scrollTop += step;
          box.dispatchEvent(new Event('scroll'));
        });
    },
    rest: () =>
      act(() => {
        vi.advanceTimersByTime(400);
      }),
    /** 视口里的行号，首尾两端 */
    inView: () => {
      const top = Math.floor(box.scrollTop / ROW);
      return { top, bottom: top + VIEW_ROWS - 1 };
    },
  };
}

describe('队列的虚拟行', () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: [
        'setTimeout',
        'clearTimeout',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'performance',
      ],
    });
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    onTestFinished(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });
  });

  it('分段的标题占自己的高：它前面的行不动，后面的行与总高都加上它', () => {
    const list = mountList(3);
    expect([2, 3, 4].map(list.topOf)).toEqual([2 * ROW, 3 * ROW + HEAD, 4 * ROW + HEAD]);
    expect(list.height()).toBe(COUNT * ROW + HEAD);
  });

  it('让一行露出来时避开两端：上面是粘住的节头，下面是渐隐带', () => {
    const list = mountList();
    expect(list.revealWithin(50, 120, 56)).toBe(51 * ROW + 56 - VIEW_ROWS * ROW);
    expect(list.revealWithin(20, 120, 56)).toBe(20 * ROW - 120);
    expect(list.revealWithin(22, 120, 56)).toBe(20 * ROW - 120);
  });

  it('慢滚时不逐行重渲染，视口始终在画出的行里，行都是完整的', () => {
    const list = mountList();
    const before = list.renders();
    const step = ROW / 4;
    for (let frame = 0; frame < 160; frame += 1) {
      list.scroll(step);
      const { rows } = list.now();
      const view = list.inView();
      expect(rows[0]).toBeLessThanOrEqual(view.top);
      expect(rows.at(-1)).toBeGreaterThanOrEqual(view.bottom);
      expect(list.now().textOnly).toEqual([]);
    }
    // 滚过 40 行
    expect(list.renders() - before).toBeLessThan(20);
  });

  it('快滚时新换上的行只画文字，原先已画的保持完整；停下后全部换回完整的行', () => {
    const list = mountList();
    list.scroll(1);
    const kept = list.now().rows;
    list.scroll(ROW * 6, 2);
    const early = list.now();
    expect(early.textOnly.length).toBeGreaterThan(0);
    expect(early.textOnly.filter((index) => kept.includes(index))).toEqual([]);
    list.scroll(ROW * 6, 30);
    const { rows, textOnly, racing } = list.now();
    expect(racing).toBe(false);
    expect(textOnly).toEqual(rows);
    expect(rows).toContain(list.inView().top);
    list.rest();
    expect(list.now().textOnly).toEqual([]);
    expect(list.now().rows).toContain(list.inView().top);
  });

  it('跳一次就到远处时照样画行；连续越过缓冲才停画，停画期间读取窗口仍跟着视口', () => {
    const list = mountList();
    const jump = ROW * 60;
    list.scroll(1);
    list.scroll(jump);
    expect(list.now().rows).toContain(list.inView().top);
    list.scroll(jump, 10);
    const lost = list.now();
    const view = list.inView();
    expect(lost.racing).toBe(true);
    expect(lost.rows).toEqual([]);
    expect(lost.first).toBeLessThanOrEqual(view.top);
    expect(lost.first).toBeGreaterThan(view.top - 60);
    expect(lost.last).toBeGreaterThanOrEqual(view.bottom);
    list.rest();
    expect(list.now().racing).toBe(false);
    expect(list.now().rows).toContain(view.top);
  });

  it('停画之后仍在快滚、但跟得上了，就接着画文字；再次跟不上时要等得更久', () => {
    const list = mountList();
    const jump = ROW * 60;
    const steady = ROW * 6;
    list.scroll(1);
    list.scroll(jump, 3);
    expect(list.now().racing).toBe(true);
    list.scroll(steady, 12);
    expect(list.now().racing).toBe(false);
    expect(list.now().textOnly).toContain(list.inView().top);
    list.scroll(jump, 3);
    list.scroll(steady, 12);
    expect(list.now().racing).toBe(true);
    list.scroll(steady, 40);
    expect(list.now().racing).toBe(false);
  });
});
