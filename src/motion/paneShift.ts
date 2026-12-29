import { steadyScaleOf, toDevicePixel } from './steadyText.ts';
import { CURVE, PANE_DURATION_MS } from './timing.ts';

/** 主视图的卡，分栏开合时按它左右两条边的位置算位移 */
export const PANE_FRAME_ATTR = 'data-pane-frame';
/**
 * 分栏开合时部件跟着主视图的哪一处走：`start` 左边、`center` 正中、`end` 右边。`fill` 是铺满主视图的底，横向缩放；
 * `steady` 是底里不跟着拉伸的一层，与底同大，只随页面移动；`page` 是裁剪页面的框，它的第一个子元素装着页面
 */
export const PANE_ANCHOR_ATTR = 'data-pane-anchor';
const MOVERS = ['start', 'center', 'end'].map((name) => `[${PANE_ANCHOR_ATTR}="${name}"]`).join();
const FILLS = `[${PANE_ANCHOR_ATTR}="fill"]`;
const STEADY = `:scope > [${PANE_ANCHOR_ATTR}="steady"]`;
/** 抵消拉伸的关键帧分几段。缩放的倒数不随进度线性变化，分段逼近 */
const STEADY_STEPS = 12;
/** 挂在 `page` 上：页面的旧位置在新框之外，这一次开合期间放宽裁剪 */
const LOOSE_ATTR = 'data-pane-loose';

/** 左右两条边的横坐标，CSS 像素 */
interface Edges {
  readonly left: number;
  readonly right: number;
}

interface Running {
  readonly animations: readonly Animation[];
  readonly from: Edges;
  readonly to: Edges;
}

interface Snapshot {
  readonly edges: Edges;
  /** 按锚点平移的部件与页头里的块 */
  readonly parts: ReadonlyMap<Element, DOMRect>;
}

export interface PaneShift {
  /** 版式改变之前调用，记下各部件此刻的位置；动画进行中按画面上的位置记 */
  capture(): void;
  /** 版式改变之后、绘制之前调用。没有先 `capture` 的那次直接到位 */
  play(): void;
  dispose(): void;
}

let settlesAt = 0;

/** 分栏开始开合，`ms` 毫秒后结束 */
export function markPaneShift(ms: number): void {
  settlesAt = performance.now() + ms;
}

/** 分栏正在开合。这期间主视图变宽变窄是一次到位的，内容可以从旧位置滑到新位置；拖动分栏或窗口时不算 */
export function paneShifting(): boolean {
  return performance.now() < settlesAt;
}

function edgesOf(element: Element): Edges {
  const { left, right } = element.getBoundingClientRect();
  return { left, right };
}

function edgesNow(running: Running): Edges {
  const progress = running.animations[0]?.effect?.getComputedTiming().progress ?? 1;
  const mix = (from: number, to: number) => from + (to - from) * progress;
  return {
    left: mix(running.from.left, running.to.left),
    right: mix(running.from.right, running.to.right),
  };
}

/** 页头里可能靠右或居中的块。按键、标题与输入框是最小的一块，不再往里看 */
const SOLID = 'button, input, h1, h2, svg, [role="button"], [role="combobox"]';

function* headerBlocks(parent: Element): Generator<HTMLElement> {
  for (const child of parent.children) {
    if (!(child instanceof HTMLElement)) continue;
    yield child;
    if (!child.matches(SOLID)) yield* headerBlocks(child);
  }
}

function headersOf(page: Element | null): HTMLElement[] {
  return [...(page?.querySelectorAll<HTMLElement>(':scope > * > :not([inert]) header') ?? [])];
}

/**
 * 左右分栏开合时主视图的动画。版式一次到终值，主视图的左右两条边各自从旧位置移到新位置：底横向缩放，部件按锚点平移，
 * 所以没有动的一侧保持不动。位移都交给合成线程
 *
 * 页头里宽度没变的块按自己的位移走，靠右的键因此不随页面左移。中途再开合，从画面上此刻的位置起步
 */
export function createPaneShift(root: HTMLElement): PaneShift {
  let before: Snapshot | null = null;
  let running: Running | null = null;
  const frame = () => root.querySelector(`[${PANE_FRAME_ATTR}]`);
  const page = () => root.querySelector<HTMLElement>(`[${PANE_ANCHOR_ATTR}="page"]`);

  function stop(): void {
    for (const animation of running?.animations ?? []) animation.cancel();
    running = null;
    page()?.removeAttribute(LOOSE_ATTR);
  }

  return {
    capture() {
      const card = frame();
      if (!card) return;
      const parts = new Map<Element, DOMRect>();
      const measure = (element: Element) => parts.set(element, element.getBoundingClientRect());
      root.querySelectorAll(MOVERS).forEach(measure);
      for (const header of headersOf(page()))
        for (const block of headerBlocks(header)) measure(block);
      before = { edges: running ? edgesNow(running) : edgesOf(card), parts };
    },
    play() {
      const snapshot = before;
      before = null;
      stop();
      const card = frame();
      if (!snapshot || !card) return;
      const from = snapshot.edges;
      const to = edgesOf(card);
      const left = from.left - to.left;
      const right = from.right - to.right;
      if (Math.abs(left) < 0.5 && Math.abs(right) < 0.5) return;
      const width = to.right - to.left;
      const stretch = (from.right - from.left) / width;
      const timing = {
        duration: stretch > 1 ? PANE_DURATION_MS.open : PANE_DURATION_MS.close,
        easing: CURVE.pointToPoint.timing,
      };
      const animations: Animation[] = [];
      const move = (element: Element, exact: number, scale: string) => {
        if (Math.abs(exact) < 0.5) return;
        // 带缩放的不取整：中途反悔时主视图要与侧边栏从同一条线起步
        const distance = scale === '1' ? toDevicePixel(exact) : exact;
        animations.push(
          element.animate(
            [
              { translate: `${distance}px 0`, scale },
              { translate: '0 0', scale },
            ],
            timing,
          ),
        );
      };
      const box = page();
      const layers = box?.firstElementChild;
      // 先量完所有位置再起播，中间不反复排版
      const moves: [Element, number][] = [];
      for (const element of root.querySelectorAll(MOVERS)) {
        const now = edgesOf(element);
        // 这一次才挂上的部件没有旧位置，跟着主视图的边走
        const old = snapshot.parts.get(element) ?? {
          left: now.left + left,
          right: now.right + right,
        };
        const [start, end] = [old.left - now.left, old.right - now.right];
        const anchor = element.getAttribute(PANE_ANCHOR_ATTR);
        moves.push([
          element,
          anchor === 'start' ? start : anchor === 'end' ? end : (start + end) / 2,
        ]);
      }
      const visit = (parent: Element) => {
        for (const child of parent.children) {
          const old = snapshot.parts.get(child);
          if (!old) continue;
          const now = child.getBoundingClientRect();
          // 页面自己已经带着页头移动 `left`
          if (Math.abs(now.width - old.width) < 1) moves.push([child, old.left - now.left - left]);
          else visit(child);
        }
      };
      headersOf(box).forEach(visit);
      const fills = [...root.querySelectorAll(FILLS)].map((element) => {
        const own = edgesOf(element);
        const middle = (own.left + own.right) / 2;
        const shift = box?.contains(element) ? left : 0;
        return [element, from.left - stretch * to.left - middle * (1 - stretch) - shift] as const;
      });

      const scaled = moves.map(([element, distance]) => {
        return [element, distance, steadyScaleOf(element)] as const;
      });
      const boxScale = box ? steadyScaleOf(box) : '1';
      const layersScale = layers ? steadyScaleOf(layers) : '1';

      for (const [element, distance, scale] of scaled) move(element, distance, scale);
      for (const [element, offset] of fills) {
        const inverse = Array.from({ length: STEADY_STEPS + 1 }, (_, step) => {
          const rest = 1 - step / STEADY_STEPS;
          const scale = 1 / (1 + (stretch - 1) * rest);
          return { transform: `scaleX(${scale}) translateX(${-offset * rest}px)` };
        });
        for (const steady of element.querySelectorAll(STEADY))
          animations.push(steady.animate(inverse, timing));
        animations.push(
          element.animate(
            [
              { transform: `translateX(${offset}px) scaleX(${stretch})` },
              { transform: 'translateX(0px) scaleX(1)' },
            ],
            timing,
          ),
        );
      }
      if (box) {
        // 主视图变宽时右边界随底一起移动，露出的内容不压到正在离开的右侧卡上
        const edge = Math.min(0, right);
        move(box, edge, boxScale);
        if (layers) move(layers, left - edge, layersScale);
        box.toggleAttribute(LOOSE_ATTR, left < 0 || right > 0);
      }
      const mine: Running = { animations, from, to };
      running = mine;
      markPaneShift(timing.duration);
      void Promise.all(animations.map((animation) => animation.finished)).then(
        () => {
          if (running === mine) stop();
        },
        () => {},
      );
    },
    dispose: stop,
  };
}
