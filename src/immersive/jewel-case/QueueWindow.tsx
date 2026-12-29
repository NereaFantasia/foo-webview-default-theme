import { useAtomValueRawSync } from 'jotai/react';
import { useEffect } from 'react';
import { useService } from '../../kit/useService.ts';
import { onlineRefOf, onlineTracksKey } from '../../playback/onlineTracks.ts';
import { queueKey } from '../../playback/queue/queueServices.ts';
import { upEarlierAtom } from '../../playback/queue/upNext.ts';
import { currentIndexOf, type CoverflowItem } from '../scene/coverflowItems.ts';
import { useReadAlbum } from './queueAlbums.ts';

/** 「之前的曲目」在浏览位置之外额外读取的首数，使滚动到该处时左侧已有盒子 */
const EARLIER_AHEAD = 8;

export interface QueueWindowProps {
  readonly items: readonly CoverflowItem[];
  /** 舞台当前选中的条目序号 */
  readonly selected: number;
  /** 选中项前后各创建的盒子数 */
  readonly reach: number;
}

/**
 * 使队列状态的数据来源跟随舞台的选中项，不渲染任何内容
 *
 * - 「之前的曲目」只有读取后才会出现在条目表中，因此按浏览位置向前读取。切歌后上一首仍保留在左侧，整串盒子才能连续滚动
 * - 队列面板滚动到远处时，来源的缓存仍保留选中项前后创建盒子所需的部分
 * - 只为舞台预取范围内的在线曲目补资料，避免入场时整条队列分批返回，反复打断飞入
 * - 读取选中项所在的整张专辑，供曲目表与封底使用
 */
export function QueueWindow({ items, selected, reach }: QueueWindowProps) {
  useReadAlbum(items[selected]?.track ?? null);
  const queue = useService(queueKey);
  const onlineTracks = useService(onlineTracksKey);
  useEffect(() => {
    const nearby = items.slice(Math.max(0, selected - reach), selected + reach + 1);
    const refs = nearby.flatMap((item) => (item.track && onlineRefOf(item.track.path)) ?? []);
    if (refs.length) onlineTracks.want(refs);
  }, [onlineTracks, items, selected, reach]);
  const earlier = useAtomValueRawSync(upEarlierAtom);
  const currentAt = currentIndexOf(items);
  const depth = Math.max(0, currentAt - selected);
  useEffect(() => {
    if (earlier.total <= 0) return;
    void queue.upNext.readEarlier(
      Math.max(0, earlier.total - depth - EARLIER_AHEAD),
      earlier.total - 1,
    );
  }, [queue, earlier.total, earlier.version, earlier.refreshing, depth]);
  const upFirst = items.findIndex((item) => item.kind === 'upNext');
  const earlierFirst = items.findIndex((item) => item.kind === 'earlier');
  const lastIndex = items.length - 1;
  useEffect(() => {
    const { upNext } = queue;
    upNext.keepRange(
      upFirst < 0
        ? null
        : { first: 0, last: Math.max(0, Math.min(lastIndex, selected + reach) - upFirst) },
    );
    const from = Math.max(earlierFirst, selected - reach);
    upNext.keepEarlier(
      earlierFirst < 0 || earlier.total <= 0
        ? null
        : {
            first: Math.max(0, Math.min(earlier.total - 1, earlier.total - (currentAt - from))),
            last: earlier.total - 1,
          },
    );
    return () => {
      upNext.keepRange(null);
      upNext.keepEarlier(null);
    };
  }, [queue, upFirst, earlierFirst, lastIndex, selected, reach, currentAt, earlier.total]);
  return null;
}
