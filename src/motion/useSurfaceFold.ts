import { useAtomValueRawSync } from 'jotai/react';
import { useLayoutEffect, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { partsOf, remainingMs } from './flowFold.ts';
import { FOLD_CLOSE, FOLD_OPEN } from './foldMotion.ts';
import { reducedMotionAtom } from './reducedMotion.ts';
import { STEADY_SCALE } from './steadyText.ts';
import type { Ease } from './timing.ts';

type Phase = 'shown' | 'closing' | 'hidden' | 'opening';

interface Leg {
  readonly from: number;
  readonly to: number;
  readonly duration: number;
  readonly ease: Ease;
  readonly clock: Animation;
}

interface Parts {
  readonly frame: HTMLElement;
  /** 收起时占着同一格的一行 */
  readonly stand: HTMLElement;
  /** 浮层的底板与正文视口，两层都铺满浮层 */
  readonly plate: HTMLElement;
  readonly viewport: HTMLElement;
  /** 展开区上面的几行 */
  readonly rows: readonly HTMLElement[];
  /** 展开后浮层多出的高，像素 */
  readonly extent: number;
  /** 浮层在锚点上方：下沿贴着锚点不动，往上长 */
  readonly up: boolean;
  readonly radius: string;
}

function measure(frame: HTMLElement, stand: HTMLElement): Parts | null {
  const surface = frame.closest<HTMLElement>('[data-popper-placement]');
  const plate = surface?.querySelector<HTMLElement>('[data-menu-backplate]');
  const viewport = surface?.querySelector<HTMLElement>('[data-menu-viewport]');
  const cell = frame.parentElement;
  if (!surface || !plate || !viewport || !cell) return null;
  return {
    frame,
    stand,
    plate,
    viewport,
    rows: [...(cell.parentElement?.children ?? [])].filter(
      (child): child is HTMLElement => child instanceof HTMLElement && child !== cell,
    ),
    extent: cell.getBoundingClientRect().height - stand.getBoundingClientRect().height,
    up: surface.getAttribute('data-popper-placement')?.startsWith('top') ?? false,
    radius: getComputedStyle(plate).borderTopLeftRadius,
  };
}

function createSurfaceFold(options: {
  readonly open: boolean;
  readonly frame: () => HTMLElement | null;
  readonly stand: () => HTMLElement | null;
  readonly onClosed: () => void;
}) {
  let phase: Phase = options.open ? 'shown' : 'hidden';
  let parts: Parts | null = null;
  let running: Animation[] = [];
  let leg: Leg | null = null;
  // 每次换一段加一；动画播完时代次已变，说明被打断过，不再收尾
  let generation = 0;

  function cancel(): void {
    generation++;
    for (const animation of running) animation.cancel();
    running = [];
    leg = null;
    parts?.frame.style.removeProperty('overflow');
  }

  function progress(): number {
    if (!leg) return phase === 'shown' || phase === 'opening' ? 1 : 0;
    const time = typeof leg.clock.currentTime === 'number' ? leg.clock.currentTime : 0;
    const linear = leg.duration > 0 ? Math.min(1, time / leg.duration) : 1;
    return leg.from + (leg.to - leg.from) * leg.ease(linear);
  }

  function finish(to: 0 | 1): void {
    if (to === 1) {
      phase = 'shown';
      cancel();
      return;
    }
    phase = 'hidden';
    // 先卸掉展开区再撤裁剪：撤早了会按展开的布局画一帧整块浮层
    flushSync(options.onClosed);
    cancel();
  }

  function go(p: Parts, from: number, to: 0 | 1): void {
    cancel();
    phase = to === 1 ? 'opening' : 'closing';
    p.frame.inert = to === 0;
    p.frame.style.setProperty('overflow', 'hidden');
    const spec = to === 1 ? FOLD_OPEN : FOLD_CLOSE;
    const duration = remainingMs(spec.duration, from, to);
    const timing = { duration, easing: spec.curve.timing, fill: 'forwards' } as const;
    // 还没露出来的高
    const hidden = (at: number) => p.extent * (1 - at);
    const clip = (element: HTMLElement, inset: (at: number) => string) =>
      element.animate([{ clipPath: inset(from) }, { clipPath: inset(to) }], timing);
    const shift = (element: Element, y: (at: number) => number) =>
      element.animate(
        [
          { translate: `0 ${y(from)}px`, scale: STEADY_SCALE },
          { translate: `0 ${y(to)}px`, scale: STEADY_SCALE },
        ],
        timing,
      );
    const fade = (element: HTMLElement, opacity: (at: number) => number) =>
      element.animate([{ opacity: opacity(from) }, { opacity: opacity(to) }], timing);
    const round = `round ${p.radius}`;
    running = p.up
      ? [
          p.plate.animate([{ top: `${hidden(from)}px` }, { top: `${hidden(to)}px` }], timing),
          clip(p.viewport, (at) => `inset(${hidden(at)}px 0 0 0 ${round})`),
          clip(p.frame, (at) => `inset(${hidden(at)}px 0 0 0)`),
          ...p.rows.map((row) => shift(row, hidden)),
        ]
      : [
          p.plate.animate([{ bottom: `${hidden(from)}px` }, { bottom: `${hidden(to)}px` }], timing),
          clip(p.viewport, (at) => `inset(0 0 ${hidden(at)}px 0 ${round})`),
          ...partsOf(p.frame).map((part) => shift(part, (at) => -hidden(at))),
        ];
    running.push(
      fade(p.frame, (at) => at),
      fade(p.stand, (at) => 1 - at),
    );
    const [clock] = running;
    if (!clock) return;
    leg = { from, to, duration, ease: spec.curve.ease, clock };
    const mine = generation;
    void Promise.all(running.map((animation) => animation.finished)).then(
      () => {
        if (mine === generation) finish(to);
      },
      () => {},
    );
  }

  function jump(open: boolean): void {
    cancel();
    if (open) {
      const frame = options.frame();
      if (frame) frame.inert = false;
      phase = 'shown';
      return;
    }
    if (phase === 'hidden') return;
    phase = 'hidden';
    options.onClosed();
  }

  return {
    /** 开合状态或减弱动效设置变了之后、浏览器绘制之前调用 */
    set(open: boolean, reduced: boolean): void {
      const frame = options.frame();
      const stand = options.stand();
      if (!frame || !stand || reduced) {
        jump(open);
        return;
      }
      const turning = open ? phase === 'closing' : phase === 'opening';
      if (turning && parts) {
        go(parts, progress(), open ? 1 : 0);
        return;
      }
      if (phase !== (open ? 'hidden' : 'shown')) return;
      parts = measure(frame, stand);
      if (parts) go(parts, open ? 0 : 1, open ? 1 : 0);
      else jump(open);
    },
    dispose: cancel,
  };
}

/**
 * 浮层里由一行（`toggle`）原地换成的一块（`frame`）在不在文档里。两者是同一个网格容器里叠在一格的子元素，容器是
 * 浮层内容的最后一个子元素；展开后那一行用 `visibility` 藏起，仍占位。照 Expander 展开 333 ms、收起 167 ms，
 * 收起播完才卸掉
 *
 * 布局当场到终值，浮层的定位随之改；中间的样子由底板的边、位移与裁剪补出，裁剪都做在不动的元素上，不裁浮层
 * 本身：祖先有裁剪时底板的背景模糊取不到后面的页面。浮层贴着锚点的一侧
 * 不动：朝下开时下沿往下长，展开区的内容往下滑；朝上开时上沿往上长，上面几行跟着上沿走，展开区不动，在它们
 * 下面露出来。两种情形里展开区相对上面几行的运动相同
 */
export function useSurfaceFold(
  open: boolean,
  frame: RefObject<HTMLElement | null>,
  toggle: RefObject<HTMLElement | null>,
): boolean {
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const [present, setPresent] = useState(open);
  if (open && !present) setPresent(true);
  const [fold] = useState(() =>
    createSurfaceFold({
      open,
      frame: () => frame.current,
      stand: () => toggle.current,
      onClosed: () => setPresent(false),
    }),
  );
  useLayoutEffect(() => {
    // 焦点在要收起的展开区里时交给开合键，不让它随展开区一起消失
    if (!open && frame.current?.contains(document.activeElement)) toggle.current?.focus();
    fold.set(open, reduced);
  }, [fold, open, reduced, frame, toggle]);
  useLayoutEffect(() => () => fold.dispose(), [fold]);
  return present;
}
