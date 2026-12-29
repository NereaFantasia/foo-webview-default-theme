import { createStore } from 'jotai/vanilla';
import { describe, expect, it } from 'vitest';
import { en } from '../../../src/i18n/en.ts';
import { BROWSER_KEYS } from '../../../src/nav/browserPanel.ts';
import { startCommandRegistry } from '../../../src/nav/commandRegistry.ts';
import { registerFullscreenCommand } from '../../../src/nav/fullscreenCommand.ts';
import { COVERFLOW_KEYS, IMMERSIVE_KEYS } from '../../../src/nav/immersiveViewKeys.ts';
import { SEARCH_KEYS } from '../../../src/nav/searchKeys.ts';
import { registerNavCommands } from '../../../src/nav/navCommands.ts';
import { startNavHistory } from '../../../src/nav/navHistory.ts';
import { LOCATE_PLAYING_KEYS, REDO_KEYS, UNDO_KEYS } from '../../../src/nav/trackTableKeys.ts';
import { QUEUE_KEYS } from '../../../src/nav/queueKeys.ts';
import { registerPlayPauseCommand } from '../../../src/playback/playPauseCommand.ts';
import { chordKeys } from '../../../src/nav/commandRegistry.ts';
import { SHORTCUT_SECTIONS, type ShortcutInput } from '../../../src/settings/shortcutList.ts';

/** 一览里某一条列的键盘按法 */
function chordsOf(label: string) {
  const entry = SHORTCUT_SECTIONS.flatMap((section) => section.entries).find(
    (candidate) => candidate.label === label,
  );
  return (entry?.inputs ?? []).flatMap((input: ShortcutInput) =>
    'chord' in input ? [input.chord] : [],
  );
}

describe('SHORTCUT_SECTIONS', () => {
  it('队列一览与实际按键共用声明，包含重做的两种按法', () => {
    expect(chordsOf('queue.menu.playNow')).toEqual(QUEUE_KEYS.play);
    expect(chordsOf('queue.menu.remove')).toEqual(QUEUE_KEYS.remove);
    expect(chordsOf('queue.undo')).toEqual(QUEUE_KEYS.undo);
    expect(chordsOf('queue.redo')).toEqual(QUEUE_KEYS.redo);
  });
  it('播放列表页一节与页面登记的按键共用声明', () => {
    expect(chordsOf('table.locatePlaying')).toEqual(LOCATE_PLAYING_KEYS);
    expect(chordsOf('settings.shortcutUndo')).toEqual(UNDO_KEYS);
    expect(chordsOf('settings.shortcutRedo')).toEqual(REDO_KEYS);
  });
  it('搜索、沉浸视图与 Coverflow 列的按键与实际按键共用声明', () => {
    expect(chordsOf('settings.shortcutSearch')).toEqual(SEARCH_KEYS);
    expect(chordsOf('immersive.exit')).toEqual(IMMERSIVE_KEYS.exit);
    expect(chordsOf('settings.immersivePerfOverlay')).toEqual(IMMERSIVE_KEYS.perfOverlay);
    expect(chordsOf('settings.shortcutCoverOpen')).toEqual(COVERFLOW_KEYS.open);
    expect(chordsOf('settings.shortcutCoverNextGroup')).toEqual(COVERFLOW_KEYS.nextGroup);
  });
  it('沉浸视图一节里的浏览键与实际按键共用声明', () => {
    expect(chordsOf('immersive.browse')).toEqual(BROWSER_KEYS.toggle);
    expect(chordKeys(BROWSER_KEYS.toggle[0] ?? { key: '' })).toEqual(['Ctrl', 'B']);
  });

  it('后退、前进列的按键就是登记处里那两条命令的按键', () => {
    const commands = startCommandRegistry(null);
    registerNavCommands(commands, startNavHistory(createStore()));
    const keysOf = (id: string) => commands.list().find((spec) => spec.id === id)?.keys;
    expect(chordsOf('settings.shortcutBack')).toEqual(keysOf('nav.back'));
    expect(chordsOf('settings.shortcutForward')).toEqual(keysOf('nav.forward'));
  });

  it('全屏列的按键就是登记处里全屏命令的按键', () => {
    const commands = startCommandRegistry(null);
    registerFullscreenCommand(commands);
    const keys = commands.list().find((spec) => spec.id === 'window.fullscreen')?.keys;
    expect(chordsOf('settings.shortcutFullscreen')).toEqual(keys);
  });

  it('播放 / 暂停列的按键就是登记处里播放命令的按键', () => {
    const commands = startCommandRegistry(null);
    registerPlayPauseCommand(commands, { playOrPause: async () => {} });
    const keys = commands.list().find((spec) => spec.id === 'playback.playPause')?.keys;
    expect(chordsOf('tray.playPause')).toEqual(keys);
  });

  it('每一条至少有一种按法，名字都在语言包里', () => {
    const entries = SHORTCUT_SECTIONS.flatMap((section) => section.entries);
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) {
      expect(entry.inputs.length).toBeGreaterThan(0);
      expect(en[entry.label]).not.toBe('');
    }
  });
});
