/** 弹簧的逐帧状态：位置与速度 */
export interface SpringState {
  x: number;
  v: number;
}

/**
 * 阻尼弹簧从 `x0` 以初速度 `v0` 向 0 收敛，返回 `t` 秒后的位置与速度
 *
 * `omega` 是固有角频率。`zeta` 是阻尼比，1 为不回弹，值越小回弹越大
 */
export function springAt(
  x0: number,
  v0: number,
  omega: number,
  zeta: number,
  t: number,
): readonly [number, number] {
  if (zeta >= 1) {
    const b = v0 + omega * x0;
    const decay = Math.exp(-omega * t);
    return [(x0 + b * t) * decay, (b - omega * (x0 + b * t)) * decay];
  }
  const wd = omega * Math.sqrt(1 - zeta * zeta);
  const decay = Math.exp(-zeta * omega * t);
  const b = (v0 + zeta * omega * x0) / wd;
  const c = Math.cos(wd * t);
  const s = Math.sin(wd * t);
  return [
    decay * (x0 * c + b * s),
    decay * ((b * wd - zeta * omega * x0) * c - (x0 * wd + zeta * omega * b) * s),
  ];
}

/**
 * 使 `state` 向 `target` 推进 `dt` 秒，返回之后是否仍在运动。改变目标时从当前位置与速度继续
 *
 * `duration` 是感知时长（毫秒），`bounce` 是回弹程度（0 为不回弹）。以 4 ms 为步长做半隐式欧拉积分
 */
export function follow(
  state: SpringState,
  target: number,
  duration: number,
  bounce: number,
  dt: number,
): boolean {
  const omega = (2 * Math.PI * 1000) / duration;
  const zeta = 1 - bounce;
  for (let left = dt; left > 1e-6; left -= 0.004) {
    const h = Math.min(0.004, left);
    state.v += (-2 * zeta * omega * state.v - omega * omega * (state.x - target)) * h;
    state.x += state.v * h;
  }
  return Math.abs(state.x - target) > 1e-4 || Math.abs(state.v) > 1e-4;
}

export const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

export const lerp = (from: number, to: number, t: number): number => from + (to - from) * t;

/** smoothstep：`value` 从 `from` 到 `to` 时，结果从 0 平滑过渡到 1 */
export function smooth(from: number, to: number, value: number): number {
  const t = clamp01((value - from) / (to - from));
  return t * t * (3 - 2 * t);
}
