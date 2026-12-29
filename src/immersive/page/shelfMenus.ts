import { createContext, type ComponentType } from 'react';
import type { ContextMenuEntry } from '../../kit/context-menu/contextMenuItems.ts';

interface ShelfMenuProps {
  /** 视口坐标，CSS 像素；null 时菜单关着 */
  readonly at: { readonly x: number; readonly y: number } | null;
  readonly onClose: () => void;
  /** 作用对象还在架上；不在了菜单关掉 */
  readonly isCurrent?: () => boolean;
}

/**
 * Coverflow 专辑状态的右键菜单：媒体库的专辑菜单与曲目菜单。它们在沉浸视图不能导入的业务目录里，
 * 由装配经 `ShelfMenusContext` 填入。作用对象先经 `AlbumShelfSource` 的 `prepareMenu`、`prepareTrackMenu` 定下
 *
 * 菜单要在舞台里渲染：沉浸视图把视图里弹出的菜单挂进自己的浮层，取的是沉浸视图的配色
 */
export interface ShelfMenus {
  readonly AlbumMenu: ComponentType<
    ShelfMenuProps & {
      /** 舞台的命令，排在专辑命令上面 */
      readonly lead?: readonly ContextMenuEntry[];
      /** 「播放」「随机播放」起播之前调 */
      readonly onPlay?: () => void;
    }
  >;
  readonly TrackMenu: ComponentType<ShelfMenuProps>;
}

/** 没有提供时专辑状态不出右键菜单 */
export const ShelfMenusContext = createContext<ShelfMenus | null>(null);
