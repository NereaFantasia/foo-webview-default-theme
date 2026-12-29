import { trackKeyOf } from '../../playback/playbackContract.ts';
import type { CoverflowItem } from '../scene/coverflowItems.ts';

/**
 * 计算更换条目后整串盒子应平移的只数，使画面保持连续。新旧条目表没有可以对应的盒子时返回 null
 *
 * 先查找更换前选中的盒子在新表中的位置。它不在新表中时（如切歌后尚未读取到上一首），查找新选中的盒子在旧表中的位置，
 * 使其从原位置滑到中间
 *
 * @param rest 更换前选中的序号
 * @param selected 更换后选中的序号
 */
export function rekeyShift(
  before: readonly string[],
  after: readonly string[],
  rest: number,
  selected: number,
): number | null {
  const kept = before[rest];
  const moved = kept === undefined ? -1 : after.indexOf(kept);
  if (moved >= 0) return moved - rest;
  const target = after[selected];
  const was = target === undefined ? -1 : before.indexOf(target);
  return was >= 0 ? selected - was : null;
}

/**
 * 生成各盒子的身份，由曲目与它在表中出现的次序组成
 *
 * 条目的键包含分节名或行号，同一首曲目从队列项变为正在播放、再变为已播放时，键会改变而身份不变。
 * 更换条目时，键无法对应的盒子按身份识别，继续使用并滑动到新位置，不会重新创建
 */
export function identitiesOf(items: readonly CoverflowItem[]): string[] {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const track = trackKeyOf(item.track);
    const nth = seen.get(track) ?? 0;
    seen.set(track, nth + 1);
    return `${track}#${nth}`;
  });
}
