import { FIT, type View } from './booklet.ts';
import { follow, type SpringState } from './springs.ts';

/** 取出与放回的时长（毫秒）与回弹。弹簧的 0 为在盒盖中，1 为已到达版面。放回时不回弹，避免穿入盒子 */
const OUT = { duration: 420, back: 300, bounce: 0.12 };
/** 翻动一张纸的感知时长（毫秒）。不回弹，否则已翻过的页会向回翻动 */
const TURN = 340;
/** 取出落地后，封底从封面背后翻到左侧的感知时长（毫秒） */
const UNFOLD = 380;
/** 取出进度达到此值时开始展开封底，与落地动作的末段衔接 */
const UNFOLD_FROM = 0.97;
/** 双击、使用缩放键或恢复为适应窗口时，缩放与平移的感知时长（毫秒） */
const GLIDE = 240;
/** 减弱动态效果时，飞行与翻页改为此时长（毫秒）的线性过渡 */
const REDUCED_MS = 120;
/** 与终点的差小于此值时视为完成。翻页完成后可以继续翻下一张，飞回完成后视为已放回 */
const SETTLE = 0.01;
/** 与终点的距离及速度同时低于此值时视为已到达版面，此时以版面取代飞行中的小册子 */
const LANDED = { x: 0.003, v: 0.05 };

/** 匀速趋近目标，`rate` 是每秒的变化量。返回是否仍在运动 */
function approach(state: SpringState, target: number, rate: number, dt: number): boolean {
  const left = target - state.x;
  const step = rate * dt;
  state.v = 0;
  state.x = Math.abs(left) <= step ? target : state.x + Math.sign(left) * step;
  return state.x !== target;
}

/** 正在翻动的一张纸，位于版面 `lo` 与 `hi` 之间。`progress` 为 0 时停在 `lo`，为 1 时停在 `hi` */
export interface Turn {
  readonly lo: number;
  readonly hi: number;
  readonly progress: number;
}

/**
 * 歌词本的动作编排，包括取出与放回、翻页、缩放与平移。只计算数值，不涉及渲染
 *
 * 取出时小册子先以合上的状态飞到落点，接近落定时封底从封面背后翻到左侧（`unfold`），展开后才视为落定。
 * 外封没有左页（`back` 为 false）时不展开。
 * 放回时合页、收起封底与飞回同时开始，时长相同，由一张纸从当前版面直接翻回第一个版面
 *
 * 无论跨越多少个版面，每次只翻动一张纸，正面为当前版面的页，背面为目标版面的页。
 * 翻动途中改变目标时，纸张落向离目标较近的一侧。尚未到达目标时，从落下的版面再翻一张，方向相同则继承当时的速度。
 * 所有动作由弹簧驱动，改变目标时从当前位置与速度继续
 */
export function createBookletMotion(count: number, back = false) {
  const out: SpringState = { x: 0, v: 0 };
  let outTarget = 0;
  const unfold: SpringState = { x: back ? 0 : 1, v: 0 };
  let unfoldTarget = unfold.x;
  let lo = 0;
  let hi = 0;
  const turn: SpringState = { x: 0, v: 0 };
  let turnTarget = 0;
  let target = 0;
  const zoom: SpringState = { x: 1, v: 0 };
  const panX: SpringState = { x: 0, v: 0 };
  const panY: SpringState = { x: 0, v: 0 };
  let view: View = FIT;
  let closing = false;
  let reduced = false;

  const arrived = () =>
    outTarget === 1 && Math.abs(out.x - 1) < LANDED.x && Math.abs(out.v) < LANDED.v;
  /** 封底是否已展开。接近展平时即视为展开，避免弹簧的末段延迟翻页 */
  const unfolded = () => unfoldTarget === 1 && unfold.x > 0.98;
  /** 纸张落定的版面序号，仍在翻动时为 null */
  const settled = () =>
    Math.abs(turn.x - turnTarget) < SETTLE ? (turnTarget === 1 ? hi : lo) : null;

  /** 向 `target` 翻页。纸张仍在翻动时落向离目标较近的一侧，落定后尚未到达目标的，从当前版面翻动新的一张 */
  function steer() {
    if (lo !== hi) {
      if (target <= lo) turnTarget = 0;
      else if (target >= hi) turnTarget = 1;
    }
    const at = settled();
    if (at === null || at === target) return;
    const forward = target > at;
    lo = Math.min(at, target);
    hi = Math.max(at, target);
    turn.x = forward ? 0 : 1;
    turnTarget = forward ? 1 : 0;
    if (Math.sign(turn.v) !== (forward ? 1 : -1)) turn.v = 0;
  }

  /** 更新各动作的目标。放回时与盒盖的差小于 `SETTLE` 即视为完成，不等待弹簧的末段 */
  function aim() {
    steer();
    if (!closing && outTarget === 1 && out.x >= UNFOLD_FROM) unfoldTarget = 1;
    if (!closing || Math.abs(out.x) >= SETTLE) return;
    Object.assign(out, { x: 0, v: 0 });
    Object.assign(turn, { x: 0, v: 0 });
    lo = hi = 0;
  }

  function setView(next: View, glide: boolean) {
    view = next;
    if (glide && !reduced) return;
    Object.assign(zoom, { x: next.zoom, v: 0 });
    Object.assign(panX, { x: next.x, v: 0 });
    Object.assign(panY, { x: next.y, v: 0 });
  }

  return {
    /** 取出的进度：0 为在盒盖中，1 为已到达版面，回弹时略大于 1 */
    get out() {
      return out.x;
    },
    get turn(): Turn {
      return { lo, hi, progress: turn.x };
    },
    /** 目标版面的序号，由分页器显示 */
    get target() {
      return target;
    },
    /** 小册子是否已到达版面，此时以版面取代飞行中的小册子 */
    get resting() {
      return arrived();
    },
    /** 是否已到达版面且封底已展开，此时可以翻页与缩放 */
    get landed() {
      return !closing && arrived() && unfolded();
    },
    /** 封底展开的程度：0 为叠在封面背后，1 为在左侧展平。放回时随飞行进度收起 */
    get unfold() {
      return closing ? Math.min(Math.max(out.x, 0), unfold.x) : unfold.x;
    },
    get closing() {
      return closing;
    },
    /** 当前的缩放与平移 */
    get view(): View {
      return { zoom: zoom.x, x: panX.x, y: panY.x };
    },
    /** 缩放与平移的目标值 */
    get goal(): View {
      return view;
    },
    setReduced(next: boolean) {
      reduced = next;
    },
    /** 开始取出 */
    launch() {
      if (!closing) outTarget = 1;
    },
    /** 放回歌词本，同时合到第一个版面并恢复为适应窗口。取出途中也可以调用 */
    close() {
      closing = true;
      target = 0;
      // 从当前版面直接翻回第一个版面。正在翻动时，将起点改为第一个版面，使这张纸落回
      if (lo === hi && lo > 0) Object.assign(turn, { x: 1, v: 0 });
      hi = Math.max(lo, hi);
      lo = 0;
      turnTarget = 0;
      outTarget = 0;
      setView(FIT, true);
    },
    /** 翻到指定序号的版面 */
    go(next: number) {
      if (closing) return;
      target = Math.min(Math.max(Math.round(next), 0), count - 1);
      steer();
    },
    /** 设置缩放与平移。`glide` 为 true 时由弹簧过渡，否则立即生效，用于滚轮、拖动与捏合 */
    setView,
    /** 推进 `dt` 秒，返回是否仍在运动 */
    step(dt: number): boolean {
      aim();
      const rate = 1000 / REDUCED_MS;
      let moving = reduced
        ? approach(turn, turnTarget, rate, dt)
        : follow(turn, turnTarget, closing ? OUT.back : TURN, 0, dt);
      if (reduced) moving = approach(out, outTarget, rate, dt) || moving;
      else {
        const back = outTarget === 0;
        moving =
          follow(out, outTarget, back ? OUT.back : OUT.duration, back ? 0 : OUT.bounce, dt) ||
          moving;
        moving = follow(unfold, unfoldTarget, UNFOLD, 0, dt) || moving;
        moving = follow(zoom, view.zoom, GLIDE, 0, dt) || moving;
        moving = follow(panX, view.x, GLIDE, 0, dt) || moving;
        moving = follow(panY, view.y, GLIDE, 0, dt) || moving;
      }
      // 推进后可能需要展开封底、完成放回或翻动下一张。减弱动态效果时封底直接展开
      aim();
      if (reduced) unfold.x = unfoldTarget;
      const far = (state: SpringState, goal: number) => Math.abs(state.x - goal) > 1e-4;
      moving ||= far(turn, turnTarget) || far(out, outTarget) || far(unfold, unfoldTarget);
      // 停止后将各值设为目标值，避免残余误差影响后续判断
      if (!moving) {
        lo = hi = turnTarget === 1 ? hi : lo;
        turn.x = turnTarget = 0;
        out.x = outTarget;
        unfold.x = unfoldTarget;
      }
      return moving;
    },
  };
}

export type BookletMotion = ReturnType<typeof createBookletMotion>;
