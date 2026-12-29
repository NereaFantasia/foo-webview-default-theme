import type { MessageKey } from '../i18n/en.ts';
import { BROWSER_KEYS } from '../nav/browserPanel.ts';
import type { KeyChord } from '../nav/commandRegistry.ts';
import { FULLSCREEN_KEYS } from '../nav/fullscreenCommand.ts';
import { COVERFLOW_KEYS, IMMERSIVE_KEYS } from '../nav/immersiveViewKeys.ts';
import { BACK_KEYS, FORWARD_KEYS } from '../nav/navCommands.ts';
import {
  LOCATE_PLAYING_KEYS,
  REDO_KEYS,
  REFRESH_COVERS_KEYS,
  REMOVE_TRACKS_KEYS,
  UNDO_KEYS,
} from '../nav/trackTableKeys.ts';
import { QUEUE_KEYS } from '../nav/queueKeys.ts';
import { SEARCH_KEYS } from '../nav/searchKeys.ts';
import { CLEAR_SELECTION_KEYS } from '../nav/selectionKeys.ts';
import { VIDEO_KEYS } from '../nav/videoKeys.ts';
import { PLAY_PAUSE_KEYS } from '../playback/playPauseCommand.ts';

/** 一种按法：键盘上的一个组合，或鼠标的一个键（`mouse` 是这个键的名字的文案键） */
export type ShortcutInput = { readonly chord: KeyChord } | { readonly mouse: MessageKey };

export interface ShortcutEntry {
  /** 这个操作的名字 */
  readonly label: MessageKey;
  /** 几种按法任选其一 */
  readonly inputs: readonly ShortcutInput[];
}

export interface ShortcutSection {
  /** 这些按键在哪里起作用 */
  readonly title: MessageKey;
  readonly entries: readonly ShortcutEntry[];
}

const chords = (keys: readonly KeyChord[]): ShortcutInput[] => keys.map((chord) => ({ chord }));

/**
 * 快捷键一览的内容，按起作用的地方分小节
 *
 * 这是一张静态清单：命令要等所在的页面或部件挂上才登记，设置页里问不到别处的命令。后退、前进与全屏取登记
 * 它们的模块给的按键，搜索、沉浸视图、队列与浏览面板的按键取共享声明；其余几条照实写在这里，改了那边的按键要跟着改这里
 */
export const SHORTCUT_SECTIONS: readonly ShortcutSection[] = [
  {
    title: 'settings.shortcutsGlobal',
    entries: [
      {
        label: 'settings.shortcutBack',
        inputs: [...chords(BACK_KEYS), { mouse: 'settings.mouseBack' }],
      },
      {
        label: 'settings.shortcutForward',
        inputs: [...chords(FORWARD_KEYS), { mouse: 'settings.mouseForward' }],
      },
      { label: 'settings.shortcutFullscreen', inputs: chords(FULLSCREEN_KEYS) },
      { label: 'tray.playPause', inputs: chords(PLAY_PAUSE_KEYS) },
      { label: 'settings.shortcutSearch', inputs: chords(SEARCH_KEYS) },
    ],
  },
  {
    title: 'settings.shortcutsImmersive',
    entries: [
      { label: 'immersive.exit', inputs: chords(IMMERSIVE_KEYS.exit) },
      { label: 'tray.playPause', inputs: chords(IMMERSIVE_KEYS.playPause) },
      { label: 'video.back', inputs: chords(IMMERSIVE_KEYS.back) },
      { label: 'video.forward', inputs: chords(IMMERSIVE_KEYS.forward) },
      { label: 'settings.shortcutVolumeUp', inputs: chords(IMMERSIVE_KEYS.volumeUp) },
      { label: 'settings.shortcutVolumeDown', inputs: chords(IMMERSIVE_KEYS.volumeDown) },
      { label: 'immersive.browse', inputs: chords(BROWSER_KEYS.toggle) },
      { label: 'settings.immersivePerfOverlay', inputs: chords(IMMERSIVE_KEYS.perfOverlay) },
    ],
  },
  {
    title: 'immersive.coverflow',
    entries: [
      { label: 'settings.shortcutCoverLeft', inputs: chords(COVERFLOW_KEYS.left) },
      { label: 'settings.shortcutCoverRight', inputs: chords(COVERFLOW_KEYS.right) },
      { label: 'settings.shortcutCoverFirst', inputs: chords(COVERFLOW_KEYS.first) },
      { label: 'settings.shortcutCoverLast', inputs: chords(COVERFLOW_KEYS.last) },
      {
        label: 'settings.shortcutCoverPreviousGroup',
        inputs: chords(COVERFLOW_KEYS.previousGroup),
      },
      { label: 'settings.shortcutCoverNextGroup', inputs: chords(COVERFLOW_KEYS.nextGroup) },
      { label: 'settings.shortcutCoverOpen', inputs: chords(COVERFLOW_KEYS.open) },
      { label: 'settings.shortcutCoverFlip', inputs: chords(COVERFLOW_KEYS.flip) },
      { label: 'album.filter', inputs: chords(SEARCH_KEYS) },
    ],
  },
  {
    title: 'settings.shortcutsVideo',
    entries: [
      { label: 'tray.playPause', inputs: [{ mouse: 'settings.mouseClickVideo' }] },
      {
        label: 'settings.shortcutFullscreen',
        inputs: [{ mouse: 'settings.mouseDoubleClickVideo' }],
      },
      { label: 'video.expand', inputs: chords(VIDEO_KEYS.window) },
      { label: 'subtitles.toggle', inputs: chords(VIDEO_KEYS.subtitles) },
      {
        label: 'settings.shortcutVideoMenu',
        inputs: [...chords(VIDEO_KEYS.menu), { mouse: 'settings.mouseRightClickVideo' }],
      },
      {
        label: 'settings.shortcutVolumeUp',
        inputs: [...chords(VIDEO_KEYS.volumeUp), { mouse: 'settings.mouseWheelUpVideo' }],
      },
      {
        label: 'settings.shortcutVolumeDown',
        inputs: [...chords(VIDEO_KEYS.volumeDown), { mouse: 'settings.mouseWheelDownVideo' }],
      },
      { label: 'player.mute', inputs: chords(VIDEO_KEYS.mute) },
      { label: 'video.back', inputs: chords(VIDEO_KEYS.back) },
      { label: 'video.forward', inputs: chords(VIDEO_KEYS.forward) },
      { label: 'video.backLong', inputs: chords(VIDEO_KEYS.backLong) },
      { label: 'video.forwardLong', inputs: chords(VIDEO_KEYS.forwardLong) },
      { label: 'video.jumpStart', inputs: chords(VIDEO_KEYS.start) },
      // 十个数字键合写成一个键帽，只用于显示
      { label: 'video.jumpPercent', inputs: [{ chord: { key: '0–9' } }] },
      { label: 'player.previous', inputs: chords(VIDEO_KEYS.previous) },
      { label: 'player.next', inputs: chords(VIDEO_KEYS.next) },
      { label: 'video.previousChapter', inputs: chords(VIDEO_KEYS.previousChapter) },
      { label: 'video.nextChapter', inputs: chords(VIDEO_KEYS.nextChapter) },
      { label: 'video.frameBack', inputs: chords(VIDEO_KEYS.frameBack) },
      { label: 'video.frameForward', inputs: chords(VIDEO_KEYS.frameForward) },
      { label: 'video.jumpTitle', inputs: chords(VIDEO_KEYS.jumpTo) },
    ],
  },
  {
    title: 'settings.shortcutsPlaylists',
    entries: [
      { label: 'settings.shortcutRename', inputs: [{ chord: { key: 'F2' } }] },
      { label: 'settings.shortcutMoveUp', inputs: [{ chord: { key: 'ArrowUp', alt: true } }] },
      { label: 'settings.shortcutMoveDown', inputs: [{ chord: { key: 'ArrowDown', alt: true } }] },
    ],
  },
  {
    title: 'settings.shortcutsTrackLists',
    entries: [{ label: 'table.locatePlaying', inputs: chords(LOCATE_PLAYING_KEYS) }],
  },
  {
    title: 'settings.shortcutsPlaylistPage',
    entries: [
      { label: 'playlistPage.remove', inputs: chords(REMOVE_TRACKS_KEYS) },
      { label: 'settings.shortcutRefreshCovers', inputs: chords(REFRESH_COVERS_KEYS) },
      { label: 'settings.shortcutUndo', inputs: chords(UNDO_KEYS) },
      { label: 'settings.shortcutRedo', inputs: chords(REDO_KEYS) },
    ],
  },
  {
    title: 'queue.shortcuts',
    entries: [
      { label: 'queue.menu.playNow', inputs: chords(QUEUE_KEYS.play) },
      { label: 'queue.menu.remove', inputs: chords(QUEUE_KEYS.remove) },
      { label: 'settings.shortcutMoveUp', inputs: chords(QUEUE_KEYS.moveUp) },
      { label: 'settings.shortcutMoveDown', inputs: chords(QUEUE_KEYS.moveDown) },
      { label: 'queue.undo', inputs: chords(QUEUE_KEYS.undo) },
      { label: 'queue.redo', inputs: chords(QUEUE_KEYS.redo) },
      { label: 'queue.locateCurrent', inputs: chords(LOCATE_PLAYING_KEYS) },
      { label: 'queue.more', inputs: chords(QUEUE_KEYS.menu) },
    ],
  },
  {
    title: 'query.selection',
    entries: [{ label: 'query.clearSelection', inputs: chords(CLEAR_SELECTION_KEYS) }],
  },
];
