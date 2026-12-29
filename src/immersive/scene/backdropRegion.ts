/** 压在背景上方的一块界面。背景按它的实际位置让位或投影，由 `page/` 提供 */
export interface BackdropRegion {
  /**
   * `cover` 为悬在背景上方的封面，`bleed` 为边缘羽化进背景的满幅封面，`keys` 为标题、进度条与播放键，`list` 为队列与历史，
   * `lyrics` 为整栏歌词，`line` 为当前歌词行。每种用途最多一块
   */
  readonly role: BackdropRole;
  /** 相对背景左上角的位置与尺寸，CSS 像素 */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** 整张封面图相对这一区域的位置与尺寸，以区域的宽、高为 1；封面有裁切时超出区域。只有 `bleed` 提供 */
  readonly image?: BackdropBox;
  /** 封面左右两缘是否都羽化，为假时只有右缘。只有 `bleed` 提供 */
  readonly both?: boolean;
  /** 封面是否因暂停而压暗。只有 `bleed` 提供 */
  readonly veiled?: boolean;
  /** 读取此刻在画面上的位置与尺寸，供逐帧跟随；元素已从页面移除时为 `null` */
  readonly live?: () => BackdropBox | null;
  /** 上次读取以来，其中的内容向上移动的距离，CSS 像素；内容不滚动的区域不提供 */
  readonly moved?: () => number;
  /** 其中正在拖动的行，没有时为 `null`；没有拖动排序的区域不提供 */
  readonly dragged?: () => BackdropBox | null;
}

/** 相对背景左上角的位置与尺寸，CSS 像素 */
export type BackdropBox = Pick<BackdropRegion, 'x' | 'y' | 'width' | 'height'>;

export type BackdropRole = 'cover' | 'bleed' | 'keys' | 'list' | 'lyrics' | 'line';
