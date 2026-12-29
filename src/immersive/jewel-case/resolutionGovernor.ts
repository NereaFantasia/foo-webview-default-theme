/** 自动降低分辨率的各档比例，档位即下标 */
export const LEVELS = [1, 0.85, 0.7, 0.6, 0.5, 0.4];

/** 帧间隔超过此帧率对应的时长，且超过刷新间隔的 1.5 倍，记为慢帧 */
const MIN_FPS = 50;
/** 一次判断的样本至少覆盖的绘制时间（毫秒）与帧数 */
const SAMPLE_MS = 1000;
const SAMPLE_FRAMES = 30;
/** 换档后不计入样本的帧数：重建绘图缓冲和换档前已提交的画面会造成个别长帧 */
const SETTLE = 5;
/** 慢帧比例超过前者时试降一档，不超过后者时才可升档 */
const SLOW_RATIO = 0.2;
const SMOOTH_RATIO = 0.05;
/** 试降后帧间隔中位数缩到原来的这一比例以内，或慢帧比例减半，才认定分辨率是瓶颈 */
const GAIN = 0.9;
/** 试降最多连降的档数。垂直同步按刷新间隔的整数倍呈现画面，只降一档时帧间隔可能不变 */
const PROBE_STEPS = 2;
/** 试降无效后暂停试降的时间（毫秒） */
const HOLD_MS = 30_000;
/** 升一档前需要的流畅绘制时间（毫秒）。升档后很快又降回时加倍，直到上限 */
const RAISE_MS = 5000;
const RAISE_MAX_MS = 120_000;

/** 进行中的试降：起点档位与降档前样本的读数 */
interface Probe {
  readonly origin: number;
  readonly median: number;
  readonly ratio: number;
  /** 起点是刚升上来的档位 */
  readonly relapse: boolean;
}

/**
 * 按帧间隔决定 Coverflow 舞台的分辨率档位
 *
 * 慢帧过多时试降。降档后帧间隔没有明显改善，说明瓶颈不在像素数量（例如处理器被其他程序占用），
 * 恢复原档并暂停试降。持续流畅绘制一段时间后升一档
 */
export function createResolutionGovernor() {
  let level = 0;
  // 刷新间隔取见过的最短帧间隔，上限为 60 Hz 的一帧，使一直画得慢的显卡仍能判出慢帧
  let refresh = 1000 / 60;
  const gaps: number[] = [];
  let drawn = 0;
  let skip = 0;
  // 换档或出现慢帧过多的样本之后，累计的绘制时间
  let calm = 0;
  let wait = RAISE_MS;
  // 当前档位是升上来的，且流畅时间还不满 `wait`
  let raised = false;
  let probe: Probe | null = null;
  let holdUntil = 0;

  function change(next: number) {
    level = next;
    skip = SETTLE;
    calm = 0;
    raised = false;
  }

  function judge(now: number, median: number, ratio: number) {
    if (probe) {
      if (median <= probe.median * GAIN || ratio <= probe.ratio / 2) {
        if (probe.relapse) wait = Math.min(wait * 2, RAISE_MAX_MS);
        probe = null;
      } else if (level - probe.origin < PROBE_STEPS && level < LEVELS.length - 1) {
        change(level + 1);
      } else {
        change(probe.origin);
        probe = null;
        holdUntil = now + HOLD_MS;
      }
    } else if (ratio > SLOW_RATIO) {
      calm = 0;
      if (level === LEVELS.length - 1 || now < holdUntil) return;
      probe = { origin: level, median, ratio, relapse: raised };
      change(level + 1);
    } else {
      calm += drawn;
      if (calm < wait) return;
      // 升上来的档位在整个等待时间内没有降回，下一次升档恢复初始等待时间
      if (raised) wait = RAISE_MS;
      raised = false;
      if (level === 0 || ratio > SMOOTH_RATIO) return;
      change(level - 1);
      raised = true;
    }
  }

  return {
    /** 记录连续绘制中的一个帧间隔与当前时刻（毫秒），返回此后应使用的档位 */
    record(gap: number, now: number): number {
      if (skip > 0) {
        skip--;
        return level;
      }
      refresh = Math.min(refresh, gap);
      gaps.push(gap);
      drawn += gap;
      if (drawn < SAMPLE_MS || gaps.length < SAMPLE_FRAMES) return level;
      const slow = Math.max(refresh * 1.5, 1000 / MIN_FPS);
      const ratio = gaps.filter((value) => value > slow).length / gaps.length;
      gaps.sort((a, b) => a - b);
      judge(now, gaps[gaps.length >> 1] ?? 0, ratio);
      gaps.length = 0;
      drawn = 0;
      return level;
    },
  };
}
