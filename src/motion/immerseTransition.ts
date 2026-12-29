import type { LayerMotion } from './pageTransition.ts';
import { holdPressLayers, settled } from './steadyText.ts';
import type { SurfaceTransition } from './surfaceTransition.ts';
import { CURVE, motionDuration } from './timing.ts';

/**
 * 进出沉浸视图的过渡。进入时主窗口以底边为轴向后仰，同时变糊、变暗；沉浸视图从近处由糊到清落到原位。
 * 离开时反过来，而且更快
 *
 * 倾斜、淡入与压暗各自成段，由合成线程推进；同一段里混进不能合成的属性，整段都会退回主线程。`blur()` 的动画不能
 * 合成，半径每变一次就要重划全窗的图层，所以模糊只分 `BLUR_STEPS` 级跳变
 */
export const IMMERSE_MS = { enter: 480, leave: 340 } as const;

/** 沉浸视图淡入淡出的起止，占全程的比例：主窗口后仰的前一段要看得见 */
const FADE = { enter: { from: 0.1, to: 0.55 }, leave: { from: 0.2, to: 0.8 } } as const;

const PERSPECTIVE = 'perspective(1600px)';
const REST = `${PERSPECTIVE} rotateX(0deg) scale(1)`;
/** 离开原位时的样子：`blur` 是模糊半径，像素；`shade` 是压暗的浓度，0–1 */
const WINDOW_AWAY = {
  transform: `${PERSPECTIVE} rotateX(7deg) scale(0.94)`,
  blur: 14,
  shade: 0.55,
} as const;
const VIEW_NEAR = {
  transform: `${PERSPECTIVE} rotateX(-5deg) scale(1.08)`,
  blur: 18,
  shade: 0.4,
} as const;
const BLUR_STEPS = 5;

export interface ImmerseMotion {
  /** 沉浸视图 */
  readonly view: readonly LayerMotion[];
  /** 盖在沉浸视图上的黑色层，以不透明度压暗画面 */
  readonly viewShade: LayerMotion;
  /** 整个主窗口，不含窗口背景 */
  readonly window: readonly LayerMotion[];
  readonly windowShade: LayerMotion;
  /** 中央区域里正在离场的一层：不动，留到过渡结束才移走 */
  readonly page: readonly LayerMotion[];
}

/** `entering` 为假是离开沉浸视图，不论经后退还是去了别的地点 */
export function immerseTransition(entering: boolean, reduced: boolean): ImmerseMotion {
  const pace = entering ? 'enter' : 'leave';
  const { from, to } = FADE[pace];
  const duration = motionDuration(IMMERSE_MS[pace], reduced);
  // 离场的视图停在终态，与移走它的那次渲染之间不闪回；其余播完就撤，不把变换留在面上
  const layer = (
    keyframes: Keyframe[],
    easing: string,
    fill: LayerMotion['options']['fill'] = 'none',
  ): LayerMotion => ({ keyframes, options: { duration, easing, fill } });
  const ease = CURVE.pointToPoint.timing;
  const linear = CURVE.linear.timing;
  const fill = entering ? 'none' : 'forwards';
  const start = entering ? 0 : 1;
  /** 从原位到 `away`（`leaving`），或反过来 */
  const move = (away: typeof WINDOW_AWAY | typeof VIEW_NEAR, leaving: boolean): LayerMotion[] => {
    const order = <T>(frames: T[]): T[] => (leaving ? frames : frames.reverse());
    const blurs = Array.from({ length: BLUR_STEPS + 1 }, (_, step) => {
      const progress = CURVE.pointToPoint.ease(step / BLUR_STEPS);
      const radius = away.blur * (leaving ? progress : 1 - progress);
      return { filter: `blur(${radius.toFixed(2)}px)`, easing: 'step-end' };
    });
    return [
      layer(
        order([{ transform: REST }, { transform: away.transform }]),
        ease,
        leaving ? fill : 'none',
      ),
      layer(blurs, linear, leaving ? fill : 'none'),
    ];
  };
  const shade = (strength: number, leaving: boolean): LayerMotion =>
    layer(
      leaving ? [{ opacity: 0 }, { opacity: strength }] : [{ opacity: strength }, { opacity: 0 }],
      ease,
    );
  return {
    view: [
      layer(
        [
          { opacity: start, offset: 0 },
          { opacity: start, offset: from },
          { opacity: 1 - start, offset: to },
          { opacity: 1 - start, offset: 1 },
        ],
        linear,
        fill,
      ),
      ...move(VIEW_NEAR, !entering),
    ],
    viewShade: shade(VIEW_NEAR.shade, !entering),
    window: move(WINDOW_AWAY, entering),
    windowShade: shade(WINDOW_AWAY.shade, entering),
    page: [layer([{ visibility: 'visible' }, { visibility: 'visible' }], linear)],
  };
}

/**
 * 在元素上播放一组动画，先停掉它身上还在播的。进场没播完就离场，或离场没播完又被接回来时，从停下那一刻的
 * 画面折回，不跳回起点
 */
export function playImmerse(element: HTMLElement, motions: readonly LayerMotion[]): Animation[] {
  const running = element.getAnimations();
  if (!running.length)
    return motions.map(({ keyframes, options }) => element.animate(keyframes, options));
  const { opacity, transform, filter } = getComputedStyle(element);
  const now: Keyframe = { opacity, transform, filter };
  const midway = running.some((animation) => animation.playState === 'running');
  for (const animation of running) animation.cancel();
  return motions.map(({ keyframes, options }) => {
    const [first, ...rest] = keyframes;
    const start = Object.fromEntries(
      Object.entries(first ?? {}).map(([name, value]) => [name, (midway && now[name]) || value]),
    );
    return element.animate([start, ...rest], options);
  });
}

/**
 * 浮层开合取进出沉浸视图的两层动效。`view` 是浮层，带 `data-immerse-shade` 的子元素压暗它；`window` 是浮层背后的
 * 前景，用降低不透明度代替盖黑层，更下面的背景不受影响，浮层开着时停在退后处
 */
export function createImmerseSurface(
  element: HTMLElement,
  side: 'view' | 'window' = 'view',
): SurfaceTransition {
  let animations: Animation[] = [];
  let generation = 0;
  const cancel = () => {
    generation++;
    for (const animation of animations) animation.cancel();
    animations = [];
  };
  const playView = (visible: boolean, reduced: boolean): Animation[] => {
    const { view, viewShade } = immerseTransition(visible, reduced);
    const shade = element.querySelector<HTMLElement>(':scope > [data-immerse-shade]');
    return [...playImmerse(element, view), ...(shade ? playImmerse(shade, [viewShade]) : [])];
  };
  const playWindow = (visible: boolean, reduced: boolean): Animation[] => {
    const { window: recede, windowShade } = immerseTransition(visible, reduced);
    const dim: LayerMotion = {
      ...windowShade,
      keyframes: windowShade.keyframes.map(({ opacity }) => ({ opacity: 1 - Number(opacity) })),
    };
    return playImmerse(
      element,
      [...recede, dim].map((one) =>
        visible ? { ...one, options: { ...one.options, fill: 'forwards' } } : one,
      ),
    );
  };
  return {
    play(visible, reduced) {
      const mine = ++generation;
      animations = (side === 'view' ? playView : playWindow)(visible, reduced);
      // 正在落回原位的一层：途中不给按键建图层，停稳后文字才清楚
      if (visible === (side === 'view')) holdPressLayers(element, settled(animations));
      return Promise.all(animations.map((animation) => animation.finished)).then(
        () => mine === generation,
        () => false,
      );
    },
    jump: cancel,
    setPlaybackRate(rate) {
      for (const animation of animations) animation.updatePlaybackRate(rate);
    },
    setPlayState(state) {
      for (const animation of animations) {
        if (state === 'paused') animation.pause();
        else animation.play();
      }
    },
    dispose: cancel,
  };
}
