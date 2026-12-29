import { useEffect, useRef } from 'react';
import { useService } from '../../kit/useService.ts';
import { queueKey } from '../../playback/queue/queueServices.ts';
import type { SceneBox } from './caseTable.ts';
import type { JewelScene } from './jewelScene.ts';

// 每步不超过三张时照常预取。停留时长与等待上限均为毫秒
const QUICK_STEP = 3;
const HOLD_MS = 140;
const MAX_WAIT_MS = 260;

interface CoverWindow {
  readonly entries: readonly Pick<SceneBox, 'cover'>[];
  readonly selected: number;
  readonly reach: number;
  readonly size: number;
  readonly dragging: boolean;
  readonly scene: Pick<JewelScene, 'position'> | null;
}

/** 保留相邻窗口共同的订阅，避免重取同一张图时短暂显示素色纸 */
export function useCaseCovers({ entries, selected, reach, size, dragging, scene }: CoverWindow) {
  const { covers } = useService(queueKey);
  const watched = useRef(new Map<string, () => void>());
  const previous = useRef(selected);

  useEffect(() => {
    const current = watched.current;
    return () => {
      for (const release of current.values()) release();
      current.clear();
    };
  }, [covers]);

  useEffect(() => {
    const jump = Math.abs(selected - previous.current);
    previous.current = selected;
    const update = () => {
      const current = watched.current;
      const wanted = new Map<string, NonNullable<SceneBox['cover']>>();
      const want = (index: number) => {
        const cover = entries[index]?.cover;
        if (cover) wanted.set(JSON.stringify([size, cover.path, cover.share]), cover);
      };
      // 宿主同时处理的张数有限，先取落点，再向两边扩展
      want(selected);
      for (let offset = 1; offset <= reach; offset++) {
        want(selected - offset);
        want(selected + offset);
      }
      for (const [key, release] of current) {
        if (wanted.has(key)) continue;
        release();
        current.delete(key);
      }
      for (const [key, { path, share }] of wanted) {
        if (!current.has(key)) current.set(key, covers.watch(path, size, share || undefined));
      }
    };
    if (!dragging || jump <= QUICK_STEP) {
      update();
      return;
    }
    // 只等新图，已缓存的封面和选中信息照常显示。松手或取消拖动后立即按最新窗口取图
    const start = performance.now();
    let frame = 0;
    const wait = () => {
      const elapsed = performance.now() - start;
      const near = !scene || Math.abs(scene.position - selected) < reach;
      if (elapsed >= MAX_WAIT_MS || (elapsed >= HOLD_MS && near)) update();
      else frame = requestAnimationFrame(wait);
    };
    frame = requestAnimationFrame(wait);
    return () => cancelAnimationFrame(frame);
  }, [covers, entries, selected, reach, size, dragging, scene]);
}
