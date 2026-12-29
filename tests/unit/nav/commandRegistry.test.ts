import { describe, expect, it, vi } from 'vitest';
import {
  chordKeys,
  keyHint,
  startCommandRegistry,
  type ButtonInput,
  type InputTarget,
  type KeyInput,
} from '../../../src/nav/commandRegistry.ts';

type Listener = (event: KeyInput & ButtonInput) => void;

/** 替身目标：按事件类型与阶段记下监听，`fire` 把一个事件交给它们 */
function fakeTarget() {
  const listeners = new Map<string, Set<Listener>>();
  const slot = (type: string, capture = false) => `${type}:${capture ? 'capture' : 'bubble'}`;
  const target: InputTarget = {
    addEventListener(type: string, listener: Listener, capture?: boolean) {
      const key = slot(type, capture);
      listeners.set(key, (listeners.get(key) ?? new Set()).add(listener));
    },
    removeEventListener(type: string, listener: Listener, capture?: boolean) {
      listeners.get(slot(type, capture))?.delete(listener);
    },
  };
  function fire(type: string, init: Partial<KeyInput & ButtonInput>, capture = false) {
    const event = {
      type,
      key: '',
      button: 0,
      altKey: false,
      ctrlKey: false,
      shiftKey: false,
      metaKey: false,
      isComposing: false,
      defaultPrevented: false,
      ...init,
      preventDefault() {
        event.defaultPrevented = true;
      },
    };
    for (const listener of listeners.get(slot(type, capture)) ?? []) listener(event);
    return event;
  }
  const count = () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0);
  return { target, fire, count };
}

function key(value: string, init: Partial<KeyInput> = {}): KeyInput {
  return {
    key: value,
    altKey: false,
    ctrlKey: false,
    shiftKey: false,
    metaKey: false,
    isComposing: false,
    defaultPrevented: false,
    preventDefault() {},
    ...init,
  };
}

describe('startCommandRegistry', () => {
  it('浮层开着时 Esc 交给浮层，页面里获焦的输入框收不到；浮层关了才轮到它', () => {
    const commands = startCommandRegistry(null);
    let menuOpen = true;
    const closeMenu = vi.fn(() => {
      menuOpen = false;
    });
    const clearFilter = vi.fn();
    commands.register({
      id: 'filter.clear',
      layer: 'input',
      keys: [{ key: 'Escape' }],
      run: clearFilter,
    });
    commands.register({
      id: 'menu.close',
      layer: 'overlay',
      keys: [{ key: 'Escape' }],
      enabled: () => menuOpen,
      run: closeMenu,
    });

    expect(commands.dispatchKey(key('Escape'))).toBe('menu.close');
    expect(clearFilter).not.toHaveBeenCalled();
    expect(commands.dispatchKey(key('Escape'))).toBe('filter.clear');
    expect(closeMenu).toHaveBeenCalledTimes(1);
  });

  it('部件取消选区的 Esc 等浮层关闭与输入框退出后才执行', () => {
    const commands = startCommandRegistry(null);
    let overlay = true;
    let input = true;
    let selected = true;
    commands.register({
      id: 'selection.clear',
      layer: 'widget',
      keys: [{ key: 'Escape' }],
      enabled: () => selected,
      run: () => {
        selected = false;
      },
    });
    commands.register({
      id: 'input.close',
      layer: 'input',
      keys: [{ key: 'Escape' }],
      enabled: () => input,
      run: () => {
        input = false;
      },
    });
    commands.register({
      id: 'overlay.close',
      layer: 'overlay',
      keys: [{ key: 'Escape' }],
      enabled: () => overlay,
      run: () => {
        overlay = false;
      },
    });
    expect(commands.dispatchKey(key('Escape'))).toBe('overlay.close');
    expect(selected).toBe(true);
    expect(commands.dispatchKey(key('Escape'))).toBe('input.close');
    expect(selected).toBe(true);
    expect(commands.dispatchKey(key('Escape'))).toBe('selection.clear');
    expect(selected).toBe(false);
    expect(commands.dispatchKey(key('Escape'))).toBeNull();
  });

  it('当前地点与全局层不许认领 Esc', () => {
    const commands = startCommandRegistry(null);
    for (const layer of ['place', 'global'] as const) {
      expect(() =>
        commands.register({ id: `x.${layer}`, layer, keys: [{ key: 'escape' }], run: () => {} }),
      ).toThrow(/Esc/);
    }
    expect(commands.list()).toEqual([]);
  });

  it('高层先问；同一层后登记的先问；不可用的不认领，往下一层走', () => {
    const commands = startCommandRegistry(null);
    const run = vi.fn();
    let gridFocused = false;
    commands.register({
      id: 'nav.back',
      layer: 'global',
      keys: [{ key: 'ArrowLeft', alt: true }],
      run,
    });
    commands.register({
      id: 'columns.left',
      layer: 'widget',
      keys: [{ key: 'ArrowLeft', alt: true }],
      enabled: () => gridFocused,
      run,
    });
    expect(commands.dispatchKey(key('ArrowLeft', { altKey: true }))).toBe('nav.back');
    gridFocused = true;
    expect(commands.dispatchKey(key('ArrowLeft', { altKey: true }))).toBe('columns.left');

    commands.register({ id: 'first', layer: 'overlay', keys: [{ key: 'Enter' }], run });
    commands.register({ id: 'second', layer: 'overlay', keys: [{ key: 'Enter' }], run });
    expect(commands.dispatchKey(key('Enter'))).toBe('second');
  });

  it('修饰键要完全对上；字母不分大小写', () => {
    const commands = startCommandRegistry(null);
    commands.register({
      id: 'nav.back',
      layer: 'global',
      keys: [{ key: 'ArrowLeft', alt: true }],
      run: () => {},
    });
    commands.register({
      id: 'search',
      layer: 'global',
      keys: [{ key: 'f', ctrl: true }],
      run: () => {},
    });
    expect(commands.dispatchKey(key('ArrowLeft'))).toBeNull();
    expect(commands.dispatchKey(key('ArrowLeft', { altKey: true, shiftKey: true }))).toBeNull();
    expect(commands.dispatchKey(key('F', { ctrlKey: true }))).toBe('search');
  });

  it('元素自己处理过的键与输入法组字中的键都不接手', () => {
    const commands = startCommandRegistry(null);
    const run = vi.fn();
    commands.register({ id: 'close', layer: 'overlay', keys: [{ key: 'Escape' }], run });
    expect(commands.dispatchKey(key('Escape', { defaultPrevented: true }))).toBeNull();
    expect(commands.dispatchKey(key('Escape', { isComposing: true }))).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  it('同一个 id 再登记顶替旧的；注销后不再认领', () => {
    const commands = startCommandRegistry(null);
    const older = vi.fn();
    const newer = vi.fn();
    commands.register({ id: 'play', layer: 'place', keys: [{ key: 'Enter' }], run: older });
    const unregister = commands.register({
      id: 'play',
      layer: 'place',
      keys: [{ key: 'Enter' }],
      run: newer,
    });
    commands.dispatchKey(key('Enter'));
    expect(older).not.toHaveBeenCalled();
    expect(newer).toHaveBeenCalledTimes(1);
    expect(commands.list()).toHaveLength(1);
    unregister();
    expect(commands.dispatchKey(key('Enter'))).toBeNull();
  });

  it('按键分派时 enabled 拿到这次按键，鼠标键分派时拿不到', () => {
    const commands = startCommandRegistry(null);
    const seen: (boolean | undefined)[] = [];
    commands.register({
      id: 'probe',
      layer: 'global',
      keys: [{ key: ' ' }],
      buttons: [3],
      enabled: (input) => {
        seen.push(input?.repeat);
        return true;
      },
      run() {},
    });
    commands.dispatchKey(key(' ', { repeat: true }));
    commands.dispatchButton({
      type: 'mouseup',
      button: 3,
      defaultPrevented: false,
      preventDefault() {},
    });
    expect(seen).toEqual([true, undefined]);
  });

  it('按键分派时 run 拿到这次按键，一条命令认领几个键时靠它分辨；鼠标键分派时拿不到', () => {
    const commands = startCommandRegistry(null);
    const seen: (string | undefined)[] = [];
    commands.register({
      id: 'digits',
      layer: 'place',
      keys: [{ key: '1' }, { key: '2' }],
      buttons: [3],
      run: (input) => seen.push(input?.key),
    });
    commands.dispatchKey(key('2'));
    commands.dispatchKey(key('1'));
    commands.dispatchButton({
      type: 'mouseup',
      button: 3,
      defaultPrevented: false,
      preventDefault() {},
    });
    expect(seen).toEqual(['2', '1', undefined]);
  });

  describe('挂在目标上', () => {
    it('键盘在冒泡阶段接手，接手了才拦缺省', () => {
      const { target, fire } = fakeTarget();
      const commands = startCommandRegistry(target);
      commands.register({
        id: 'nav.back',
        layer: 'global',
        keys: [{ key: 'ArrowLeft', alt: true }],
        run: () => {},
      });
      expect(fire('keydown', { key: 'ArrowLeft', altKey: true }).defaultPrevented).toBe(true);
      expect(fire('keydown', { key: 'ArrowRight', altKey: true }).defaultPrevented).toBe(false);
    });

    it('页内查找的几个键没有命令认领也拦缺省，WebView2 不弹出自带的查找条', () => {
      const { target, fire } = fakeTarget();
      startCommandRegistry(target);
      const prevented = (init: Partial<KeyInput>) => fire('keydown', init).defaultPrevented;
      expect(prevented({ key: 'f', ctrlKey: true })).toBe(true);
      expect(prevented({ key: 'g', ctrlKey: true })).toBe(true);
      expect(prevented({ key: 'G', ctrlKey: true, shiftKey: true })).toBe(true);
      expect(prevented({ key: 'F3' })).toBe(true);
      expect(prevented({ key: 'F3', shiftKey: true })).toBe(true);
      expect(prevented({ key: 'g' })).toBe(false);
      expect(prevented({ key: 'h', ctrlKey: true })).toBe(false);
    });

    it('声明过的鼠标键在按下、松开、辅助点击三处都拦缺省，只在松开时执行；不可用时照样拦', () => {
      const { target, fire } = fakeTarget();
      const commands = startCommandRegistry(target);
      const run = vi.fn();
      let enabled = true;
      commands.register({
        id: 'nav.back',
        layer: 'global',
        buttons: [3],
        enabled: () => enabled,
        run,
      });

      for (const type of ['mousedown', 'mouseup', 'auxclick']) {
        expect(fire(type, { button: 3 }, true).defaultPrevented).toBe(true);
      }
      expect(run).toHaveBeenCalledTimes(1);

      enabled = false;
      expect(fire('mouseup', { button: 3 }, true).defaultPrevented).toBe(true);
      expect(run).toHaveBeenCalledTimes(1);
      // 没人声明的键（右键）不碰
      expect(fire('mouseup', { button: 2 }, true).defaultPrevented).toBe(false);
    });

    it('early 命令在捕获阶段接手并拦下缺省，冒泡阶段不再重复；没声明的只在冒泡阶段接手', () => {
      const { target, fire } = fakeTarget();
      const commands = startCommandRegistry(target);
      const cancel = vi.fn();
      const reset = vi.fn();
      let dragging = false;
      commands.register({
        id: 'seek.cancel',
        layer: 'gesture',
        early: true,
        keys: [{ key: 'Escape' }],
        enabled: () => dragging,
        run: cancel,
      });
      commands.register({
        id: 'coverflow.reset',
        layer: 'gesture',
        keys: [{ key: 'Escape' }],
        run: reset,
      });

      // 没在拖动：捕获阶段不认领，也不拦缺省
      expect(fire('keydown', { key: 'Escape' }, true).defaultPrevented).toBe(false);
      expect(cancel).not.toHaveBeenCalled();
      expect(reset).not.toHaveBeenCalled();

      dragging = true;
      expect(fire('keydown', { key: 'Escape' }, true).defaultPrevented).toBe(true);
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(reset).not.toHaveBeenCalled();
      // 同一下 Esc 到冒泡阶段时缺省已被拦
      fire('keydown', { key: 'Escape', defaultPrevented: true });
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(reset).not.toHaveBeenCalled();

      // 没声明 early 的 gesture 命令照旧在冒泡阶段接手
      dragging = false;
      fire('keydown', { key: 'Escape' });
      expect(reset).toHaveBeenCalledTimes(1);
    });

    it('没有被提前处理的 Esc 在捕获阶段先通知一声，按键照常往下传', () => {
      const { target, fire } = fakeTarget();
      const onEscape = vi.fn();
      const commands = startCommandRegistry(target, onEscape);
      let dragging = true;
      commands.register({
        id: 'seek.cancel',
        layer: 'gesture',
        early: true,
        keys: [{ key: 'Escape' }],
        enabled: () => dragging,
        run: vi.fn(),
      });
      fire('keydown', { key: 'Escape' }, true);
      expect(onEscape).not.toHaveBeenCalled();
      dragging = false;
      fire('keydown', { key: 'Enter' }, true);
      expect(onEscape).not.toHaveBeenCalled();
      expect(fire('keydown', { key: 'Escape' }, true).defaultPrevented).toBe(false);
      expect(onEscape).toHaveBeenCalledTimes(1);
    });

    it('early 只许 gesture 层用', () => {
      const commands = startCommandRegistry(null);
      expect(() =>
        commands.register({
          id: 'menu.close',
          layer: 'overlay',
          early: true,
          keys: [{ key: 'Escape' }],
          run: () => {},
        }),
      ).toThrow('early 只给拖动进行中的 gesture 层');
    });

    it('登记与注销之后各通知一次，取消订阅后不再通知', () => {
      const commands = startCommandRegistry(null);
      const changed = vi.fn();
      const unsubscribe = commands.subscribe(changed);
      const off = commands.register({ id: 'a', layer: 'global', run: () => {} });
      expect(changed).toHaveBeenCalledTimes(1);
      off();
      expect(changed).toHaveBeenCalledTimes(2);
      unsubscribe();
      commands.register({ id: 'b', layer: 'global', run: () => {} });
      expect(changed).toHaveBeenCalledTimes(2);
    });

    it('释放后摘掉全部监听', () => {
      const { target, count } = fakeTarget();
      const commands = startCommandRegistry(target);
      expect(count()).toBe(5);
      commands.dispose();
      expect(count()).toBe(0);
    });
  });
});

describe('chordKeys', () => {
  it('修饰键在前，方向键写成箭头', () => {
    expect(chordKeys({ key: 'ArrowLeft', alt: true })).toEqual(['Alt', '←']);
    expect(chordKeys({ key: 'ArrowDown', alt: true, shift: true })).toEqual(['Alt', 'Shift', '↓']);
  });

  it('单个字母写成大写，空格与 Esc 写成键帽上的字，功能键原样', () => {
    expect(chordKeys({ key: 'f', ctrl: true })).toEqual(['Ctrl', 'F']);
    expect(chordKeys({ key: ' ' })).toEqual(['Space']);
    expect(chordKeys({ key: 'Escape' })).toEqual(['Esc']);
    expect(chordKeys({ key: 'F2' })).toEqual(['F2']);
    expect(chordKeys({ key: 'p', ctrl: true, shift: true, meta: true })).toEqual([
      'Ctrl',
      'Shift',
      'Win',
      'P',
    ]);
  });
});

describe('keyHint', () => {
  it('菜单项右侧写第一个按法，键帽之间用「+」连接；没有按法时不写', () => {
    expect(
      keyHint([
        { key: 'y', ctrl: true },
        { key: 'Z', ctrl: true, shift: true },
      ]),
    ).toBe('Ctrl+Y');
    expect(keyHint([{ key: 'f' }])).toBe('F');
    expect(keyHint([])).toBeUndefined();
  });
});
