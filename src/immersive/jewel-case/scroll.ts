import { springAt } from './springs.ts';

/**
 * 滚动参数。采用临界阻尼，不过冲
 *
 * - `omega`：固有角频率
 * - `carry`：改变目标时保留的速度比例
 * - `bump`：已到两端仍继续滚动时，向外的初速度（只每秒）
 * - `far`：一次滚动的最大行程（只）。超出时先移到距落点 `far` 只处，再以不过冲的最大速度滑完。
 *   途经的盒子都要创建并读取封面，一次创建几千只会使主线程停顿一秒以上
 * - `fling`：拖动松手时按当时的速度向前推算落点的时长（秒）
 */
export const SCROLL = { omega: 8, carry: 1, bump: 2, far: 64, fling: 0.15 };

/** 拖过两端后实际移出的只数：越拖阻力越大，最多半只 */
const give = (over: number) => over / (1 + 2 * over);

interface Glide {
  readonly from: number;
  readonly to: number;
  readonly v0: number;
  readonly start: number;
}

/**
 * 整串盒子的滚动状态。落点是整数序号；当前位置以只为单位、可含小数，拖动中由指针给定，其余时候由弹簧趋向落点。
 * 时间参数的单位为毫秒
 */
export function createScroll() {
  let count = 0;
  let rest = 0;
  let glide: Glide | null = null;
  // 拖动中的位置，未计两端的阻力
  let held: number | null = null;

  const clamp = (index: number) => Math.max(0, Math.min(count - 1, index));
  const resisted = (raw: number) => {
    const last = Math.max(0, count - 1);
    if (raw < 0) return -give(-raw);
    return raw > last ? last + give(raw - last) : raw;
  };

  /** `time` 时刻的位置与速度。到达落点后结束滑行 */
  function at(time: number): readonly [number, number] {
    if (held !== null) return [resisted(held), 0];
    if (!glide) return [rest, 0];
    const [offset, velocity] = springAt(
      glide.from - glide.to,
      glide.v0,
      SCROLL.omega,
      1,
      (time - glide.start) / 1000,
    );
    if (Math.abs(offset) < 0.002 && Math.abs(velocity) < 0.05) {
      glide = null;
      return [rest, 0];
    }
    return [glide.to + offset, velocity];
  }

  /** 从 `from` 弹向 `to`。朝向落点的初速度不超过会过冲的值 */
  function launch(from: number, to: number, velocity: number, time: number) {
    const toward = Math.sign(to - from);
    const limit = SCROLL.omega * Math.abs(to - from);
    glide = { from, to, v0: velocity * toward > limit ? toward * limit : velocity, start: time };
    rest = to;
  }

  return {
    get rest() {
      return rest;
    },
    get gliding() {
      return glide !== null;
    },
    at,
    setCount(next: number) {
      count = next;
      rest = clamp(rest);
    },
    /** 条目表前端增减条目时整体平移 */
    shift(delta: number, nextCount: number) {
      if (glide) glide = { ...glide, from: glide.from + delta, to: glide.to + delta };
      if (held !== null) held += delta;
      rest += delta;
      count = nextCount;
    },
    /** 不经过渡直接停到第 `index` 只 */
    jump(index: number) {
      rest = clamp(index);
      glide = null;
      held = null;
    },
    /** 弹向第 `index` 只，超出两端时原地回弹。落点改变时返回改变前的速度，否则返回 null */
    goTo(index: number, time: number): number | null {
      if (!count) return null;
      const to = clamp(index);
      if (to === rest) {
        if (index !== to && !glide)
          glide = { from: rest, to: rest, v0: Math.sign(index - to) * SCROLL.bump, start: time };
        return null;
      }
      const [position, velocity] = at(time);
      const toward = Math.sign(to - position);
      if (Math.abs(to - position) > SCROLL.far)
        launch(to - toward * SCROLL.far, to, toward * Infinity, time);
      else launch(position, to, velocity * SCROLL.carry, time);
      return velocity;
    },
    /** 随指针移动 `delta` 只，从当前位置接续。返回落点是否改变 */
    drag(delta: number, time: number): boolean {
      held = (held ?? at(time)[0]) + delta;
      glide = null;
      const before = rest;
      rest = clamp(Math.round(held));
      return rest !== before;
    },
    /** 结束拖动，按 `velocity`（只每秒）推算落点并滑过去。返回落点是否改变；没有在拖时什么也不做 */
    release(velocity: number, time: number): boolean {
      if (held === null) return false;
      const position = resisted(held);
      held = null;
      const before = rest;
      launch(position, clamp(Math.round(position + velocity * SCROLL.fling)), velocity, time);
      return rest !== before;
    },
  };
}
