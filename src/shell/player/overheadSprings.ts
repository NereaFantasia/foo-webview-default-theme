import type { CSSProperties } from 'react';
import { PRESS_SPRING } from '../../motion/pressMotion.ts';
import { FULL_REST, spring, springPath, type SpringShape } from '../../motion/spring.ts';
import { playScale } from '../../motion/steadyText.ts';
import { REDUCED_MOTION_MS } from '../../motion/timing.ts';

const SPRINGS = {
  /** 外框变形与两层的缩放、位移 */
  change: spring(0.82, 0.4, FULL_REST),
  /** 进场的一层变清 */
  show: spring(0.95, 0.35),
  /** 退场的一层糊掉并淡出 */
  hide: spring(1, 0.2),
  /** 歌词弹出时的位移：冲过头约四分之一再落回 */
  fly: spring(0.42, 0.42),
  /** 歌词弹出时的放大 */
  grow: spring(0.6, 0.36),
  /** 歌词弹出时的纵向伸缩：飞行中拉长，到头时压扁，再抖一下 */
  jelly: spring(0.35, 0.42),
  /** 歌词缩回：先往下蓄力，再加速撞上长条 */
  dive: { ms: 280, easing: 'cubic-bezier(0.45, -0.6, 0.8, 0.35)' },
  /** 展开之前收紧，比别的慢：等待展开的 200 毫秒里走过一半，展开时还在动 */
  press: spring(1, 0.7),
} as const;

interface Leg {
  readonly shape: SpringShape;
  /** 这一段追的位置 */
  readonly to: number;
  /** 走多久换下一段，秒；最后一段不写，走到停稳 */
  readonly seconds?: number;
  /** 这一段开始时受到的撞击，加在速度上，每秒多少 */
  readonly kick?: number;
}

const FRAME_S = 1 / 120;

/** 依次走完几段弹簧，后一段接着前一段的位置与速度；按固定间隔取样，两头都在原位 */
function travel(legs: readonly Leg[]): number[] {
  const track: number[] = [];
  let from = { value: 0, velocity: 0 };
  for (const { shape, to, seconds, kick = 0 } of legs) {
    const path = springPath(shape, from.value, from.velocity + kick, to);
    const span = seconds ?? path.seconds;
    for (let at = 0; at < span; at += FRAME_S) track.push(path.at(at).value);
    from = path.at(span);
  }
  return [...track, 0];
}

const duration = (track: readonly number[]) => (track.length - 1) * FRAME_S * 1000;

/** 右键按下：整条往里沉约 3%，弹过原位再停稳。单位是缩放的增量 */
const PRESSED = travel([
  { shape: PRESS_SPRING, to: -0.045, seconds: 0.1 },
  { shape: { damping: 0.42, response: 0.38 }, to: 0 },
]);

/** 歌词起跑之前长条助跑多久，毫秒（样式表里的 `--lyrics-launch`） */
const RUN_UP_MS = 130;
/** 推出歌词：往上退约 6 助跑，再往下推到越过原位约 9，歌词脱手后长条晃两下停稳。单位是 CSS 像素，向下为正 */
const THROWN = travel([
  { shape: { damping: 1, response: 0.22 }, to: -7, seconds: RUN_UP_MS / 1000 },
  { shape: { damping: 1, response: 0.18 }, to: 11, seconds: 0.085 },
  { shape: { damping: 0.42, response: 0.4 }, to: 0 },
]);
/** 接住歌词：往下迎约 3，被撞得往上弹约 9，晃两下停稳。歌词在 `CATCH_DELAY_MS` 加迎的 100 毫秒时撞上长条 */
const CATCH_DELAY_MS = 115;
const CAUGHT = travel([
  { shape: { damping: 1, response: 0.3 }, to: 5, seconds: 0.1 },
  { shape: { damping: 0.42, response: 0.38 }, to: 0, kick: -330 },
]);
/** 每偏离原位 1 像素，外壳跟着拉长或压扁高度的多少；两侧反着变，是它的六分之一 */
const STRETCH = 0.01;

/** 长条沿 `track` 上下移动：外壳往下时拉长、往上时压扁，内容只跟着移动，不缩放 */
function move(shell: HTMLElement, content: HTMLElement, track: readonly number[], delay = 0) {
  const timing = { duration: duration(track), delay };
  const half = shell.offsetHeight / 2;
  shell.animate(
    track.map((by) => {
      const stretch = by * STRETCH;
      // 缩放以中心为准，再往下挪半个增量：拉长的是底边，压扁的是上缘，贴着底边的进度线不会露到外面
      return {
        scale: `${1 - stretch / 6} ${1 + stretch}`,
        translate: `0 ${by + Math.abs(stretch) * half}px`,
      };
    }),
    timing,
  );
  content.animate(
    track.map((by) => ({ translate: `0 ${by}px` })),
    timing,
  );
}

/** 把歌词推出去：长条先往上助跑，再往下推，歌词脱手后弹回原位 */
export function throwLyrics(shell: HTMLElement, content: HTMLElement): void {
  move(shell, content, THROWN);
}

/** 接住缩回来的歌词：长条迎上去，被它的惯性顶得往上一弹，再落回原位 */
export function catchLyrics(shell: HTMLElement, content: HTMLElement): void {
  move(shell, content, CAUGHT, CATCH_DELAY_MS);
}

/**
 * 右键按下时整条沉下去再弹回。从按下起一次交给浏览器播完：弹回若等到松手才开始，会被搭菜单占住的主线程拖住，
 * 看上去像在等菜单展开
 */
export function pressBar(...layers: readonly HTMLElement[]): void {
  const values = PRESSED.map((by) => 1 + by);
  for (const layer of layers)
    playScale(layer, values, { duration: duration(PRESSED) }, 'transform');
}

function variables(reduced: boolean): CSSProperties {
  return Object.fromEntries([
    ['--lyrics-launch', `${reduced ? 0 : RUN_UP_MS}ms`],
    ...Object.entries(SPRINGS).flatMap(([name, { ms, easing }]) => [
      [`--spring-${name}`, easing],
      [`--spring-${name}-ms`, `${reduced ? REDUCED_MOTION_MS : ms}ms`],
    ]),
  ]);
}

/** 外框变形的弹簧，`overheadMorph.ts` 用 */
export const CHANGE = SPRINGS.change;

const FULL = variables(false);
const REDUCED = variables(true);

/**
 * 播放栏展开、收起与按住的弹簧，写给样式表用：`--spring-<名字>` 是曲线，`--spring-<名字>-ms` 是时长
 * `--lyrics-launch` 是歌词等长条助跑多久才起跑
 */
export function overheadSprings(reduced: boolean): CSSProperties {
  return reduced ? REDUCED : FULL;
}
