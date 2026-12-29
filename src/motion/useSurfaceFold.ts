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
  /** 定位层写了落点的浮层本身 */
  readonly surface: HTMLElement;
  /** 展开区上面的几行 */
  readonly rows: readonly HTMLElement[];
  /** 展开区展开后浮层多出的高，含它与上一行的间距，像素 */
  readonly extent: number;
  /** 浮层在锚点上方：下沿贴着锚点不动，往上长 */
  readonly up: boolean;
  readonly radius: string;
}

function measure(frame: HTMLElement): Parts | null {
  const surface = frame.closest<HTMLElement>('[data-popper-placement]');
  // 跳过不占位的兄弟：开着的提示在原处留一个隐藏的 span，量它会把展开区算成从视口顶端起
  let above = frame.previousElementSibling;
  while (above && above.getClientRects().length === 0) above = above.previousElementSibling;
  if (!surface || !above) return null;
  return {
    frame,
    surface,
    rows: [...(frame.parentElement?.children ?? [])].filter(
      (child): child is HTMLElement => child instanceof HTMLElement && child !== frame,
    ),
    extent: frame.getBoundingClientRect().bottom - above.getBoundingClientRect().bottom,
    up: surface.getAttribute('data-popper-placement')?.startsWith('top') ?? false,
    radius: getComputedStyle(surface).borderTopLeftRadius,
  };
}

function createSurfaceFold(options: {
  readonly open: boolean;
  readonly frame: () => HTMLElement | null;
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
    const round = `round ${p.radius}`;
    running = p.up
      ? [
          clip(p.surface, (at) => `inset(${hidden(at)}px 0 0 0 ${round})`),
          clip(p.frame, (at) => `inset(${hidden(at)}px 0 0 0)`),
          ...p.rows.map((row) => shift(row, hidden)),
        ]
      : [
          clip(p.surface, (at) => `inset(0 0 ${hidden(at)}px 0 ${round})`),
          ...partsOf(p.frame).map((part) => shift(part, (at) => -hidden(at))),
        ];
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
      if (!frame || reduced) {
        jump(open);
        return;
      }
      const turning = open ? phase === 'closing' : phase === 'opening';
      if (turning && parts) {
        go(parts, progress(), open ? 1 : 0);
        return;
      }
      if (phase !== (open ? 'hidden' : 'shown')) return;
      parts = measure(frame);
      if (parts) go(parts, open ? 0 : 1, open ? 1 : 0);
      else jump(open);
    },
    dispose: cancel,
  };
}

/**
 * 浮层里原地展开的一块（`frame`，浮层内容的最后一个子元素）在不在文档里。展开区连同浮层底色从它上面那一行下面
 * 滑出、滑回，照 Expander 展开 333 ms、收起 167 ms，收起播完才卸掉
 *
 * 布局当场到终值，浮层的定位随之改；中间的样子由位移与裁剪补出，裁剪都做在不动的元素上。浮层贴着锚点的一侧
 * 不动：朝下开时下沿往下长，展开区的内容往下滑；朝上开时上沿往上长，上面几行跟着上沿走，展开区不动，在它们
 * 下面露出来。两种情形里展开区相对上一行的运动相同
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
