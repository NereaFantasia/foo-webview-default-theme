import { clamp01, follow, smooth, type SpringState } from '../jewel-case/springs.ts';

/**
 * 侧栏姿态的参数，角度单位为度，时长为弹簧的感知时长（毫秒）
 *
 * - `rest`：静止时绕外侧边的转角，内侧的边退远，与书架两侧盒子的朝向一致
 * - `swing`：完全收起时多转的角度，展开时随滑出进度转回
 * - `solid`：滑出进度达到此值时内容完全显现
 * - `yaw`、`pitch`：指针从舞台中央移到边缘时的附加转角，`sway` 是跟随指针的时长
 * - `flatten`：拖动开始时转正、结束后转回的时长
 */
const POSE = { rest: 12, swing: 40, solid: 0.7, yaw: 2, pitch: 1.2, sway: 900, flatten: 220 };
/** 外侧边离窗口侧边的距离（CSS 像素），与播放栏、控制层的键对齐 */
export const SIDE_EDGE_INSET = 32;

export interface SidePose {
  attach(panel: HTMLElement | null): void;
  /** 挂上或卸下失焦的外框，它的各级逐个淡入淡出：在外框或面板上改不透明度，其中的背景模糊会失效 */
  attachHaze(haze: HTMLElement | null): void;
  /** 场景逐帧给出的滑出进度，正数在右边，负数在左边 */
  setShown(shown: number): void;
  /** 歌词本取出的进度，面板随之淡出 */
  setVeil(amount: number): void;
  /** `tilted` 为假时面板正对屏幕；`reduced` 为真时不跟随指针，转正也直接到位 */
  configure(options: { readonly tilted: boolean; readonly reduced: boolean }): void;
  /** 跟随舞台上的指针与拖动，返回停止的函数 */
  watch(stage: HTMLElement): () => void;
}

/** 正在队列里拖动排序。拖动期间副本挂在视图之外 */
const sorting = (): boolean => document.querySelector('[data-queue-drag-preview]') !== null;

/**
 * 侧栏面板在场景空间里的姿态：滑出、倾斜、跟随指针与淡出合成一个变换，直接写到元素上，不经渲染。
 * 指针进入面板后停止跟随，避免要点的行移动。拖动时转正：落点按未倾斜的行高计算
 */
export function createSidePose(): SidePose {
  let panel: HTMLElement | null = null;
  let haze: HTMLElement | null = null;
  let shown = 0;
  let left = false;
  let veil = 0;
  let tilted = true;
  let reduced = false;
  let dragging = false;
  let aim = { yaw: 0, pitch: 0 };
  const yaw: SpringState = { x: 0, v: 0 };
  const pitch: SpringState = { x: 0, v: 0 };
  const flat: SpringState = { x: 0, v: 0 };
  let frame = 0;
  let last = 0;

  function place(): void {
    if (!panel) return;
    const inward = left ? 1 : -1;
    const lean = tilted ? POSE.rest * (1 - flat.x) : 0;
    const turn = inward * (lean + POSE.swing * (1 - shown)) + yaw.x * (1 - flat.x);
    panel.toggleAttribute('data-left', left);
    panel.style.left = left ? `${SIDE_EDGE_INSET}px` : '';
    panel.style.right = left ? '' : `${SIDE_EDGE_INSET}px`;
    panel.style.transform = `rotateY(${turn}deg) rotateX(${pitch.x * (1 - flat.x)}deg)`;
    panel.inert = veil > 0;
    const opacity = smooth(0, POSE.solid, shown) * (1 - veil);
    const content = panel.lastElementChild;
    for (const layer of [...(haze?.children ?? []), content])
      if (layer instanceof HTMLElement) layer.style.opacity = opacity < 1 ? String(opacity) : '';
  }

  function step(now: number): void {
    frame = 0;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const flatTo = dragging ? 1 : 0;
    if (reduced) {
      for (const spring of [yaw, pitch]) Object.assign(spring, { x: 0, v: 0 });
      Object.assign(flat, { x: flatTo, v: 0 });
      place();
      return;
    }
    const moving = [
      follow(yaw, aim.yaw, POSE.sway, 0, dt),
      follow(pitch, aim.pitch, POSE.sway, 0, dt),
      follow(flat, flatTo, POSE.flatten, 0, dt),
    ].some(Boolean);
    place();
    if (moving) frame = requestAnimationFrame(step);
  }
  function wake(): void {
    if (frame || !panel) return;
    last = performance.now();
    frame = requestAnimationFrame(step);
  }

  const inside = (target: EventTarget | null): boolean =>
    target instanceof Node && (panel?.contains(target) ?? false);

  return {
    attach(next) {
      panel = next;
      place();
    },
    attachHaze(next) {
      haze = next;
      place();
    },
    setShown(next) {
      shown = clamp01(Math.abs(next));
      // 完全收起时没有方向，沿用上一次的那一边
      if (next !== 0) left = next < 0;
      place();
    },
    setVeil(amount) {
      veil = amount;
      place();
    },
    configure(options) {
      ({ tilted, reduced } = options);
      if (!tilted || reduced) aim = { yaw: 0, pitch: 0 };
      place();
      wake();
    },
    watch(stage) {
      const events = new AbortController();
      const { signal } = events;
      const drag = (on: boolean): void => {
        if (on === dragging) return;
        dragging = on;
        wake();
      };
      stage.addEventListener(
        'pointermove',
        ({ target, clientX, clientY }) => {
          drag(sorting());
          if (!tilted || reduced) return;
          aim = inside(target)
            ? { yaw: yaw.x, pitch: pitch.x }
            : {
                yaw: POSE.yaw * ((2 * clientX) / window.innerWidth - 1),
                pitch: POSE.pitch * (1 - (2 * clientY) / window.innerHeight),
              };
          wake();
        },
        { signal, passive: true },
      );
      stage.addEventListener(
        'pointerleave',
        () => {
          aim = { yaw: 0, pitch: 0 };
          wake();
        },
        { signal },
      );
      // 从别处拖来的曲目与文件只有 `dragover`，没有指针事件
      stage.addEventListener('dragover', ({ target }) => drag(inside(target)), { signal });
      for (const type of ['pointerup', 'pointercancel', 'drop', 'dragend'] as const)
        stage.addEventListener(type, () => drag(false), { signal });
      return () => {
        events.abort();
        dragging = false;
        cancelAnimationFrame(frame);
        frame = 0;
      };
    },
  };
}
