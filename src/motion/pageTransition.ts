import { CURVE, DURATION_MS, motionDuration } from './timing.ts';

/**
 * 页面切换的两种过渡：`refresh` 是切侧边栏项，两页一起上移；`drill` 是进二级地点，两页一起往后退，新内容从近处落到
 * 原位。后退时方向反过来，而且更快。纵深的方向与进出沉浸视图（`immerseTransition.ts`）一致
 *
 * 换页一天要看很多次，所以幅度小、不倾斜、不带模糊
 */
export type PageTransitionKind = 'refresh' | 'drill';
export type NavDirection = 'forward' | 'back';

/** 一层上的一段 Web Animations 动画 */
export interface LayerMotion {
  readonly keyframes: Keyframe[];
  readonly options: {
    readonly duration: number;
    readonly easing: string;
    readonly delay?: number;
    /**
     * 离场的停在终态：动画结束到旧内容真正移走之间隔着一次渲染，不停住会闪回原样一帧。进场的在等待期间停在起点
     */
    readonly fill: 'none' | 'forwards' | 'backwards' | 'both';
  };
}

export interface PageMotion {
  /** 新内容，从出场位置走到原位 */
  readonly enter: readonly LayerMotion[];
  /** 旧内容，淡出离场；全部结束后移走 */
  readonly exit: readonly LayerMotion[];
  /** 新内容的页头各部分是否另外错开淡入，样式见 `CentralView.module.css` 的 `data-staged` */
  readonly staged: boolean;
  /** 新内容是否从比原大还大的样子缩回来，期间按键不能建图层，见 `steadyText.ts` */
  readonly enlarged: boolean;
}

/** 新内容比旧内容晚多久起步，毫秒。旧内容此时已淡到看不清文字，两页不重影，中间也没有空白 */
export const ENTER_LAG_MS = 60;
/** 切侧边栏项时新内容从这么远处移入，像素；旧内容朝同一方向移动一半。取整数免得结束时差一个设备像素 */
export const REFRESH_DISTANCE_PX = 24;
/** 页内换视图时新内容上移的距离，像素 */
export const VIEW_DISTANCE_PX = 12;
/** 深入时新内容从近处的比例落到原大，旧内容退到后面的比例；后退时两者对调 */
export const DRILL_NEAR = 1.04;
export const DRILL_BEHIND = 0.97;

function motion(
  keyframes: Keyframe[],
  ms: number,
  easing: string,
  reduced: boolean,
  fill: LayerMotion['options']['fill'] = 'none',
): LayerMotion {
  return { keyframes, options: { duration: motionDuration(ms, reduced), easing, fill } };
}

/**
 * 新内容进场：83 ms 线性淡入配一段移动。移动用点到点曲线，起步慢，淡入之后还看得见落位；减速曲线在淡入期间就走完大半，
 * 看上去只剩淡变
 */
function arrive(from: string, moveMs: number, delay: number, reduced: boolean): LayerMotion[] {
  const legs = [
    motion([{ opacity: 0 }, { opacity: 1 }], DURATION_MS.faster, CURVE.linear.timing, reduced),
    motion(
      [{ transform: from }, { transform: 'none' }],
      moveMs,
      CURVE.pointToPoint.timing,
      reduced,
    ),
  ];
  return legs.map(({ keyframes, options }) => ({
    keyframes,
    options: { ...options, delay: reduced ? 0 : delay, fill: 'backwards' },
  }));
}

/**
 * 一次切换里两层各自的动画。新内容的移动前进取 333 ms，后退缩到 250 ms；旧内容 83 ms 线性淡出，同时移动 167 ms
 * 只有前进深入时页头错开：切侧边栏项太频繁，后退是回到看过的页面
 * 减弱动效时每段都缩到 1 ms，结束事件照常发，等离场结束才移走旧内容的逻辑不受影响
 */
export function pageTransition(
  kind: PageTransitionKind,
  direction: NavDirection,
  reduced: boolean,
): PageMotion {
  const forward = direction === 'forward';
  const sign = forward ? 1 : -1;
  const [from, to] =
    kind === 'refresh'
      ? [
          `translateY(${sign * REFRESH_DISTANCE_PX}px)`,
          `translateY(${(-sign * REFRESH_DISTANCE_PX) / 2}px)`,
        ]
      : forward
        ? [`scale(${DRILL_NEAR})`, `scale(${DRILL_BEHIND})`]
        : [`scale(${DRILL_BEHIND})`, `scale(${DRILL_NEAR})`];
  const leave = (keyframes: Keyframe[], ms: number, curve: string) =>
    motion(keyframes, ms, curve, reduced, 'forwards');
  return {
    enter: arrive(from, forward ? DURATION_MS.slow : DURATION_MS.normal, ENTER_LAG_MS, reduced),
    exit: [
      leave([{ opacity: 1 }, { opacity: 0 }], DURATION_MS.faster, CURVE.linear.timing),
      leave(
        [{ transform: 'none' }, { transform: to }],
        DURATION_MS.fast,
        CURVE.decelerateMid.timing,
      ),
    ],
    staged: kind === 'drill' && forward && !reduced,
    enlarged: kind === 'drill' && forward,
  };
}

/** 页内换视图：区域比整页小，移动 12 px、250 ms。旧内容当场换掉，没有离场动画，所以不等待 */
export function viewSwitch(reduced: boolean): readonly LayerMotion[] {
  return arrive(`translateY(${VIEW_DISTANCE_PX}px)`, DURATION_MS.normal, 0, reduced);
}
