/**
 * 本次运行里本地封面加载的结果：`<img>` 直接请求 `fb2k://`，不经过宿主调用的指标钩子，计数只能在使用方记。
 * - `loaded`：图像加载成功
 * - `error`：一次加载出错，之后可能重试成功
 * - `missing`：宿主答 404，没有封面
 * - `denied`：宿主答 403，曲目路径没通过宿主的读取校验
 * - `transient`：出错后的探测既不是 404 也不是 403，按一时取不到处理
 * - `gaveUp`：重试用完，按缺图处理
 * - `thumbHit`：改用本地缩略图出图
 */
export type CoverEvent =
  'loaded' | 'error' | 'missing' | 'denied' | 'transient' | 'gaveUp' | 'thumbHit';

const EVENTS: readonly CoverEvent[] = [
  'loaded',
  'error',
  'missing',
  'denied',
  'transient',
  'gaveUp',
  'thumbHit',
];
/** 首次加载耗时的样本上限，满了丢最早的 */
const SAMPLE_LIMIT = 500;

const counts = new Map<CoverEvent, number>();
const samples: number[] = [];

export function countCover(event: CoverEvent): void {
  counts.set(event, (counts.get(event) ?? 0) + 1);
}

/** 一张封面从拿到加载名额到第一次显示的耗时，毫秒 */
export function sampleCoverLoad(ms: number): void {
  samples.push(ms);
  if (samples.length > SAMPLE_LIMIT) samples.shift();
}

/** 最近秩法的分位数；`sorted` 升序且非空 */
function percentile(sorted: readonly number[], p: number): number {
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)]!;
}

/** 运行日志报告里的一行；什么都没记下时为 null */
export function coverStatsText(): string | null {
  if (counts.size === 0 && samples.length === 0) return null;
  const parts = EVENTS.map((event) => `${event}=${String(counts.get(event) ?? 0)}`);
  if (samples.length > 0) {
    const sorted = [...samples].sort((a, b) => a - b);
    const ms = (p: number) => `${String(Math.round(percentile(sorted, p)))}ms`;
    parts.push(`firstLoad p50=${ms(0.5)} p90=${ms(0.9)} n=${String(sorted.length)}`);
  }
  return `[covers] ${parts.join(' ')}`;
}

export function resetCoverStats(): void {
  counts.clear();
  samples.length = 0;
}
