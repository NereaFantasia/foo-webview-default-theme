import { createStore } from 'jotai/vanilla';
import { afterEach, describe, expect, it, onTestFinished } from 'vitest';
import {
  GLOBAL_HOTKEYS_KEY,
  globalHotkeysAtom,
  startGlobalHotkeys,
  type GlobalHotkey,
} from '../../../src/host/globalHotkeys.ts';
import {
  hotkeyFromKeyboard,
  hotkeyRecordingAtom,
  isHotkeyChord,
} from '../../../src/host/hotkeys.ts';
import { installPrefStorage } from '../../../src/kit/localPref.ts';
import { hostFailure } from '../../fixtures/hostAnswers.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

afterEach(() => installPrefStorage(null));

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** 起服务，并照真实宿主记着此刻登记的组合；`busy` 里的组合被其他程序占着 */
async function setup(saved: unknown = {}, busy: readonly string[] = []) {
  const stored = new Map([[GLOBAL_HOTKEYS_KEY, JSON.stringify(saved)]]);
  installPrefStorage({
    getItem: (key) => stored.get(key) ?? null,
    setItem: (key, value) => void stored.set(key, value),
  });
  const host = installFakeHost();
  const keys = new Map<string, string>();
  host.answer('keyboard.registerHotkey', ({ key, action }) => {
    if (busy.includes(String(key))) return hostFailure('OPERATION_FAILED');
    keys.set(String(key), String(action));
    return { success: true, id: keys.size };
  });
  host.answer('keyboard.unregisterHotkey', ({ key }) => {
    keys.delete(String(key));
    return { success: true };
  });
  const store = createStore();
  const pressed: GlobalHotkey[] = [];
  const press = (name: GlobalHotkey) => () => void pressed.push(name);
  const service = startGlobalHotkeys(
    store,
    {
      playPause: press('playPause'),
      previous: press('previous'),
      next: press('next'),
      volumeUp: press('volumeUp'),
      volumeDown: press('volumeDown'),
      mute: press('mute'),
      window: press('window'),
      miniPlayer: press('miniPlayer'),
    },
    host.fb,
  );
  onTestFinished(() => service.dispose());
  await settle();
  return { host, store, service, keys, pressed, stored };
}

describe('startGlobalHotkeys', () => {
  it('启动时登记保存过的组合，不合法的不登记；按下时执行对应的操作', async () => {
    const { host, keys, pressed } = await setup({
      playPause: 'Ctrl+Alt+P',
      next: 'F9',
      window: 'Ctrl+Alt+W',
    });
    expect([...keys.keys()]).toEqual(['Ctrl+Alt+P', 'Ctrl+Alt+W']);
    const action = keys.get('Ctrl+Alt+W') ?? '';
    host.emit('keyboard:hotkey', { id: 1, key: 'Ctrl+Alt+W', action });
    host.emit('keyboard:hotkey', { id: 9, key: 'Ctrl+Alt+L', action: 'other' });
    expect(pressed).toEqual(['window']);
  });

  it('换掉组合时注销旧的，清除后不再登记，都记下来', async () => {
    const { service, keys, stored } = await setup({ playPause: 'Ctrl+Alt+P' });
    expect(await service.set('playPause', 'Ctrl+Alt+K')).toBe(true);
    expect([...keys.keys()]).toEqual(['Ctrl+Alt+K']);
    expect(stored.get(GLOBAL_HOTKEYS_KEY)).toBe('{"playPause":"Ctrl+Alt+K"}');
    await service.set('playPause', '');
    expect(keys.size).toBe(0);
    expect(stored.get(GLOBAL_HOTKEYS_KEY)).toBe('{}');
  });

  it('组合被其他程序占用时标出来，换成可用的组合或清除后撤销', async () => {
    const { store, service } = await setup({}, ['Ctrl+Alt+P']);
    expect(await service.set('next', 'Ctrl+Alt+P')).toBe(false);
    expect(store.get(service.taken).has('next')).toBe(true);
    expect(store.get(globalHotkeysAtom).next).toBe('Ctrl+Alt+P');
    await service.set('next', '');
    expect(store.get(service.taken).has('next')).toBe(false);
  });

  it('录键期间全部注销，结束后按最新的设置重新登记', async () => {
    const { store, service, keys } = await setup({ playPause: 'Ctrl+Alt+P', next: 'Ctrl+Alt+N' });
    store.set(hotkeyRecordingAtom, true);
    await settle();
    expect(keys.size).toBe(0);
    await service.set('playPause', '');
    await service.set('next', 'Ctrl+Alt+P');
    store.set(hotkeyRecordingAtom, false);
    await settle();
    expect([...keys]).toEqual([['Ctrl+Alt+P', 'defaultTheme.global.next']]);
  });

  it('释放时注销全部热键', async () => {
    const { service, keys } = await setup({ playPause: 'Ctrl+Alt+P', next: 'Ctrl+Alt+N' });
    service.dispose();
    await settle();
    expect(keys.size).toBe(0);
  });
});

describe('isHotkeyChord', () => {
  it('只接受带 Ctrl、Alt 或 Win 的组合，单独的功能键、只有 Shift 的、宿主拒收的组合都不接受', () => {
    expect(isHotkeyChord('Ctrl+F9')).toBe(true);
    expect(isHotkeyChord('Win+Shift+L')).toBe(true);
    expect(isHotkeyChord('L')).toBe(false);
    expect(isHotkeyChord('F9')).toBe(false);
    expect(isHotkeyChord('Shift+L')).toBe(false);
    expect(isHotkeyChord('Ctrl+Shift')).toBe(false);
    expect(isHotkeyChord('Ctrl+Alt+Delete+X')).toBe(false);
    for (const refused of ['Ctrl+C', 'Ctrl+Y', 'Shift+Ctrl+Z', 'Alt+F4', 'Alt+Tab', 'Alt+Space'])
      expect(isHotkeyChord(refused), refused).toBe(false);
    expect(isHotkeyChord('Ctrl+Alt+C')).toBe(true);
  });
});

describe('hotkeyFromKeyboard', () => {
  const press = (code: string, mods: Partial<Record<'ctrl' | 'alt' | 'shift' | 'meta', boolean>>) =>
    hotkeyFromKeyboard({
      code,
      ctrlKey: mods.ctrl ?? false,
      altKey: mods.alt ?? false,
      shiftKey: mods.shift ?? false,
      metaKey: mods.meta ?? false,
    });

  it('按物理键位写成宿主认的组合，修饰键在前', () => {
    expect(press('KeyL', { ctrl: true, alt: true })).toBe('Ctrl+Alt+L');
    expect(press('Digit3', { shift: true, meta: true })).toBe('Shift+Win+3');
    expect(press('ArrowUp', { ctrl: true })).toBe('Ctrl+Up');
    expect(press('Backslash', { alt: true })).toBe('Alt+\\');
    expect(press('F9', { ctrl: true })).toBe('Ctrl+F9');
  });

  it('只有修饰键、没有修饰键的键、宿主拒收的组合、无法识别的键名都不是有效热键', () => {
    expect(press('ControlLeft', { ctrl: true })).toBeNull();
    expect(press('KeyL', {})).toBeNull();
    expect(press('F9', {})).toBeNull();
    expect(press('KeyL', { shift: true })).toBeNull();
    expect(press('KeyC', { ctrl: true })).toBeNull();
    expect(press('Space', { alt: true })).toBeNull();
    expect(press('NumpadAdd', { ctrl: true })).toBeNull();
  });
});
