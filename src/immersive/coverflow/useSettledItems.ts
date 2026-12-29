import { useEffect, useState } from 'react';

/** 重读「接下来」与之前的曲目超过这个时长仍未读好，就不再沿用上一份，毫秒 */
const SETTLE_LIMIT_MS = 600;
/** 起播超过这个时长仍未换曲，就不再沿用上一份，毫秒。在线曲目打开可能要几秒 */
const START_LIMIT_MS = 10_000;

/** `active` 为真且持续不超过 `limit` 毫秒 */
function useWithin(active: boolean, limit: number): boolean {
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    if (!active) {
      setExpired(false);
      return undefined;
    }
    const timer = setTimeout(() => setExpired(true), limit);
    return () => clearTimeout(timer);
  }, [active, limit]);
  return active && !expired;
}

/**
 * 条目表处于中间状态时沿用上一份，稳定后一次换上，卡的键不变，引擎才能认出是同一张卡。以下两种情形都算中间状态，
 * 超过各自的时限后放行
 *
 * - `settling`：换曲后「接下来」与之前的曲目要重读一次。这几十毫秒里，条目表里正在播放的已经是新曲目，两边还是旧的，
 *   直接排列时刚播完的那张卡会闪成新曲目，读好后又变回来
 * - `starting`：起播期间宿主把目标临时排进队首、换曲后再取走，直接排列时那张卡会先插入再移除
 */
export function useSettledItems<T>(items: T, settling: boolean, starting = false): T {
  const [settled, setSettled] = useState(items);
  const reading = useWithin(settling, SETTLE_LIMIT_MS);
  const opening = useWithin(starting, START_LIMIT_MS);
  const holding = reading || opening;
  if (!holding && settled !== items) setSettled(items);
  return holding ? settled : items;
}
