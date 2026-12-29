import type { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { log } from '../diagnostics/eventLog.ts';
import type { Store } from '../kit/store.ts';
import { hostCommand, settle } from './hostCall.ts';

/**
 * 系统级热键：foobar2000 在后台时也有效。组合的写法同宿主 `keyboard.registerHotkey`，如 `Ctrl+Alt+L`
 */

/**
 * 至少一个修饰键，末尾是一个非修饰键的键名。键名本身由宿主校验，这里只拦截明显不合格式的值
 */
const CHORD =
  /^((?:(?:Ctrl|Alt|Shift|Win)\+){1,4})((?!(?:Ctrl|Alt|Shift|Win)$)(?:[A-Za-z0-9]{1,9}|[-=[\];',./\\]))$/;

/** 宿主的系统热键拒收的组合：文本编辑与窗口切换的常用键。修饰键按 Ctrl、Alt、Shift、Win 的次序书写，键名大写 */
const REFUSED_CHORDS: ReadonlySet<string> = new Set([
  'CTRL+A',
  'CTRL+C',
  'CTRL+V',
  'CTRL+X',
  'CTRL+Y',
  'CTRL+Z',
  'CTRL+SHIFT+Z',
  'ALT+F4',
  'ALT+TAB',
  'ALT+SPACE',
]);

/** 宿主接受的系统热键：要带 Ctrl、Alt 或 Win（只有 Shift 不行，单独的功能键也不行），且不在拒收的组合里 */
export function isHotkeyChord(raw: unknown): raw is string {
  const match = typeof raw === 'string' ? CHORD.exec(raw) : null;
  if (!match) return false;
  const [, prefix = '', key = ''] = match;
  const held = new Set(prefix.toUpperCase().split('+').filter(Boolean));
  if (!held.has('CTRL') && !held.has('ALT') && !held.has('WIN')) return false;
  const ordered = ['CTRL', 'ALT', 'SHIFT', 'WIN'].filter((name) => held.has(name));
  return !REFUSED_CHORDS.has([...ordered, key.toUpperCase()].join('+'));
}

/** 换算按键要用到的几项；浏览器的 `KeyboardEvent` 满足它 */
export interface HotkeyInput {
  readonly code: string;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
}

/** `KeyboardEvent.code` 与宿主键名不一样的那些；字母与数字另按前缀换 */
const CODE_NAMES: Readonly<Record<string, string>> = {
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Space: 'Space',
  Enter: 'Enter',
  Tab: 'Tab',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Insert: 'Insert',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
};

/**
 * 录下的一次按键写成宿主 `keyboard.registerHotkey` 认的组合（`Ctrl+Alt+L`）；按键名取物理键位，
 * 不受 Shift 与输入法影响。只按了修饰键、或没有修饰键的普通键答 null，录键时接着等
 */
export function hotkeyFromKeyboard(input: HotkeyInput): string | null {
  const { code } = input;
  const key = /^Key[A-Z]$/.test(code)
    ? code.slice(3)
    : /^Digit\d$/.test(code)
      ? code.slice(5)
      : /^F(?:[1-9]|1[0-2])$/.test(code)
        ? code
        : CODE_NAMES[code];
  if (!key) return null;
  const modifiers = [
    input.ctrlKey && 'Ctrl',
    input.altKey && 'Alt',
    input.shiftKey && 'Shift',
    input.metaKey && 'Win',
  ].filter((name) => name !== false);
  const chord = [...modifiers, key].join('+');
  return isHotkeyChord(chord) ? chord : null;
}

/** 正在录入组合。此时注销全部热键：已登记的组合由系统截走，页面收不到按键，还会执行原来的操作 */
export const hotkeyRecordingAtom = atom(false);

export interface HotkeyFace {
  readonly keyboard: Pick<typeof fb.keyboard, 'registerHotkey' | 'unregisterHotkey'>;
}

export interface HotkeyRegistrarOptions<N extends string> {
  readonly names: readonly N[];
  /** 登记时交给宿主、按下时随 `keyboard:hotkey` 送回的动作名 */
  readonly action: (name: N) => string;
  /** 这一项此刻该用的组合；空串是没设 */
  readonly chord: (name: N) => string;
}

export interface HotkeyRegistrar<N extends string> {
  /** 宿主没收下的几项，组合可能已被其他程序占用 */
  readonly taken: Atom<ReadonlySet<N>>;
  /** 使宿主登记的组合与 `chord(name)` 一致，答宿主是否收下。各次调用按先后执行 */
  apply(name: N): Promise<boolean>;
  dispose(): void;
}

/** 一组系统级热键的登记与注销。页面重新载入后宿主可能还留着上一页的登记，登记前先注销同一个组合 */
export function createHotkeyRegistrar<N extends string>(
  store: Store,
  { names, action, chord }: HotkeyRegistrarOptions<N>,
  host: HotkeyFace,
): HotkeyRegistrar<N> {
  const registered = new Map<N, string>();
  const taken = atom<ReadonlySet<N>>(new Set<N>());
  let queue = Promise.resolve();
  let disposed = false;

  const release = (key: string) => settle(() => host.keyboard.unregisterHotkey({ key }));

  async function register(name: N): Promise<boolean> {
    const recording = store.get(hotkeyRecordingAtom);
    const next = disposed || recording ? '' : chord(name);
    const old = registered.get(name) ?? '';
    if (next && old === next) return true;
    if (old) {
      registered.delete(name);
      await release(old);
    }
    let ok = true;
    if (next) {
      await release(next);
      ok = await hostCommand(() => host.keyboard.registerHotkey(next, action(name)));
      if (ok) registered.set(name, next);
      // 宿主调用的失败已按方法名与错误码记下；几个热键的失败折成一条就分不出是哪个
      else log.warn('host', 'hotkey.failed', { name });
    }
    if (!disposed && !recording) {
      const failed = new Set(store.get(taken));
      if (ok) failed.delete(name);
      else failed.add(name);
      store.set(taken, failed);
    }
    return ok;
  }

  function apply(name: N): Promise<boolean> {
    const task = queue.then(() => register(name));
    queue = task.then(
      () => {},
      () => {},
    );
    return task;
  }
  const off = store.sub(hotkeyRecordingAtom, () => {
    for (const name of names) void apply(name);
  });

  return {
    taken: atom((get) => get(taken)),
    apply,
    dispose() {
      disposed = true;
      off();
      for (const name of names) {
        const key = registered.get(name);
        if (key) void release(key);
      }
    },
  };
}
