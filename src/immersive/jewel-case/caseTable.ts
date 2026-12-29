import { queueCoverKey } from '../../playback/queue/queueCovers.ts';
import type { PrintAlbum } from './print/printBack.ts';
import { rekeyShift } from './rekey.ts';

/** 队列和专辑架交给三维舞台的内容。标题、读屏名称和曲目表由界面另外提供 */
export interface SceneBox {
  readonly key: string;
  /** 键改变而身份不变时仍是同一只盒子，用于更换条目后的对位与保持选中 */
  readonly id: string;
  readonly current: boolean;
  /** 同一专辑的路径共用一次取图。`share` 为空串时各取各的 */
  readonly cover: { readonly path: string; readonly share: string } | null;
  /** 盒壁和素色纸的色相，范围为 0 到 1 */
  readonly hue: number;
  readonly album: PrintAlbum;
  /** 请求封底与碟面图所用的曲目，空串表示不读取 */
  readonly source: string;
  /** 查找扫描件与歌词本所用的本地绝对路径，没有时为空串 */
  readonly file: string;
  /** 正在播放的曲目键。动图只用于键相符的盒子 */
  readonly motion: string | null;
}

/** 选中项和封面地址逐次改变时，保留同一份条目表与索引 */
export function caseTableOf(entries: readonly SceneBox[], size: number) {
  const keys = new Map<string, number>();
  const ids = new Map<string, number>();
  let current = -1;
  const covers = entries.map((entry, index) => {
    if (!keys.has(entry.key)) keys.set(entry.key, index);
    if (!ids.has(entry.id)) ids.set(entry.id, index);
    if (entry.current && current < 0) current = index;
    return entry.cover ? queueCoverKey(entry.cover.path, size) : null;
  });
  const at = (key: string | null) => (key === null ? undefined : keys.get(key));
  return {
    entries,
    size,
    current,
    at,
    atId: (id: string) => ids.get(id),
    select(held: string | null, browsed: string | null) {
      return (held === null ? undefined : ids.get(held)) ?? at(browsed) ?? Math.max(0, current);
    },
    /** null 表示确定没有封面，undefined 表示还没取到，印刷和入场都要区分 */
    cover(index: number, urls: ReadonlyMap<string, string | null>) {
      const key = covers[index];
      return typeof key === 'string' ? urls.get(key) : key;
    },
  };
}

export type CaseTable = ReturnType<typeof caseTableOf>;

/**
 * 更换条目后整串盒子应平移的只数，两张表没有可以对应的盒子时为 null。只切换选择或封面尺寸时序号不变。
 * 换表后先按键对位，切歌使条目改键时再按身份对位
 */
export function caseShift(
  before: CaseTable,
  after: CaseTable,
  rest: number,
  selected: number,
): number | null {
  if (before.entries === after.entries) return 0;
  const kept = before.entries[rest];
  const at = kept && after.at(kept.key);
  if (at !== undefined) return at - rest;
  const by = (pick: (box: SceneBox) => string) =>
    rekeyShift(before.entries.map(pick), after.entries.map(pick), rest, selected);
  return by((box) => box.key) ?? by((box) => box.id);
}
