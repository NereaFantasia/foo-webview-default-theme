import { useLayoutEffect, useRef, type RefObject } from 'react';
import { useAtomValueRawSync } from 'jotai/react';
import { reducedMotionAtom } from '../../motion/reducedMotion.ts';
import { queueReviewAtom } from './review/queueReview.ts';
import { queueViewAtom } from './queueState.ts';
import { upCurrentAtom, upEarlierAtom, upListAtom } from './upNext.ts';
import { createQueueStateMotion } from './queueStateMotion.ts';

/**
 * 各分区独立接收可信快照，来源临时清空与分页填充不会反复入场。
 * `upNextPlaced` 为假时「接下来」的行还按旧偏移排着，这一道先不补位：阅读锚点等行排好才补滚动，
 * 补位要在补完之后量位置，否则会把补滚动抵掉的位移当成行在移动
 */
export function useQueueStateMotion(
  root: RefObject<HTMLElement | null>,
  upNextPlaced: () => boolean = () => true,
) {
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const review = useAtomValueRawSync(queueReviewAtom);
  const queued = useAtomValueRawSync(queueViewAtom);
  const upcoming = useAtomValueRawSync(upListAtom);
  const earlier = useAtomValueRawSync(upEarlierAtom);
  const playing = useAtomValueRawSync(upCurrentAtom);
  // 上一次发布时正在播的行号：新的一首排在它前面就是往回切
  const playedRow = useRef<number | null>(null);
  const lanes = useRef<ReturnType<typeof createQueueStateMotion>[]>([]);
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    lanes.current = (['queued', 'upnext', 'earlier'] as const).map((lane) =>
      createQueueStateMotion(element, lane),
    );
    return () => {
      lanes.current.forEach((lane) => lane.dispose());
      lanes.current = [];
    };
  }, [root]);
  useLayoutEffect(() => {
    const counts = new Map<string, number>();
    for (const entry of queued.entries)
      counts.set(entry.track.handle, (counts.get(entry.track.handle) ?? 0) + 1);
    const ambiguous = new Set(
      [...counts].filter(([, count]) => count > 1).map(([handle]) => handle),
    );
    const shared = { current: review.current, backward: review.direction === 'backward', reduced };
    lanes.current[0]?.update({
      ...shared,
      ambiguous,
      pending: queued.status === 'connecting',
      keys: new Set(queued.entries.map((entry) => entry.key)),
      revision: JSON.stringify(queued.entries.map((entry) => entry.key)),
    });
    lanes.current[1]?.update({
      ...shared,
      revision: String(upcoming.version),
      pending: upcoming.refreshing || !upNextPlaced(),
    });
    // 已播那几行与正在播的这一行同一份快照换上（`upCurrentAtom`），与「接下来」同一帧补位
    const row = playing?.index ?? null;
    lanes.current[2]?.update({
      current: playing?.handle ?? null,
      backward: row !== null && playedRow.current !== null && row < playedRow.current,
      reduced,
      revision: `${earlier.version}|${playing?.handle ?? ''}|${row ?? ''}`,
      pending: earlier.refreshing,
    });
    if (!earlier.refreshing) playedRow.current = row;
  });
}
