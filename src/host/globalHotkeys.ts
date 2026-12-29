import { fb } from 'foo-webview-sdk/bridge';
import type { Atom } from 'jotai/vanilla';
import { defineLocalPref, storedRecord } from '../kit/localPref.ts';
import { serviceKey } from '../kit/serviceKey.ts';
import type { Store } from '../kit/store.ts';
import {
  createHotkeyRegistrar,
  isHotkeyChord,
  type HotkeyFace,
  type HotkeyRegistrar,
} from './hotkeys.ts';
import { waitForHost, type HostReadyFace } from './waitForHost.ts';

/** 可以设系统级热键的操作 */
export const GLOBAL_HOTKEYS = [
  'playPause',
  'previous',
  'next',
  'volumeUp',
  'volumeDown',
  'mute',
  'window',
  'miniPlayer',
] as const;
export type GlobalHotkey = (typeof GLOBAL_HOTKEYS)[number];

export const GLOBAL_HOTKEYS_KEY = 'default-theme.global-hotkeys.v1';

/** 各操作的组合，没设的不在内 */
type Chords = Readonly<Partial<Record<GlobalHotkey, string>>>;

const pref = defineLocalPref<Chords>({
  key: GLOBAL_HOTKEYS_KEY,
  fallback: {},
  parse(raw) {
    const saved = storedRecord(raw);
    const chords: Partial<Record<GlobalHotkey, string>> = {};
    for (const name of GLOBAL_HOTKEYS) {
      const chord = saved[name];
      if (isHotkeyChord(chord)) chords[name] = chord;
    }
    return chords;
  },
  format: (value) => JSON.stringify(value),
});

export const globalHotkeysAtom: Atom<Chords> = pref.atom;

export interface GlobalHotkeysFace extends HostReadyFace, HotkeyFace {
  on: typeof fb.on;
}

export interface GlobalHotkeysService {
  /** 组合没能登记，可能已被其他程序占用 */
  readonly taken: HotkeyRegistrar<GlobalHotkey>['taken'];
  /** 设置或清除（空串）一项的组合，答宿主是否收下。没收下时组合照样保存，下次启动再登记 */
  set(name: GlobalHotkey, chord: string): Promise<boolean>;
  dispose(): void;
}

const ACTION_PREFIX = 'defaultTheme.global.';

/** 播放与窗口操作的系统级热键：登记保存过的组合，按下时执行 `run` 里对应的操作 */
export function startGlobalHotkeys(
  store: Store,
  run: Readonly<Record<GlobalHotkey, () => void>>,
  host: GlobalHotkeysFace = fb,
): GlobalHotkeysService {
  pref.load(store);
  const registrar = createHotkeyRegistrar(
    store,
    {
      names: GLOBAL_HOTKEYS,
      action: (name) => ACTION_PREFIX + name,
      chord: (name) => store.get(pref.atom)[name] ?? '',
    },
    host,
  );
  const waiter = waitForHost(host);
  let off: (() => void) | undefined;
  let disposed = false;
  void waiter.done.then((arrived) => {
    if (!arrived || disposed) return;
    off = host.on('keyboard:hotkey', ({ action }) => {
      const name = GLOBAL_HOTKEYS.find((item) => ACTION_PREFIX + item === action);
      if (name) run[name]();
    });
    for (const name of GLOBAL_HOTKEYS) if (store.get(pref.atom)[name]) void registrar.apply(name);
  });
  return {
    taken: registrar.taken,
    set(name, chord) {
      const chords: Partial<Record<GlobalHotkey, string>> = { ...store.get(pref.atom) };
      if (chord) chords[name] = chord;
      else delete chords[name];
      pref.set(store, chords);
      return registrar.apply(name);
    },
    dispose() {
      disposed = true;
      waiter.cancel();
      off?.();
      registrar.dispose();
    },
  };
}

export const globalHotkeysKey = serviceKey<GlobalHotkeysService>('globalHotkeys');
