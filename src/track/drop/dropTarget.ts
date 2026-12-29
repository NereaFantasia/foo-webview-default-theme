import type { AddedFiles, InsertSpot } from '../../host/hostPlaylists.ts';
import type { MessageKey } from '../../i18n/en.ts';

/**
 * 拖着的内容松手后加到哪里，按松手的位置认：带 `DROP_TARGET_ATTR` 的元素按它的值，值是播放列表的 GUID，或
 * `NEW_PLAYLIST_DROP`、`QUEUE_DROP`。外部文件落在没有标记的地方是加入队列，页面内拖起的曲目不接
 */
export const DROP_TARGET_ATTR = 'data-drop-target';
export const NEW_PLAYLIST_DROP = 'new';
export const QUEUE_DROP = 'queue';
/** 加进去了 */
export interface DropAdded extends AddedFiles {
  /** 撤销的做法，收到加入后的内容版本；缺省是移除加入的几行 */
  readonly revert?: (version: string) => Promise<{ readonly success: boolean }>;
}

/** 加入的结果；`'moved'` 是在同一张列表里挪了位置，不出提示 */
export type DropResult = DropAdded | { readonly failed: MessageKey } | 'moved';

/** 拖着的内容 */
export interface DropLoad {
  /**
   * 从哪张播放列表里拖起的，在它里面松手是挪位置；不是从播放列表拖起的为 null。外部文件为 undefined，
   * 落在窗口里哪一处都接
   */
  readonly from?: string | null;
  /** 只能加入播放队列，播放列表与「新建」都不接 */
  readonly queueOnly?: boolean;
  /** 加到 `target`；`spot` 为 null 时加到末尾 */
  add(target: string, spot: InsertSpot | null): Promise<DropResult>;
}
