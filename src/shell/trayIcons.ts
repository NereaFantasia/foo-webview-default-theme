import {
  ArrowExit16Regular,
  Checkmark16Regular,
  LockClosed16Regular,
  Next20Filled,
  Pause20Filled,
  PictureInPicture16Regular,
  Play20Filled,
  Previous20Filled,
  Speaker216Regular,
  SpeakerMute16Regular,
  Subtitles16Regular,
  Window16Regular,
  type FluentIcon,
} from '@fluentui/react-icons';
import { createElement, type ReactElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { ORDER_KEY_ICONS } from '../playback/playerIcons.ts';
import type { TrayIconName, TrayIconSvg } from '../playback/trayMenu.ts';

/** 托盘菜单每一项的图标：播放三键 20 实心，其余 16 线框。七种顺序与主窗口的顺序菜单用同一套 */
const TRAY_ICONS: Readonly<Record<TrayIconName, FluentIcon>> = {
  previous: Previous20Filled,
  play: Play20Filled,
  pause: Pause20Filled,
  next: Next20Filled,
  volume: Speaker216Regular,
  muted: SpeakerMute16Regular,
  showMainWindow: Window16Regular,
  miniPlayer: PictureInPicture16Regular,
  desktopLyrics: Subtitles16Regular,
  desktopLyricsLock: LockClosed16Regular,
  checked: Checkmark16Regular,
  exit: ArrowExit16Regular,
  'order:default': ORDER_KEY_ICONS.default,
  'order:repeat-playlist': ORDER_KEY_ICONS['repeat-playlist'],
  'order:repeat-track': ORDER_KEY_ICONS['repeat-track'],
  'order:random': ORDER_KEY_ICONS.random,
  'order:shuffle-tracks': ORDER_KEY_ICONS['shuffle-tracks'],
  'order:shuffle-albums': ORDER_KEY_ICONS['shuffle-albums'],
  'order:shuffle-folders': ORDER_KEY_ICONS['shuffle-folders'],
};

const SVG_OPEN = /<svg\b[^>]*>/i;
const VIEW_BOX = /\bviewBox="([^"]+)"/;

/** 从一段 `<svg>` 标记里抽出托盘菜单要的 viewBox 与内层；抽不出就不带图标，菜单照常能用 */
export function iconSvgOf(markup: string): TrayIconSvg | undefined {
  const open = SVG_OPEN.exec(markup);
  const viewBox = open ? VIEW_BOX.exec(open[0])?.[1] : undefined;
  if (!open || !viewBox) return undefined;
  const start = open.index + open[0].length;
  const end = markup.lastIndexOf('</svg>');
  const content = end > start ? markup.slice(start, end).trim() : '';
  return content ? { viewBox, content } : undefined;
}

const cache = new Map<ReactElement['type'], TrayIconSvg | undefined>();

/**
 * 宿主弹出菜单要的图标数据。Fluent 的图标只以 React 组件发布，路径数据不单独导出，
 * 所以第一次用到时在一个不挂进页面的节点上同步渲染一遍，取出标记后卸掉，结果缓存起来
 * 要在 React 的渲染与副作用之外调用：同步渲染不能套在另一次渲染里
 */
export function menuIconOf(icon: ReactElement['type']): TrayIconSvg | undefined {
  if (cache.has(icon)) return cache.get(icon);
  const container = document.createElement('div');
  const root = createRoot(container);
  flushSync(() => root.render(createElement(icon)));
  const svg = iconSvgOf(container.innerHTML);
  root.unmount();
  cache.set(icon, svg);
  return svg;
}

/** 托盘图标的取值函数 */
export function createTrayIcons(): (name: TrayIconName) => TrayIconSvg | undefined {
  return (name) => menuIconOf(TRAY_ICONS[name]);
}
