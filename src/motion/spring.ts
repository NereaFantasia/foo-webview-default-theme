/** `damping` 是阻尼比，1 时不回弹；`response` 是无阻尼时的周期，秒 */
export interface SpringShape {
  readonly damping: number;
  readonly response: number;
}

export interface SpringPath {
  /** 走到离终点不足全程千分之二所用的时间 */
  readonly seconds: number;
  at(seconds: number): { readonly value: number; readonly velocity: number };
}

/** 从 `from` 以每秒 `velocity` 的速度走向 `to`。给上一段停下时的位置与速度，中途改道就不会顿一下 */
export function springPath(
  { damping, response }: SpringShape,
  from: number,
  velocity: number,
  to: number,
): SpringPath {
  const omega = (2 * Math.PI) / response;
  const decay = damping * omega;
  const wave = omega * Math.sqrt(1 - damping ** 2);
  const away = from - to;
  const push = velocity + decay * away;
  return {
    seconds: wave === 0 ? 8.4 / omega : Math.log(500) / decay,
    at: (seconds) => {
      const fade = Math.exp(-decay * seconds);
      if (wave === 0)
        return {
          value: to + (away + push * seconds) * fade,
          velocity: (velocity - decay * push * seconds) * fade,
        };
      const cos = Math.cos(wave * seconds);
      const sin = Math.sin(wave * seconds);
      return {
        value: to + (away * cos + (push / wave) * sin) * fade,
        velocity: (velocity * cos - (away * wave + (decay * push) / wave) * sin) * fade,
      };
    },
  };
}

/** 弹簧的时长取到离终点千分之二，挪动几十像素以上时那里还差得看得出，按这个倍数多走一段再停 */
export const FULL_REST = 1.35;

/** 从静止出发的弹簧，取样成 `linear()`。`stretch` 是时长的倍数，见 `FULL_REST` */
export function spring(
  damping: number,
  response: number,
  stretch = 1,
): { ms: number; easing: string } {
  const path = springPath({ damping, response }, 0, 0, 1);
  const seconds = path.seconds * stretch;
  const steps = Math.round(40 * stretch);
  const points = Array.from({ length: steps + 1 }, (_, index) =>
    index === steps ? 1 : path.at((seconds * index) / steps).value,
  );
  return {
    ms: Math.round(seconds * 1000),
    easing: `linear(${points.map((point) => point.toFixed(4)).join(',')})`,
  };
}
