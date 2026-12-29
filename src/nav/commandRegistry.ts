import { serviceKey } from '../kit/serviceKey.ts'; /**
 * 命令登记处。按键与鼠标侧键按层分派，同一次输入最多由一条命令处理
 *
 * 层从高到低依次为：拖动或滑块操作、浮层、获得焦点的输入框、获得焦点的列表部件、当前地点、全局。
 * 输入交给认领它的命令中层级最高的一条，同层中后登记的优先。命令不可用时不认领，输入继续交给下一层。
 * 元素自身已处理的输入（`defaultPrevented`）不再分派，例如 Fluent 的菜单、弹出层与对话框自行处理的 Esc，
 * 以及列头上用于换位的 Alt+←，因此不会触发全局的后退
 *
 * Esc 用于取消拖动、关闭浮层、清空或退出输入框，以及退出获得焦点的部件的选择模式。
 * 返回只由后退命令处理，因此当前地点与全局层的命令不能使用 Esc，登记时会抛出错误
 */
export type CommandLayer = 'gesture' | 'overlay' | 'input' | 'widget' | 'place' | 'global';

export const COMMAND_LAYERS: readonly CommandLayer[] = [
  'gesture',
  'overlay',
  'input',
  'widget',
  'place',
  'global',
];

const ESCAPE_LAYERS: ReadonlySet<CommandLayer> = new Set(['gesture', 'overlay', 'input', 'widget']);

/** 一个按键组合。未指定的修饰键必须处于松开状态，因此 Alt+← 与 ← 是两个不同的组合 */
export interface KeyChord {
  readonly key: string;
  readonly alt?: boolean;
  readonly ctrl?: boolean;
  readonly shift?: boolean;
  readonly meta?: boolean;
}

/** `KeyboardEvent.key` 的值与键帽文字不同的按键 */
const KEY_NAMES: Readonly<Record<string, string>> = {
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ' ': 'Space',
  Escape: 'Esc',
};

/** 将按键组合拆分为键帽文字，修饰键在前。按键名称不翻译，单个字母转为大写 */
export function chordKeys(chord: KeyChord): string[] {
  const keys: string[] = [];
  if (chord.ctrl) keys.push('Ctrl');
  if (chord.alt) keys.push('Alt');
  if (chord.shift) keys.push('Shift');
  if (chord.meta) keys.push('Win');
  const name = KEY_NAMES[chord.key] ?? chord.key;
  keys.push(name.length === 1 ? name.toUpperCase() : name);
  return keys;
}

/** 菜单项右侧显示的快捷键：命令的第一个按键组合，键帽文字以「+」连接，格式与设置中的快捷键一览相同 */
export function keyHint(chords: readonly KeyChord[]): string | undefined {
  const [first] = chords;
  return first ? chordKeys(first).join('+') : undefined;
}

export interface CommandSpec {
  /** 全局唯一的标识。重复登记相同的 id 会替换原有命令 */
  readonly id: string;
  readonly layer: CommandLayer;
  readonly keys?: readonly KeyChord[];
  /** `MouseEvent.button` 的值，3 为鼠标后退键，4 为前进键 */
  readonly buttons?: readonly number[];
  /** 命令当前是否可用，缺省始终可用。不可用的命令不认领输入。由按键触发时传入该按键，由鼠标键触发时省略 */
  enabled?(input?: KeyInput): boolean;
  /**
   * 在捕获阶段提前处理按键，只能用于 gesture 层，例如取消进行中的拖动。
   * 进度条的预览画在 Fluent 的提示里，后者在 document 的捕获阶段处理 Esc 并阻止默认行为，冒泡阶段的分派不会收到这次按键
   */
  readonly early?: boolean;
  /** 由按键触发时传入该按键，供认领多个按键的命令区分。由鼠标键触发时省略 */
  run(input?: KeyInput): void;
}

/** 分派按键所需的成员，与浏览器的 `KeyboardEvent` 兼容 */
export interface KeyInput {
  readonly key: string;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
  /** 输入法是否正在组字。组字期间的按键由输入法处理，不分派给命令 */
  readonly isComposing: boolean;
  /** 是否为按住按键产生的自动重复，省略时视为否 */
  readonly repeat?: boolean;
  readonly defaultPrevented: boolean;
  preventDefault(): void;
}

/** 分派鼠标键所需的成员，与浏览器的 `MouseEvent` 兼容 */
export interface ButtonInput {
  readonly type: string;
  readonly button: number;
  readonly defaultPrevented: boolean;
  preventDefault(): void;
}

const BUTTON_EVENTS = ['mousedown', 'mouseup', 'auxclick'] as const;
type ButtonEventType = (typeof BUTTON_EVENTS)[number];

/** 注册监听的对象，在页面中为 `window` */
export interface InputTarget {
  addEventListener(type: 'keydown', listener: (event: KeyInput) => void, capture?: boolean): void;
  addEventListener(
    type: ButtonEventType,
    listener: (event: ButtonInput) => void,
    capture: boolean,
  ): void;
  removeEventListener(
    type: 'keydown',
    listener: (event: KeyInput) => void,
    capture?: boolean,
  ): void;
  removeEventListener(
    type: ButtonEventType,
    listener: (event: ButtonInput) => void,
    capture: boolean,
  ): void;
}

export interface CommandRegistry {
  /** 登记一条命令，返回注销函数。组件应在卸载时调用注销函数 */
  register(spec: CommandSpec): () => void;
  /** 执行认领该按键的命令并返回其 id。没有命令认领时返回 `null`，此时调用方不应阻止默认行为 */
  dispatchKey(input: KeyInput): string | null;
  dispatchButton(input: ButtonInput): string | null;
  /** 当前已登记的命令，按登记顺序排列。命令随所属的页面或部件挂载而登记，因此不包含尚未挂载的部分，不能用于列出全部快捷键 */
  list(): readonly CommandSpec[];
  /** 命令登记或注销后通知，不附带内容。当前的命令通过 `list()` 获取 */
  subscribe(listener: () => void): () => void;
  /** 移除在目标上注册的监听，此后不再分派输入。已登记的命令保留 */
  dispose(): void;
}

/**
 * WebView2 用于页内查找的按键。宿主启用开发者工具时，浏览器快捷键保持启用，不阻止默认行为就会显示 WebView2 的查找栏。
 * 主题不使用页内查找，因此无论是否有命令认领，都阻止默认行为
 */
const BROWSER_FIND_KEYS: readonly KeyChord[] = [
  { key: 'f', ctrl: true },
  { key: 'g', ctrl: true },
  { key: 'g', ctrl: true, shift: true },
  { key: 'F3' },
  { key: 'F3', shift: true },
];

export function sameChord(
  chord: KeyChord,
  input: Pick<KeyInput, 'key' | 'altKey' | 'ctrlKey' | 'shiftKey' | 'metaKey'>,
): boolean {
  return (
    chord.key.toLowerCase() === input.key.toLowerCase() &&
    (chord.alt ?? false) === input.altKey &&
    (chord.ctrl ?? false) === input.ctrlKey &&
    (chord.shift ?? false) === input.shiftKey &&
    (chord.meta ?? false) === input.metaKey
  );
}

/**
 * 创建命令登记处并在目标上注册监听，整个页面应只创建一个。
 * 按键在冒泡阶段分派，元素自身已处理（阻止默认行为或冒泡）的按键不会分派。声明了 `early` 的命令在捕获阶段提前处理。
 * `target` 为 null 时不注册监听，只能直接调用 `dispatchKey` 与 `dispatchButton`。
 * `onEscape` 在捕获阶段收到没有被提前处理的 Esc 时调用，用于收起不应占用这次按键的内容，按键随后照常传递
 */
export function startCommandRegistry(
  target: InputTarget | null,
  onEscape?: () => void,
): CommandRegistry {
  let commands: CommandSpec[] = [];
  const listeners = new Set<() => void>();
  const changed = () => listeners.forEach((listener) => listener());

  function pick(claims: (spec: CommandSpec) => boolean, key?: KeyInput): CommandSpec | null {
    for (const layer of COMMAND_LAYERS) {
      for (let i = commands.length - 1; i >= 0; i -= 1) {
        const spec = commands[i];
        if (!spec || spec.layer !== layer || !claims(spec)) continue;
        if (spec.enabled && !spec.enabled(key)) continue;
        return spec;
      }
    }
    return null;
  }

  function runPicked(spec: CommandSpec | null, key?: KeyInput): string | null {
    if (!spec) return null;
    spec.run(key);
    return spec.id;
  }

  const claimsButton = (button: number) =>
    commands.some((spec) => spec.buttons?.includes(button) ?? false);

  const registry: CommandRegistry = {
    register(spec) {
      const escape = spec.keys?.some((chord) => chord.key.toLowerCase() === 'escape') ?? false;
      if (escape && !ESCAPE_LAYERS.has(spec.layer)) {
        throw new Error(`命令 ${spec.id}：Esc 只用于取消交互，当前地点与全局层不接手`);
      }
      if (spec.early && spec.layer !== 'gesture') {
        throw new Error(`命令 ${spec.id}：early 只给拖动进行中的 gesture 层`);
      }
      commands = [...commands.filter((existing) => existing.id !== spec.id), spec];
      changed();
      return () => {
        commands = commands.filter((existing) => existing !== spec);
        changed();
      };
    },
    dispatchKey(input) {
      if (input.defaultPrevented || input.isComposing) return null;
      return runPicked(
        pick((spec) => spec.keys?.some((chord) => sameChord(chord, input)) ?? false, input),
        input,
      );
    },
    dispatchButton(input) {
      if (input.defaultPrevented) return null;
      return runPicked(pick((spec) => spec.buttons?.includes(input.button) ?? false));
    },
    list: () => commands,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    dispose() {
      if (!target) return;
      target.removeEventListener('keydown', onKeydown);
      target.removeEventListener('keydown', onKeydownEarly, true);
      for (const type of BUTTON_EVENTS) target.removeEventListener(type, onButton, true);
    },
  };

  function onKeydown(event: KeyInput): void {
    const claimed = registry.dispatchKey(event);
    if (claimed || BROWSER_FIND_KEYS.some((chord) => sameChord(chord, event)))
      event.preventDefault();
  }

  /** 阻止默认行为后，冒泡阶段的分派与 Fluent 的提示都会检测到 `defaultPrevented`，不会重复处理 */
  function onKeydownEarly(event: KeyInput): void {
    if (event.defaultPrevented || event.isComposing) return;
    const spec = pick(
      (candidate) =>
        (candidate.early ?? false) &&
        (candidate.keys?.some((chord) => sameChord(chord, event)) ?? false),
      event,
    );
    if (runPicked(spec, event)) event.preventDefault();
    else if (event.key === 'Escape') onEscape?.();
  }

  /**
   * 处理鼠标侧键。WebView2 默认将侧键用于页面历史的后退与前进，主题是单页应用，执行默认行为会离开主题页面。
   * 只要有命令声明了该键，无论当前是否可用，都在按下、松开与辅助点击时阻止默认行为。命令在松开时执行，与浏览器的时机一致。
   * 侧键通常没有元素自行处理，因此可以在捕获阶段拦截
   */
  function onButton(event: ButtonInput): void {
    if (!claimsButton(event.button)) return;
    if (event.type === 'mouseup') registry.dispatchButton(event);
    event.preventDefault();
  }

  if (target) {
    target.addEventListener('keydown', onKeydown);
    target.addEventListener('keydown', onKeydownEarly, true);
    for (const type of BUTTON_EVENTS) target.addEventListener(type, onButton, true);
  }
  return registry;
}

export const commandsKey = serviceKey<CommandRegistry>('commands');
