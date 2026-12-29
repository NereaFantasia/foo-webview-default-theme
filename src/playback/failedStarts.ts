import type { MusicStreamFailure } from '../server/musicProtocol.ts';
import { onlineKey } from './onlineTracks.ts';

/** 允许单首打不开时继续向后找，连续三首都没有起播就停止 */
const FAILURE_THRESHOLD = 3;
/** 某些曲目打开超时需要十几秒，允许相邻失败间隔到 30 秒 */
const MAX_GAP_MS = 30_000;
/** 后端可能先报打开失败，宿主稍后才通知换曲 */
const OPEN_LEAD_MS = 5000;

interface Opening {
  readonly key: string;
  readonly at: number;
  readonly since: number;
  /** 答了静音、放完又重新打开的还是这一首，如单曲循环 */
  readonly repeated?: boolean;
}

/** 将音频路由的失败与实际换曲配对。入队、预开和一次打开中的多次重试都不能单独触发停止 */
export function createFailedStarts() {
  const openings: Opening[] = [];
  let since = Date.now();
  let audible: string | null = null;
  const played = new Map<string, number>();

  function reset(): void {
    openings.length = 0;
    since = Date.now();
  }

  function progressed(key: string | null): void {
    if (audible) {
      const now = Date.now();
      played.set(audible, now);
      for (const [id, at] of played) if (now - at > MAX_GAP_MS) played.delete(id);
    }
    audible = key;
  }

  /** `silent`：打开后放的是代替它的静音 */
  function opened(key: string, silent = false): void {
    const now = Date.now();
    // 换曲通知可能先于播放服务的位置归零。同一首重新打开后，上轮进度不能沿用
    progressed(null);
    played.delete(key);
    const last = openings.at(-1);
    if (last && now - last.at > MAX_GAP_MS) openings.length = 0;
    else if (last?.key === key) {
      if (silent) openings[openings.length - 1] = { ...last, repeated: true };
      return;
    }
    openings.push({ key, at: now, since: Math.max(since, now - OPEN_LEAD_MS) });
    if (openings.length > FAILURE_THRESHOLD) openings.shift();
  }

  /** 前两首已经失败，最后一首的打开结果可能晚于换曲通知。同一首反复答静音时，只看这一首 */
  function consecutive(
    current: string | null,
    failures: readonly MusicStreamFailure[],
  ): MusicStreamFailure | 'waiting' | null {
    const last = openings.at(-1);
    if (!last || current !== last.key || audible === current) return null;
    if (!last.repeated && openings.length < FAILURE_THRESHOLD) return null;
    const checked = last.repeated ? [last] : openings;
    const now = Date.now();
    let previous: MusicStreamFailure | null = null;
    for (const [i, opening] of checked.entries()) {
      const until = checked[i + 1]?.at ?? now;
      const matched = failures.find(
        (item) =>
          item.code !== 'cancelled' &&
          item.at >= opening.since &&
          item.at <= until &&
          item.seq > (previous?.seq ?? 0) &&
          onlineKey(item.ref) === opening.key,
      );
      if (!matched) return opening === last ? 'waiting' : null;
      if (until - matched.at > MAX_GAP_MS) return null;
      previous = matched;
    }
    return previous && now - previous.at <= OPEN_LEAD_MS ? previous : null;
  }

  /** 计数到达时固定这一轮的进度。核对失败期间，同一首可能已经重新打开 */
  function heard(key: string, at: number): boolean {
    return audible === key || at - (played.get(key) ?? -Infinity) <= MAX_GAP_MS;
  }

  /** 宿主会集中补报收听，路由也可能稍晚才记下这次失败 */
  function failed(
    key: string,
    at: number,
    until: number,
    failures: readonly MusicStreamFailure[],
  ): boolean {
    return failures.some(
      (item) =>
        item.code !== 'cancelled' &&
        item.at <= until &&
        at - item.at <= MAX_GAP_MS &&
        onlineKey(item.ref) === key,
    );
  }

  return {
    opened,
    progressed,
    reset,
    consecutive,
    heard,
    failed,
    repeated: () => openings.at(-1)?.repeated === true,
  };
}
