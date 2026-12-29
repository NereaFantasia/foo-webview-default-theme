import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { watchFastScroll } from '../../covers/fastScroll.ts';
import { useStableCallback } from '../../kit/useStableCallback.ts';
import { useStickyViewport } from '../../table/useStickyViewport.ts';
import { SPLIT_HEAD_HEIGHT, useQueueRowHeight } from './queueRowHeight.ts';

function layoutTop(element: HTMLElement): number {
  let top = 0;
  for (
    let node: HTMLElement | null = element;
    node;
    node = node.offsetParent instanceof HTMLElement ? node.offsetParent : null
  )
    top += node.offsetTop;
  return top;
}

/**
 * `overscan` 是视口上下至少多挂载的行数，`batch` 是每滚过多少行换一次行。
 * 原生滚动没有粘性视口兜底，缓冲要大。每次提交的固定开销比画一行大得多，逐行换会占满主线程，所以分批换
 */
const STICKY = { overscan: 8, batch: 1 };
const NATIVE = { overscan: 16, batch: 8 };
/**
 * 滚动快到看不清封面、新换上的行只画文字的速度，与慢到恢复的速度，像素每毫秒。前者约合一屏 0.1 秒。
 * 主线程越忙，两次 scroll 事件隔得越久，`within` 因此取得较长
 */
const FAST = { fast: 6, slowed: 3, within: 1000 };
/** 快速滚动中连续几次越过缓冲，就算主线程跟不上。单独一次是跳转，到了就画 */
const LOST_JUMPS = 2;
/**
 * 停画之后，连续这么多次滚动都没越过缓冲，就再画文字。同一轮快速滚动里每多停画一次，要等的次数乘以
 * `RETRY_BACKOFF`：慢机器上画文字本身就跟不上，不能反复重试
 */
const RETRY_AFTER = 10;
const RETRY_BACKOFF = 4;

export interface QueueSlot {
  readonly index: number;
  /** 离列表上沿的距离，CSS 像素 */
  readonly top: number;
}

/** 一段行，含 `from` 不含 `to` */
interface RowSpan {
  readonly from: number;
  readonly to: number;
}

/**
 * 行怎样画：`full` 画完整的行；`text` 时新换上的行只画文字，变快那一刻已挂载的 `kept` 保持完整；
 * `none` 不画行，由列表的背景图案占位
 */
type Drawing =
  { readonly mode: 'full' | 'none' } | { readonly mode: 'text'; readonly kept: RowSpan };
const FULL: Drawing = { mode: 'full' };
const NONE: Drawing = { mode: 'none' };
const TEXT: Drawing = { mode: 'text', kept: { from: 0, to: 0 } };

export interface QueueVirtualRowsOptions {
  /**
   * 缺省开：与表格共用粘性视口，合成线程先滚动时保留上一帧，脚本补齐行带后再对齐，快速拖滚动条也不露空白
   * 关掉时行直接画在列表里，随滚动内容由浏览器原生滚动，不再有每个滚动事件都改一次的行带平移
   * 行带下面垫着别的合成层（窗口背景、阅读面的毛玻璃）时会因重叠被单独合成，平移落在小数设备像素上，
   * 非整数缩放下滚动停下后文字发糊，要等某次重绘才变清；原生滚动没有这一层。代价是快速拖滚动条时补画不及，
   * 会短暂露出空白
   */
  readonly sticky?: boolean;
  /** 在第几行之前空出 `SPLIT_HEAD_HEIGHT`，放分段的标题；缺省不空 */
  readonly splitAt?: number | null;
  /**
   * 每段的标题各占一格、并粘在滚动区上缘时给：粘住的那一格的高，CSS 像素。第一格只有这么高，后面的格仍与行等高；
   * `reveal` 另让出这么高
   */
  readonly stuck?: number;
}

/** 队列各列表的虚拟行，行高固定。滚动容器是 `scrollRoot`，不给时取 `root` 的父元素 */
export function useQueueVirtualRows(
  root: RefObject<HTMLElement | null>,
  count: number,
  scrollRoot?: RefObject<HTMLElement | null>,
  { sticky = true, splitAt = null, stuck }: QueueVirtualRowsOptions = {},
) {
  const rowHeight = useQueueRowHeight();
  const { overscan, batch } = sticky ? STICKY : NATIVE;
  // 不用粘性视口时交给它一个永远是空的滚动容器引用，它的监听就挂不上
  const unused = useRef<HTMLElement | null>(null);
  const element = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLElement | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const [margin, setMargin] = useState(0);
  const [height, setHeight] = useState(0);
  const [scrolled, setScrolled] = useState(0);
  const [drawing, setDrawing] = useState<Drawing>(FULL);
  useLayoutEffect(() => {
    const box =
      scrollRoot?.current ??
      root.current?.parentElement ??
      element.current?.closest('[data-queue-page]')?.parentElement;
    scroller.current = box ?? null;
    const body = element.current;
    if (!box || !body) return;
    const measure = () => {
      setMargin(layoutTop(body) - layoutTop(box));
      setHeight(box.clientHeight);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    if (root.current) observer.observe(root.current);
    return () => observer.disconnect();
  }, [root, count, scrollRoot]);
  // 上方的内容换了高、总高却没变时（前面那一段多一行、接下来少一行）不触发尺寸回调，每次提交后都核对一次；
  // 偏移没变时不重渲染
  const [recheck] = useState(() => () => {
    const box = scroller.current;
    const body = element.current;
    if (box && body) setMargin(layoutTop(body) - layoutTop(box));
  });
  useLayoutEffect(() => recheck());

  // 列表整段滚出视口时停在首批或末批，不随滚动重渲染
  const lastBatch = Math.max(0, Math.ceil(count / batch) - 1);
  const batchAt = (scrollTop: number) =>
    Math.min(lastBatch, Math.max(0, Math.floor((scrollTop - margin) / (batch * rowHeight))));
  const first = Math.min(scrolled, lastBatch) * batch;
  const from = Math.max(0, first - overscan);
  const to = Math.min(count, first + batch + Math.ceil(height / rowHeight) + overscan);
  /** 按滚动容器此刻的位置换行。脚本改了 `scrollTop`、要在同一次绘制里画出行时调 */
  const sync = useStableCallback(() => {
    if (scroller.current) setScrolled(batchAt(scroller.current.scrollTop));
  });
  useLayoutEffect(() => sync(), [sync, margin, rowHeight, count]);
  const follow = useStableCallback((scrollTop: number) => {
    const next = batchAt(scrollTop);
    // 同步提交：滚动事件在绘制之前，等调度器安排会晚一帧，露出没有行的一段
    if (next !== scrolled) flushSync(() => setScrolled(next));
  });
  const keepDrawn = useStableCallback(() => {
    const kept = { from, to };
    setDrawing((now) => (now.mode === 'full' ? { mode: 'text', kept } : now));
  });
  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    let fast = false;
    let frame = 0;
    let last = box.scrollTop;
    let jumps = 0;
    let steady = 0;
    let losses = 0;
    const stop = sticky
      ? undefined
      : watchFastScroll(
          box,
          (next) => {
            fast = next;
            losses = 0;
            cancelAnimationFrame(frame);
            // 停顿之后，判定停下的计时可能先于下一次 scroll 事件到期，因此多等一帧再恢复
            if (next) keepDrawn();
            else frame = requestAnimationFrame(() => setDrawing(FULL));
          },
          undefined,
          FAST,
        );
    const scroll = () => {
      const top = box.scrollTop;
      const step = Math.abs(top - last) / (overscan * rowHeight);
      last = top;
      jumps = fast && step > 1 ? jumps + 1 : 0;
      steady = step > 1 ? 0 : steady + 1;
      if (jumps === LOST_JUMPS) {
        losses += 1;
        setDrawing(NONE);
      } else if (losses > 0 && steady === RETRY_AFTER * RETRY_BACKOFF ** (losses - 1))
        setDrawing((now) => (now.mode === 'none' ? TEXT : now));
      follow(top);
    };
    box.addEventListener('scroll', scroll, { passive: true });
    return () => {
      box.removeEventListener('scroll', scroll);
      stop?.();
      cancelAnimationFrame(frame);
      setDrawing(FULL);
    };
  }, [sticky, count, rowHeight, overscan, follow, keepDrawn]);

  const topOf = (index: number) =>
    index * rowHeight +
    (splitAt !== null && index >= splitAt ? SPLIT_HEAD_HEIGHT : 0) -
    (stuck !== undefined && index > 0 ? rowHeight - stuck : 0);
  const total = topOf(count);
  useStickyViewport(sticky ? scroller : unused, viewport, strip, {
    margin,
    header: 0,
    stickyTop: 0,
    bottomInset: 0,
    total,
    height: Math.min(height, total),
  });
  const visible: readonly QueueSlot[] =
    drawing.mode === 'none'
      ? []
      : Array.from({ length: Math.max(0, to - from) }, (_, at) => ({
          index: from + at,
          top: topOf(from + at),
        }));
  return {
    element,
    viewport,
    strip,
    visible,
    /** 视口与缓冲里的第一行和最后一行，据此读数据。不画行时仍随滚动更新；没有行时 `last` 是 -1 */
    first: from,
    last: to - 1,
    /** 主线程跟不上滚动，暂不画行。写到列表的 `data-queue-racing` 上，由样式画出占位图案；使用粘性视口时始终为假 */
    racing: drawing.mode === 'none',
    /** 这一行此刻只画文字（`QueueTextRow`）；使用粘性视口时始终为假 */
    textOnly: (index: number) =>
      drawing.mode === 'text' && (index < drawing.kept.from || index >= drawing.kept.to),
    margin,
    /** 此刻量出来的偏移；上方内容刚变了高时，`margin` 要到下一次渲染才跟上 */
    measureMargin: () => {
      const box = scroller.current;
      const body = element.current;
      return box && body ? layoutTop(body) - layoutTop(box) : margin;
    },
    height: total,
    sync,
    /**
     * 滚动最少的距离，让这一行整行露出来。外框用 `--queue-reveal-top`、`--queue-reveal-bottom` 给出两端要避开的高
     * （粘住的节头与渐隐带），单位 px。不用 `scroll-padding`：节头里的键拿到焦点时，浏览器会据此滚动列表。
     * 末行下面剩下的内容放得下时，一起滚到底
     */
    reveal: (index: number) => {
      const box = scroller.current;
      if (!box) return;
      const top = margin + topOf(index);
      const bottom = top + rowHeight;
      const style = getComputedStyle(box);
      const inset = (edge: 'top' | 'bottom') =>
        Number.parseFloat(style.getPropertyValue(`--queue-reveal-${edge}`)) || 0;
      const above = inset('top') + (stuck ?? 0);
      const below = inset('bottom');
      if (top - above < box.scrollTop) box.scrollTop = top - above;
      else if (bottom + below > box.scrollTop + box.clientHeight) {
        const end = box.scrollHeight - box.clientHeight;
        box.scrollTop =
          index === count - 1 && end <= top - above ? end : bottom + below - box.clientHeight;
      }
    },
  };
}
