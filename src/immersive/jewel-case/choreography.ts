import { Euler, Quaternion, Vector3, type Group } from 'three';
import { OPEN_ANGLE } from './jewelCase.ts';
import { clamp01, follow, lerp, smooth, springAt, type SpringState } from './springs.ts';
import {
  CASE_HEIGHT,
  CASE_WIDTH,
  DISTANCE,
  MM,
  type Formation,
  type StageSize,
} from './formation.ts';
import { STAIRCASE } from './stairs.ts';
import {
  comeIn,
  moveBox,
  newBoxMove,
  opacityOf,
  relocate,
  settleMove,
  stepMove,
  type BoxMove,
} from './boxMoves.ts';
import type { BeatFeed } from '../scene/beatFeed.ts';
import { bendBox, createGroove, sweepBox } from './groove.ts';
import { createScroll, SCROLL } from './scroll.ts';

const RAD = Math.PI / 180;

/**
 * 拖动换盒子的参数。指针横移 `step` 像素移过一只盒子；松手前指针停住超过 `rest` 毫秒时，不按速度推算落点
 */
const PAN = { step: 160, rest: 80 };
/** 停止操作满此时长（毫秒）后，落点的盒子才点亮。在滚动途中再次操作时，预先展开同样等待此时长 */
const HOLD = 140;

/**
 * 开合参数，时长均为毫秒。选中的盒子先前移，再打开盒盖，两侧的盒子让位。收起时合盖、后退与让位复原同时开始
 *
 * - `scale`：展开后相对原大的放大倍数。放不下时缩小，左右各留 `SIDE.margin`、上下各留 `clear` 像素，后者为底部的播放栏留出空间
 * - `z`：展开的两页所在的深度（CSS 像素，朝镜头为正）
 * - `pose`、`poseBounce`、`poseBack`：前移的时长与回弹，以及后退的时长
 * - `lift`：前移途中朝镜头抬起的高度（CSS 像素）
 * - `lidOpen`、`lidBounce`、`lidClose`：开盖的时长与回弹，以及合盖的时长
 * - `lidAt`：前移达到此进度后开始开盖。在展开状态下更换选中项时不等待
 * - `spread`、`spreadDelay`：让位的时长，以及开始展开到让位的间隔
 * - `room`、`recede`：让位的盒子沿队形移开的级数与退远的比例
 * - `blur`、`dim`：让位时下层的虚化半径（CSS 像素）与压暗后的亮度比例
 * - `preHold`：静止时首次操作后，落点的盒子预先展开前等待的时长
 * - `reach`：距落点不足此级数时才预先展开，展开的位置也随剩余距离移动。
 *   连续滚动多只时，避免在途中展开后停下等待其余盒子
 */
const OPEN = {
  scale: 1.3,
  z: 60,
  clear: 100,
  pose: 550,
  poseBounce: 0.15,
  poseBack: 650,
  lift: 70,
  lidOpen: 600,
  lidBounce: 0.2,
  lidClose: 650,
  lidAt: 0.45,
  spread: 700,
  spreadDelay: 60,
  room: 1.6,
  recede: 0.12,
  blur: 6,
  dim: 0.7,
  preHold: 90,
  reach: 1,
};
/** 景深参数：`blur` 是下层的虚化半径（CSS 像素），`dim` 是压暗后的亮度比例。清晰范围由队形决定 */
const DEPTH = { blur: 4, dim: 0.85 };

/**
 * 侧栏让位的参数
 *
 * - `slide`：侧栏滑入滑出的时长（毫秒），不回弹。进度由 `end` 返回，供侧栏定位。换边时先收起，再从另一侧滑出
 * - `fly`、`bounce`：盒子横移的时长（毫秒）与回弹。横移后队形位于剩余区域的中央
 * - `lag`：相邻盒子出发的间隔（毫秒），离侧栏近的先出发
 * - `fade`：伸到侧栏后面的盒子的不透明度，这些盒子同时绘制到虚化的下层。侧栏没有底色，盒子完全淡出才不干扰文字。
 *   展开的两页会缩小以避开侧栏
 * - `margin`：展开的两页左右留出的边距（CSS 像素）
 */
const SIDE = { slide: 450, fly: 500, bounce: 0.25, lag: 45, fade: 0, margin: 32 };
/** 盒子以原大置于 `OPEN.z` 时，每毫米在画面上的宽度（CSS 像素） */
const OPEN_MM = MM * (DISTANCE / (DISTANCE - OPEN.z));

/**
 * 入场参数。入场叠加在当前队形上，每只盒子从所在级数向后偏移 `far` 级处出发，由弹簧收回
 *
 * - `fly`、`bounce`：弹簧的感知时长（毫秒）与回弹
 * - `lag`：相邻盒子出发的间隔（毫秒），最前面的先出发
 * - `turnFrom`、`turnTo`：选中的盒子在这段行程内转为正对镜头
 * - `swayFrom`：从此行程起逐渐加入摆动与律动
 */
const FLIGHT = {
  fly: 800,
  bounce: 0.15,
  lag: 40,
  far: 9,
  turnFrom: 0.25,
  turnTo: 0.8,
  swayFrom: 0.5,
};
/** 碟片转动的参数：`rpm` 是播放时的转速（圈每分钟），`ease` 是起停的时间常数（秒） */
const DISC = { rpm: 5, ease: 0.5 };

/**
 * 退场参数。盒子沿入场路径退远 `far` 级，后半程淡出，最远的先出发，间隔 `lag` 毫秒。
 * `fly` 是单只盒子的退场时长（毫秒），`openFly` 是盒子展开时退场所用的时长
 */
const OUTRO = { lag: 20, far: 8, fly: 380, openFly: 520 };

/**
 * 拖动查看的参数。拖动 `px` 像素时左右转动 `yaw` 度、上下转动 `pitch` 度，超出后阻力逐渐增大。
 * 松手后以当时的速度在 `back` 毫秒内回正
 */
const FREE = { yaw: 25, pitch: 15, px: 150, back: 450 };
/**
 * 翻面参数。横向拖动超过 `at` 度，或松手时速度超过 `fling` 像素每秒，转为翻面。
 * `duration` 是转动半圈的时长（毫秒），`lift` 是途中朝镜头前移的距离（CSS 像素）。
 * 翻转中的盒子绘制在最前面，两侧的盒子不让位
 */
const FLIP = { duration: 620, lift: 90, at: 60, fling: 900 };

/** 超出范围后的阻力：超出的部分先减半，再逐渐收紧 */
function rubber(raw: number, limit: number): number {
  const over = Math.abs(raw) - limit;
  return over <= 0 ? raw : Math.sign(raw) * (limit + (over / (1 + over / limit)) * 0.5);
}

/** 一只盒子的动作状态，随盒子保留 */
export interface BoxMotion {
  readonly pose: SpringState;
  readonly lid: SpringState;
  readonly flip: SpringState;
  flipSign: number;
  /** 入场时选中的盒子提前转正的程度，由行程决定 */
  boost: number;
  lit: number;
  /** 为侧栏让位的横移量（屏幕上的 CSS 像素）。新建的盒子直接取当时的目标值 */
  shift: SpringState | null;
  /** 随拍倾侧的方向与程度：1 为向左下倾到最大，-1 为向右下 */
  lean: number;
  /** 更换条目引起的滑动、进场与离开 */
  readonly move: BoxMove;
}

export const newBoxMotion = (): BoxMotion => ({
  pose: { x: 0, v: 0 },
  lid: { x: 0, v: 0 },
  flip: { x: 0, v: 0 },
  flipSign: 1,
  boost: 0,
  lit: 0,
  shift: null,
  lean: 0,
  move: newBoxMove(),
});

/** 盒子在一帧中的绘制参数 */
export interface BoxFrame {
  readonly shown: boolean;
  /** 整只盒子的不透明度 */
  readonly whole: number;
  /** 清晰程度：1 为完全清晰，0 为完全虚化 */
  readonly sharp: number;
  /** 盒盖打开的程度 */
  readonly lifted: number;
  /** 绘制次序，值大的后绘制并覆盖其他盒子 */
  readonly order: number;
  /** 鼓点顶起的高度（CSS 像素，负值表示下沉） */
  readonly rise: number;
}

const HIDDEN: BoxFrame = { shown: false, whole: 0, sharp: 1, lifted: 0, order: 0, rise: 0 };

const openAt = new Vector3();
const openTurn = new Quaternion();
const euler = new Euler(0, 0, 0, 'YXZ');
const pivot = new Vector3();
const spin = new Quaternion();
const UP = new Vector3(0, 1, 0);

/**
 * 盒子的动作编排，包括滚动、入场与退场、开合与预先展开、翻面、拖动查看与摆动。只计算姿态，不涉及渲染资源
 *
 * 动作模拟有重量的实物，不使用界面控件的时长与曲线。位移与开合由弹簧驱动，目标改变时从当前位置与速度继续。
 * 同一只盒子的多个动作按进度重叠，不等待前一动作停稳。盒子的位置与朝向由队形（`Formation`）决定
 */
export function createChoreography(initial: Formation = STAIRCASE) {
  let formation = initial;
  const scroll = createScroll();
  let time = 0;
  let lastGo = -1e9;
  let readyAt = -1e9;
  let phase: 'off' | 'on' | 'out' = 'off';
  let phaseClock = 0;
  let outFly = OUTRO.fly;
  let outro = { first: 0, last: 0, end: 0 };
  // `still` 为 true 时，选中的盒子不播放飞入动画，入场期间始终位于自己的位置
  let entry: {
    start: number;
    first: number;
    last: number;
    hero: number;
    still: boolean;
  } | null = null;
  let openTarget = false;
  let want = false;
  let openedAt = -1e9;
  let switched = false;
  let openness = 0;
  const spread: SpringState = { x: 0, v: 0 };
  let focus = 0;
  let swayOn = true;
  let grooveOn = true;
  let swayGain = 0;
  let clock = 0;
  // 随拍倾侧。`liveGain` 是律动的允许程度，关闭律动、减弱动态效果、拖动或不在场时降为 0
  const groove = createGroove();
  let liveGain = 0;
  // 碟片转动的开关、当前转速（弧度每秒）与累计转角
  let spinOn = true;
  let discSpeed = 0;
  let discTurn = 0;
  let flipWanted = false;
  let reduced = false;
  const look = { yaw: { x: 0, v: 0 }, pitch: { x: 0, v: 0 }, index: -1 };
  // `pan` 为 true 时拖动整串换盒子，否则转动选中的盒子
  const drag = {
    on: false,
    pan: false,
    x0: 0,
    y0: 0,
    x: 0,
    y: 0,
    t: 0,
    vx: 0,
    vy: 0,
    moved: false,
  };
  const turning = () => drag.on && !drag.pan;
  const panning = () => drag.on && drag.pan && drag.moved;
  /** 指针横移的像素数换算为滚动的只数。盒子跟着指针走，往右拖滚向靠前的，镜像时相反 */
  const boxesOf = (px: number) => (formation.mirrored ? px : -px) / PAN.step;
  let position = 0;
  let speed = 0;
  let stirring = false;
  // 侧栏的开合、占用宽度、目标侧（1 为右，-1 为左）与当前所在侧，
  // 以及盒子横移的目标、上一个目标与侧栏开合的时刻。各盒子按级数错开出发
  let sideOpen = false;
  let reserve = 0;
  let sideAt = 1;
  let panelAt = 1;
  const side: SpringState = { x: 0, v: 0 };
  let shiftTo = 0;
  let shiftFrom = 0;
  let shiftAt = -1e9;

  /** 第 `index` 只盒子的入场行程，以及距其最终位置的级数。未参与本次入场的盒子视为已落定 */
  function flightOf(index: number): readonly [number, number] {
    if (!entry || index < entry.first || index > entry.last) return [1, 0];
    if (entry.still && index === entry.hero) return [1, 0];
    const ms = time - entry.start - (index - entry.first) * FLIGHT.lag;
    if (ms <= 0) return [0, FLIGHT.far];
    const omega = (2 * Math.PI * 1000) / FLIGHT.fly;
    return [ms / FLIGHT.fly, springAt(FLIGHT.far, 0, omega, 1 - FLIGHT.bounce, ms / 1000)[0]];
  }

  let flipOk = true;
  const flippable = () => phase === 'on' && flipOk;

  /** 第 `level` 级当前的横移目标。侧栏开合后，离侧栏近的盒子先切换目标 */
  const shiftTargetOf = (level: number) => {
    const delay = Math.max(0, formation.view.ahead + 1 - level) * SIDE.lag;
    return time - shiftAt >= delay ? shiftTo : shiftFrom;
  };

  /** 选中项一页的宽度（毫米） */
  const pageWidth = () => formation.width ?? CASE_WIDTH;

  /** 展开的两页相对原大的放大倍数。放不下时缩小到侧栏以外的区域，并随侧栏滑出的进度过渡 */
  const openScaleOf = (stage: StageSize) => {
    const wide =
      stage.width -
      reserve * clamp01(side.x) -
      2 * (SIDE.margin + Math.abs(formation.openSpot[0]) * stage.width);
    const tall = stage.height - 2 * OPEN.clear;
    return Math.max(
      0.5,
      Math.min(
        formation.openScale?.(stage) ?? OPEN.scale,
        wide / (2 * pageWidth() * OPEN_MM),
        tall / (CASE_HEIGHT * OPEN_MM),
      ),
    );
  };

  /** 落点换到另一只盒子时记下时刻，并撤销翻面 */
  function landed(velocity: number) {
    lastGo = time;
    readyAt = time + (Math.abs(velocity) > 0.5 ? HOLD : OPEN.preHold);
    if (openTarget) switched = true;
    flipWanted = false;
  }

  function goTo(index: number) {
    // 拖动换盒子期间位置由指针决定
    if (phase === 'out' || panning()) return;
    if (phase === 'off' || reduced) {
      // 退场结束后可能当帧就用新条目入场，不能等下一次 begin 再同步画面中心
      scroll.jump(index);
      position = scroll.rest;
      speed = 0;
      return;
    }
    const velocity = scroll.goTo(index, time);
    if (velocity === null) return;
    landed(velocity);
    drag.on = false;
  }

  /**
   * 开始翻面或翻回。`sign` 是翻到背面的转动方向，从背面翻回时继续朝该方向转动，途中折返时沿原路返回。
   * `velocity` 是初始角速度（度每秒）
   */
  function setFlip(motion: BoxMotion | undefined, next: boolean, sign = 1, velocity = 0) {
    if (!motion || !flippable() || next === flipWanted) return;
    if (next && motion.flip.x < 0.02) motion.flipSign = sign;
    if (!next && motion.flip.x > 0.98) motion.flipSign = -sign;
    flipWanted = next;
    motion.flip.v = Math.max(-4, Math.min(4, velocity / (180 * motion.flipSign)));
  }

  return {
    get rest() {
      return scroll.rest;
    },
    /** 是否正在拖动整串盒子换盒子 */
    get panning() {
      return panning();
    },
    get formation() {
      return formation;
    },
    /** 更换队形，下一帧生效，没有过渡。需要过渡时由调用方先退场，更换后再入场 */
    setFormation(next: Formation) {
      formation = next;
    },
    /** 整串盒子当前滚动到的位置（只，含小数），滚动时每帧更新，直接跳转时立即更新 */
    get position() {
      return position;
    },
    get open() {
      return openTarget;
    },
    get phase() {
      return phase;
    },
    get flipped() {
      return flipWanted;
    },
    /** 是否正在播放入场的飞入动画 */
    get flying() {
      return entry !== null;
    },
    /** 选中的盒子是否处于查看状态：展开、翻到背面或正在拖动转动 */
    get engaged() {
      return phase === 'on' && (openTarget || flipWanted || (turning() && drag.moved));
    },
    goTo,
    /** 条目表前端增减条目时，整串盒子随之平移，画面不变 */
    shift(delta: number, nextCount: number) {
      scroll.shift(delta, nextCount);
      look.index += delta;
      if (entry)
        entry = {
          ...entry,
          first: entry.first + delta,
          last: entry.last + delta,
          hero: entry.hero + delta,
        };
    },
    /** 使新建的盒子在让位之后进场，规则见 `comeIn` */
    arrive(motion: BoxMotion, order: number, pulled: boolean) {
      comeIn(motion.move, time, order, pulled);
    },
    /** 使盒子离开原位置，再从新位置进场，规则见 `relocate` */
    relocate(motion: BoxMotion, order: number, pulled: boolean) {
      relocate(motion.move, time, order, pulled);
    },
    setCount: scroll.setCount,
    /** 选中项能否翻面，缺省为能。不能时按键与拖动均不触发翻面，已翻到背面的也不翻回 */
    setFlippable(next: boolean) {
      flipOk = next;
    },
    setReduced(next: boolean) {
      reduced = next;
    },
    setSway(next: boolean) {
      swayOn = next;
    },
    /** 律动开关。关闭后没有自由摆动、随拍倾侧与鼓点顶起，不影响碟片转动 */
    setGroove(next: boolean) {
      grooveOn = next;
    },
    /** 碟片转动开关。关闭后按起停的时间常数减速，停在当时的角度 */
    setSpin(next: boolean) {
      spinOn = next;
    },
    /** 当前曲目的节拍数据。为 null 时各盒子自由摆动 */
    setTempo(next: BeatFeed | null) {
      groove.setTempo(next);
    },
    /** 碟片的累计转角（弧度）。开关开启、正在播放且未减弱动态效果时才转动 */
    get discTurn() {
      return discTurn;
    },
    /** 碟片是否仍在转动，包括减速过程 */
    get discSpinning() {
      return discSpeed > 1e-3;
    },
    /** 入场。`stillHero` 为 true 时选中的盒子不播放飞入动画，其余盒子照常飞入 */
    enter(stillHero = false) {
      if (phase !== 'off') return;
      openTarget = want = false;
      Object.assign(spread, { x: 0, v: 0 });
      const { view } = formation;
      const { rest } = scroll;
      entry = reduced
        ? null
        : {
            start: time,
            first: rest - view.past,
            last: rest + view.ahead,
            hero: rest,
            still: stillHero,
          };
      phase = 'on';
      scroll.jump(rest);
    },
    /** 开始退场，返回退场时长（毫秒） */
    leave(): number {
      if (phase !== 'on') return 0;
      outFly = openness > 0.01 ? OUTRO.openFly : OUTRO.fly;
      const first = scroll.rest - formation.view.past;
      const last = scroll.rest + formation.view.ahead;
      outro = { first, last, end: reduced ? 0 : outFly + (last - first) * OUTRO.lag };
      phase = 'out';
      phaseClock = 0;
      openTarget = false;
      drag.on = false;
      scroll.release(0, time);
      return outro.end;
    },
    setOpen(next: boolean) {
      if (phase !== 'on' || next === openTarget) return;
      openTarget = next;
      switched = false;
      if (next) flipWanted = false;
    },
    /**
     * 设置侧栏的开合、占用宽度（CSS 像素，含边距）与左右位置。在场时开合侧栏，盒子逐只错开移动。
     * 仅宽度改变或尚未入场时不错开，各盒子直接以新位置为目标。让位方向由队形决定（`Formation.mirrored`）。
     * 切换镜像时侧栏立即开始换边，盒子在退场后随新队形换边
     */
    setSide(open: boolean, width: number, left = false) {
      const target = open ? width / 2 : 0;
      reserve = width;
      sideAt = left ? -1 : 1;
      if (open !== sideOpen && phase === 'on') {
        shiftFrom = shiftTo;
        shiftAt = time;
      } else shiftFrom = target;
      sideOpen = open;
      shiftTo = target;
    },
    toggleFlip(motion: BoxMotion | undefined) {
      setFlip(motion, !flipWanted, formation.mirrored ? -1 : 1);
    },
    /**
     * 开始拖动。`pan` 为 true 时拖动整串换盒子，否则转动选中的盒子，此时只应在按住它时调用。
     * `t` 与 `move`、`release` 的同名参数是事件时间戳（毫秒）。整串不在场时不能拖动，返回 false
     */
    press(x: number, y: number, t: number, pan = false): boolean {
      if (phase !== 'on') return false;
      Object.assign(drag, { on: true, pan, x0: x, y0: y, x, y, t, vx: 0, vy: 0, moved: false });
      if (!pan) look.index = scroll.rest;
      return true;
    },
    /** 更新拖动，返回本次按下是否已构成拖动（不再视为点击） */
    move(x: number, y: number, t: number, motion: BoxMotion | undefined): boolean {
      if (!drag.on) return drag.moved;
      const span = Math.max(1, t - drag.t) / 1000;
      drag.vx = lerp(drag.vx, (x - drag.x) / span, 0.4);
      drag.vy = lerp(drag.vy, (y - drag.y) / span, 0.4);
      const stepped = x - drag.x;
      Object.assign(drag, { x, y, t });
      const dx = x - drag.x0;
      const dy = y - drag.y0;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return false;
      // 构成拖动的这一下补上按下以来的全部横移
      const travel = drag.moved ? stepped : dx;
      drag.moved = true;
      if (drag.pan) {
        if (scroll.drag(boxesOf(travel), time)) landed(0);
        return true;
      }
      const yaw = (dx / FREE.px) * FREE.yaw;
      look.yaw.x = rubber(yaw, FREE.yaw);
      look.pitch.x = rubber((dy / FREE.px) * FREE.pitch, FREE.pitch);
      look.yaw.v = look.pitch.v = 0;
      // 横向拖动超过阈值时转为翻面，并继承拖动的角速度
      if (flippable() && Math.abs(yaw) > FLIP.at) {
        drag.on = false;
        setFlip(motion, !flipWanted, Math.sign(yaw), (drag.vx / FREE.px) * FREE.yaw);
      }
      return true;
    },
    /**
     * 结束拖动，返回本次按下是否构成过拖动。拖动整串时按松手速度滑到落点；
     * 转动盒子时速度足够则翻面，否则以当前速度回正
     */
    release(motion: BoxMotion | undefined, t: number): boolean {
      if (!drag.on) return drag.moved;
      drag.on = false;
      if (!drag.moved) return false;
      if (drag.pan) {
        const velocity = t - drag.t > PAN.rest ? 0 : boxesOf(drag.vx);
        if (scroll.release(velocity, time)) landed(velocity);
        if (reduced) scroll.jump(scroll.rest);
        return true;
      }
      if (flippable() && Math.abs(drag.vx) > FLIP.fling) {
        setFlip(motion, !flipWanted, Math.sign(drag.vx), (drag.vx / FREE.px) * FREE.yaw);
      } else {
        look.yaw.v = Math.max(-200, Math.min(200, (drag.vx / FREE.px) * FREE.yaw));
        look.pitch.v = Math.max(-200, Math.min(200, (drag.vy / FREE.px) * FREE.pitch));
      }
      return true;
    },
    /** 一帧的开始，推进时钟与整串盒子的状态。`motions` 是当前已创建的盒子 */
    begin(dt: number, motions: ReadonlyMap<number, BoxMotion>) {
      stirring = false;
      time += dt * 1000;
      phaseClock += dt * 1000;
      clock += dt;
      if (phase === 'out' && phaseClock >= outro.end) {
        phase = 'off';
        entry = null;
        flipWanted = false;
      }
      if (entry && time - entry.start > (entry.last - entry.first) * FLIGHT.lag + 4 * FLIGHT.fly)
        entry = null;
      [position, speed] = scroll.at(time);
      const { rest } = scroll;
      // 接近落点、速度降低且停止操作一段时间后才点亮选中的盒子，避免连续滚动一两格时中间的盒子闪烁
      const settled =
        phase === 'on' &&
        Math.abs(position - rest) < 0.3 &&
        Math.abs(speed) < 1.4 &&
        time - lastGo > HOLD &&
        flightOf(rest)[1] < 0.3;
      focus += ((settled ? 1 : 0) - focus) * (1 - Math.exp(-dt / (settled ? 0.14 : 0.06)));
      const swayTo = swayOn && grooveOn && !reduced && phase === 'on' && !turning() ? 1 : 0;
      swayGain += (swayTo - swayGain) * (1 - Math.exp(-dt / 0.35));
      const liveTo = grooveOn && !reduced && phase === 'on' && !turning() ? 1 : 0;
      liveGain += (liveTo - liveGain) * (1 - Math.exp(-dt / 0.35));
      groove.step(dt, swayOn, clock, formation.flat === true, formation.arrangement);
      const spinTo = swayOn && spinOn && !reduced ? (DISC.rpm * 2 * Math.PI) / 60 : 0;
      discSpeed += (spinTo - discSpeed) * (1 - Math.exp(-dt / DISC.ease));
      discTurn += discSpeed * dt;
      if (Math.abs((settled ? 1 : 0) - focus) > 1e-3 || Math.abs(swayTo - swayGain) > 1e-3)
        stirring = true;
      if (!turning()) {
        if (follow(look.yaw, 0, FREE.back, 0, dt)) stirring = true;
        if (follow(look.pitch, 0, FREE.back, 0, dt)) stirring = true;
      }
      for (const [index, motion] of motions) {
        const to = flipWanted && index === rest && phase !== 'off' ? 1 : 0;
        if (to || Math.abs(motion.flip.x) > 1e-4 || Math.abs(motion.flip.v) > 1e-4) {
          if (follow(motion.flip, to, FLIP.duration, 0, dt)) stirring = true;
        }
      }
      // 到达 `readyAt`、入场接近完成且整串盒子接近落点时即展开，不等待停稳
      const nextWant =
        phase === 'on' &&
        openTarget &&
        time >= readyAt &&
        Math.abs(position - rest) < OPEN.reach &&
        flightOf(rest)[1] < 0.3;
      if (nextWant && !want) openedAt = time;
      want = nextWant;
      const spreadTo =
        phase === 'on' && openTarget && (!want || time - openedAt >= OPEN.spreadDelay) ? 1 : 0;
      if (follow(spread, spreadTo, OPEN.spread, 0, dt)) stirring = true;
      if (panelAt !== sideAt && side.x < 1e-3) {
        panelAt = sideAt;
        Object.assign(side, { x: 0, v: 0 });
      }
      const sideTo = sideOpen && panelAt === sideAt ? 1 : 0;
      if (!reduced && follow(side, sideTo, SIDE.slide, 0, dt)) stirring = true;
      else {
        // 弹簧停下时仍有微小余量。侧栏收到零才会卸载歌词和队列
        side.x = sideTo;
        side.v = 0;
      }
      if (panelAt !== sideAt) stirring = true;
      openness = 0;
    },
    /** 摆放第 `index` 只盒子，返回这一帧的绘制参数。正在离开的盒子沿用离开前的序号，不参与开合、点亮与拖动 */
    place(
      index: number,
      motion: BoxMotion,
      group: Group,
      hinge: Group,
      stage: StageSize,
      dt: number,
    ): BoxFrame {
      const { move } = motion;
      if (reduced) settleMove(move);
      else if (stepMove(move, time, SCROLL.omega, dt)) stirring = true;
      const present = move.state !== 'gone';
      const resting = present && index === scroll.rest;
      const d = index - position + move.slip.x;
      const a = Math.abs(d);
      const [progress, away] = flightOf(index);
      // 只有落点的盒子展开，其余盒子收起，滚出画面的盒子同样收起
      const mine = want && resting;
      if (mine || motion.pose.x > 1e-4 || Math.abs(motion.pose.v) > 1e-4) {
        const to = mine ? 1 : 0;
        if (follow(motion.pose, to, to ? OPEN.pose : OPEN.poseBack, to ? OPEN.poseBounce : 0, dt))
          stirring = true;
      }
      openness = Math.max(openness, motion.pose.x);
      const opened = Math.max(0, motion.pose.x);
      // 已翻到背面的盒子不开盖。展开后再翻面的保持打开，显示展开状态的背面
      const facing = motion.flip.x < 0.5 || motion.lid.x > 0.5;
      const lidTo = mine && facing && opened >= (switched ? 0 : OPEN.lidAt) ? 1 : 0;
      if (lidTo || motion.lid.x > 1e-4 || Math.abs(motion.lid.v) > 1e-4) {
        const springing = follow(
          motion.lid,
          lidTo,
          lidTo ? OPEN.lidOpen : OPEN.lidClose,
          lidTo ? OPEN.lidBounce : 0,
          dt,
        );
        if (springing) stirring = true;
      }
      const lifted = Math.min(1.1, Math.max(0, motion.lid.x));
      const { view } = formation;
      if (phase === 'off' || d <= -view.past - 1 || d >= view.ahead + 1) {
        // 画面外的盒子直接采用横移目标，滚动进入画面时不再补播横移与进场
        if (motion.shift) Object.assign(motion.shift, { x: shiftTo, v: 0 });
        if (move.state === 'coming') settleMove(move);
        return HIDDEN;
      }
      let level = d + away;
      let shown = 1;
      if (phase === 'out') {
        const x = clamp01((phaseClock - (outro.last - index) * OUTRO.lag) / outFly);
        level += OUTRO.far * x ** 3;
        shown = 1 - smooth(0.45, 1, x);
      }
      // 没有节拍或没有鼓点时各盒子自由摆动，其余时候由随拍倾侧接管
      const gain = swayGain * smooth(FLIGHT.swayFrom, 1, progress);
      const free = Math.sin(clock * 1.5 + index * 0.9) * gain * (1 - groove.leading);
      // 放大程度只取决于与第 0 级的距离：盒子滚动到选中位置时放大，离开时缩小
      const stand = 1 - smooth(0, 1, a);
      const boostTo =
        entry && index === entry.hero && resting
          ? smooth(FLIGHT.turnFrom, FLIGHT.turnTo, progress)
          : 0;
      motion.boost += (boostTo - motion.boost) * (1 - Math.exp(-dt / 0.08));
      if (Math.abs(boostTo - motion.boost) > 1e-3) stirring = true;
      const face = Math.max(
        1 - smooth(0, formation.faceSpan, Math.max(Math.abs(level), a)),
        motion.boost,
      );
      const { depth } = formation;
      // 排在选中项前面的盒子（阶梯左下方）覆盖后面的盒子。虚化层位于清晰层之下，将它们放入虚化层会被后面的盒子覆盖，
      // 因此不按景深虚化。离开画面范围时也不淡出，否则淡出途中会透出后面的盒子
      const inFront = formation.rank(level) < 0;
      const focus = inFront ? 1 : 1 - smooth(depth.from, depth.to, Math.abs(level));
      const near = focus * (1 - spread.x);
      const sharp = clamp01(Math.max(opened, lifted, stand, near));
      formation.place(
        group,
        level,
        {
          yaw: formation.heroYaw + free * 3.5 * stand,
          wobble: free * 1.5 * RAD * Math.min(a, 1),
          room: OPEN.room * spread.x,
          face,
          back: 1 - OPEN.recede * spread.x * (1 - sharp),
        },
        stage,
      );
      const rangeFade = inFront
        ? 1
        : clamp01(Math.min(level + view.past + 1, view.ahead + 1 - level));
      const whole = shown * rangeFade * (formation.fade?.(level) ?? 1) * opacityOf(move);
      if (whole <= 0) {
        if (motion.shift) Object.assign(motion.shift, { x: shiftTo, v: 0 });
        return HIDDEN;
      }
      const openScale = openScaleOf(stage);
      group.scale.setScalar(
        MM * lerp(formation.scale * lerp(1, formation.hero, stand), openScale, opened),
      );
      if (opened > 0) {
        // 展开的位置随整串盒子的剩余距离移动，因此列表两端的回弹同样作用于展开的盒子。
        // 两页的中线位于盒体中心左侧半页处，前移途中沿弧线朝镜头抬起
        const slack = Math.max(-OPEN.reach, Math.min(OPEN.reach, d));
        const { axis, step, roll } = formation.slack(stage);
        const [spotX, spotY] = formation.openSpot;
        openAt.set(
          spotX * stage.width + (pageWidth() / 2) * MM * openScale + axis[0] * slack * step,
          spotY * stage.height + axis[1] * slack * step,
          OPEN.z,
        );
        openTurn.setFromEuler(euler.set(0, 0, roll * slack));
        group.position.lerp(openAt, opened);
        group.quaternion.slerp(openTurn, opened);
        const o = clamp01(opened);
        group.position.z += OPEN.lift * 4 * o * (1 - o);
      }
      moveBox(group, move, formation.slack(stage).axis);
      // 随拍倾侧与鼓点顶起，不作用于展开的盒子
      motion.lean = groove.follow(motion.lean, d, stand, formation.mirrored === true, dt);
      const live = liveGain * smooth(FLIGHT.swayFrom, 1, progress) * (1 - clamp01(opened));
      const rise = groove.rise(d) * live;
      bendBox(group, motion.lean * live * groove.linked, rise, formation.flat === true, stand);
      sweepBox(group, groove.sweep(d), live * groove.linked);
      // 翻面与拖动查看：以盒心为轴心（展开时以两页正中为轴心），先绕竖轴、再绕横轴转动。
      // 翻面途中朝镜头前移，侧对镜头时前移最多
      const looking =
        present &&
        index === look.index &&
        (turning() || Math.abs(look.yaw.x) + Math.abs(look.pitch.x) > 0.01);
      if (Math.abs(motion.flip.x) > 1e-4 || looking) {
        group.position.z += FLIP.lift * Math.sin(Math.PI * clamp01(motion.flip.x));
        const yaw = motion.flipSign * Math.PI * motion.flip.x + (looking ? look.yaw.x * RAD : 0);
        pivot
          .set((-pageWidth() / 2) * clamp01(opened), 0, 0)
          .multiplyScalar(group.scale.x)
          .applyQuaternion(group.quaternion)
          .add(group.position);
        spin.setFromEuler(euler.set(looking ? look.pitch.x * RAD : 0, yaw, 0));
        group.position.sub(pivot).applyQuaternion(spin).add(pivot);
        group.quaternion.premultiply(spin);
      }
      // 为侧栏让位：按屏幕像素横移，并换算到盒子所在的深度。被侧栏遮住的盒子绘制到下层并淡化，展开的盒子除外
      const shiftTarget = shiftTargetOf(level);
      motion.shift ??= { x: shiftTarget, v: 0 };
      if (reduced) Object.assign(motion.shift, { x: shiftTarget, v: 0 });
      else if (follow(motion.shift, shiftTarget, SIDE.fly, SIDE.bounce, dt)) stirring = true;
      if (shiftTarget !== shiftTo) stirring = true;
      const depthScale = DISTANCE / (DISTANCE - group.position.z);
      const toward = formation.mirrored ? -1 : 1;
      const unshifted = group.position.x;
      group.position.x -= (toward * motion.shift.x) / depthScale;
      if (formation.panView) {
        const ahead = DISTANCE - group.position.z;
        const turn = Math.atan(unshifted / ahead) - Math.atan(group.position.x / ahead);
        group.quaternion.premultiply(spin.setFromAxisAngle(UP, turn));
      }
      const half = (pageWidth() / 2) * group.scale.x * depthScale;
      const edge = stage.width / 2 - reserve;
      // 现在与让位之后都在侧栏后面的才淡化：正在移出或移入的盒子只看一处，会先消失再出现
      const landing = unshifted * depthScale - toward * shiftTo;
      const deepest = Math.min(toward * group.position.x * depthScale, toward * landing);
      const covered =
        smooth(edge - half, edge + half, deepest) *
        (panelAt === toward ? clamp01(side.x) : 0) *
        (1 - clamp01(opened));
      hinge.rotation.y = -OPEN_ANGLE * lifted;
      const litTo = resting && focus > 0.5 ? 1 : 0;
      motion.lit += (litTo - motion.lit) * (1 - Math.exp((-dt * 1000) / 120));
      if (Math.abs(litTo - motion.lit) > 1e-3) stirring = true;
      // 远处的盒子先绘制。展开或正在翻面的盒子最后绘制，覆盖其他盒子
      const front = clamp01(Math.max(opened, Math.sin(Math.PI * clamp01(motion.flip.x))));
      const order = Math.round(-lerp(formation.rank(level), -view.past - 2, front) * 1000) * 4;
      return {
        shown: true,
        whole: whole * lerp(1, SIDE.fade, covered),
        sharp: sharp * (1 - covered),
        lifted,
        order,
        rise,
      };
    },
    /** 一帧的结束，返回下层的虚化与压暗、是否需要继续绘制，以及侧栏滑出的进度（0 为收起，1 为在右侧展开，-1 为在左侧展开） */
    end() {
      const blur = phase === 'off' ? 0 : lerp(DEPTH.blur, OPEN.blur, spread.x);
      const dim = phase === 'off' ? 1 : lerp(DEPTH.dim, OPEN.dim, spread.x);
      const swaying = swayGain > 1e-3 && phase !== 'off';
      // 随拍倾侧需要逐帧绘制，不降低到空闲帧率
      const moving =
        stirring ||
        scroll.gliding ||
        entry !== null ||
        phase === 'out' ||
        drag.on ||
        (groove.active && liveGain > 1e-3);
      return { blur, dim, moving, swaying, side: side.x * panelAt };
    },
  };
}

export type Choreography = ReturnType<typeof createChoreography>;
