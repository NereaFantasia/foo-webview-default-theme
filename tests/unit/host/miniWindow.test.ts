import { createStore } from 'jotai/vanilla';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { miniWindowAtom, startMiniWindow, viewportHeldAtom } from '../../../src/host/miniWindow.ts';
import {
  chooseMiniPlayerOptions,
  miniCoverFormAtom,
  miniPageAtom,
  miniPanelOriginAtom,
} from '../../../src/host/miniPlayerPrefs.ts';
import {
  boxBetween,
  MINI_POSITION_STORAGE_KEY,
  readMiniPosition,
  type Edges,
  type ScreenView,
} from '../../../src/host/miniPlacement.ts';
import {
  MINI_WINDOW_STORAGE_KEY,
  readMiniWindowSnapshot,
  type MiniWindowStorage,
} from '../../../src/host/miniWindowSnapshot.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';
import { hostFailure } from '../../fixtures/hostAnswers.ts';
import { chooseMotion } from '../../../src/motion/reducedMotion.ts';

function memory(seed = '') {
  const values = new Map<string, string>();
  if (seed) values.set(MINI_WINDOW_STORAGE_KEY, seed);
  let saved = true;
  const storage: MiniWindowStorage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, next) => {
      values.set(key, next);
    },
    settled: async () => {},
    saveState: () =>
      saved ? { status: 'saved', generation: 1 } : { status: 'failed', reason: 'write-failed' },
  };
  return {
    storage,
    fail: () => {
      saved = false;
    },
    raw: () => values.get(MINI_WINDOW_STORAGE_KEY) ?? null,
  };
}

function setup(
  options: {
    maximized?: boolean;
    fullscreen?: boolean;
    ratio?: number;
    seed?: string;
    normal?: { x: number; y: number; width: number; height: number };
    /** 工作区，物理像素；给了才报窗口位置，否则窗口只改尺寸。 */
    work?: Edges;
  } = {},
) {
  const host = installFakeHost();
  const prefs = memory(options.seed);
  const normal = options.normal ?? { x: -1100, y: 90, width: 1100, height: 760 };
  let bounds = { ...normal };
  let maximized = options.maximized ?? false;
  let fullscreen = options.fullscreen ?? false;
  let pinned = false;
  let resizable = true;
  let min = { width: 800, height: 500 };
  let max = { width: 1800, height: 1200 };
  host.answer('window.getMode', {
    success: true,
    mode: 'standalone',
    panelMode: false,
    windowId: 'main',
  });
  host.answer('window.getBounds', () => ({ success: true, ...bounds }));
  host.answer('window.getState', () => ({
    success: true,
    ...bounds,
    maximized,
    fullscreen,
    alwaysOnTop: pinned,
    minimized: false,
    focused: true,
    isMaximized: maximized,
    isFullscreen: fullscreen,
    isAlwaysOnTop: pinned,
    isMinimized: false,
    isFocused: true,
  }));
  host.answer('window.getMinSize', () => ({ success: true, ...min, windowId: 'main' }));
  host.answer('window.getMaxSize', () => ({ success: true, ...max, windowId: 'main' }));
  host.answer('window.isResizable', () => ({ success: true, resizable, windowId: 'main' }));
  host.answer('window.setMinSize', (p) => {
    min = { width: Number(p['width']), height: Number(p['height']) };
    return { success: true, ...min, windowId: 'main' };
  });
  host.answer('window.setMaxSize', (p) => {
    max = { width: Number(p['width']), height: Number(p['height']) };
    return { success: true, ...max, windowId: 'main' };
  });
  host.answer('window.setBounds', (p) => {
    bounds = {
      x: Number(p['x'] ?? bounds.x),
      y: Number(p['y'] ?? bounds.y),
      width: Number(p['width'] ?? bounds.width),
      height: Number(p['height'] ?? bounds.height),
    };
    return { success: true };
  });
  host.answer('window.restore', () => {
    maximized = false;
    return { success: true };
  });
  host.answer('window.maximize', () => {
    maximized = true;
    return { success: true };
  });
  host.answer('window.setFullscreen', (p) => {
    fullscreen = p['enabled'] === true;
    return { success: true, fullscreen, windowId: 'main' };
  });
  host.answer('window.setAlwaysOnTop', (p) => {
    pinned = p['enabled'] === true;
    return { success: true };
  });
  host.answer('window.startDrag', { success: true });
  host.answer('window.center', { success: true });
  host.answer('window.setResizable', (p) => {
    resizable = p['resizable'] === true;
    return { success: true, resizable, windowId: 'main' };
  });
  const store = createStore();
  const shell = { setTitlebarHeight: vi.fn(), setMaximizeButtonRegion: vi.fn() };
  const ratio = options.ratio ?? 1;
  const work = options.work;
  const css = (edges: Edges): Edges => ({
    left: edges.left / ratio,
    top: edges.top / ratio,
    right: edges.right / ratio,
    bottom: edges.bottom / ratio,
  });
  const screen = (): ScreenView | null =>
    work
      ? {
          window: css({
            left: bounds.x,
            top: bounds.y,
            right: bounds.x + bounds.width,
            bottom: bounds.y + bounds.height,
          }),
          work: css(work),
        }
      : null;
  const mini = startMiniWindow(store, prefs.storage, shell, host.fb, {
    pixelRatio: () => ratio,
    screen,
    settleMove: async () => {},
    painted: async () => {},
    viewport: () => ({ width: 1100, height: 760 }),
    sized: async () => {},
    resized: async () => {},
    frames: (_, draw) => draw(1),
  });
  onTestFinished(() => mini.dispose());
  return {
    host,
    prefs,
    mini,
    shell,
    store,
    normal,
    state: () => store.get(miniWindowAtom),
    native: () => ({ bounds, min, max, resizable, maximized, fullscreen, pinned }),
    moveTo: (x: number, y: number) => {
      bounds = { ...bounds, x, y };
    },
  };
}

describe('主窗口迷你模式', () => {
  it('缩小前保存普通窗口，返回时恢复边界、限制与置顶，不创建其他窗口', async () => {
    const x = setup();
    await x.mini.ready;
    await x.mini.enter();
    expect(x.state()).toMatchObject({ active: true, busy: false, failure: null });
    expect(x.native().bounds).toEqual({ ...x.normal, width: 348, height: 124 });
    expect(readMiniWindowSnapshot(x.prefs.storage)?.bounds).toEqual(x.normal);
    expect(x.native().resizable).toBe(false);
    expect(x.shell.setMaximizeButtonRegion).toHaveBeenCalledWith({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    });
    await x.mini.togglePin();
    expect(x.native().pinned).toBe(true);
    await x.mini.leave();
    expect(x.state()).toMatchObject({ active: false, busy: false, failure: null });
    expect(x.native()).toEqual({
      bounds: x.normal,
      min: { width: 800, height: 500 },
      max: { width: 1800, height: 1200 },
      resizable: true,
      maximized: false,
      fullscreen: false,
      pinned: false,
    });
    expect(readMiniWindowSnapshot(x.prefs.storage)).toBeNull();
    expect(x.host.callsTo('window.createPopup')).toEqual([]);
  });

  it.each([false, true])(
    '窗口换尺寸的全程完整界面都按住原来的版式，还原后才放开（最大化 %s）',
    async (maximized) => {
      const x = setup({ maximized });
      await x.mini.ready;
      const held: boolean[] = [];
      const resize = x.host.fb.ui.setBounds.bind(x.host.fb.ui);
      const spy = vi.spyOn(x.host.fb.ui, 'setBounds').mockImplementation((next) => {
        held.push(x.store.get(viewportHeldAtom));
        return resize(next);
      });
      onTestFinished(() => spy.mockRestore());
      expect(x.store.get(viewportHeldAtom)).toBe(false);
      await x.mini.enter();
      expect(x.state()).toMatchObject({ phase: 'mini', canvas: null });
      expect(x.store.get(viewportHeldAtom)).toBe(true);
      await x.mini.leave();
      expect(x.state()).toMatchObject({ phase: 'full', canvas: null });
      expect(x.store.get(viewportHeldAtom)).toBe(false);
      expect(held.length).toBeGreaterThan(1);
      expect(held).not.toContain(false);
    },
  );

  it('各形态的尺寸乘设备像素比', async () => {
    const x = setup({ ratio: 1.5 });
    await x.mini.ready;
    await x.mini.enter();
    expect(x.native().bounds).toMatchObject({ width: 522, height: 186 });
    await x.mini.setForm('framed');
    expect(x.native().bounds).toMatchObject({ width: 432, height: 606 });
    await x.mini.setForm('bleed');
    expect(x.native().bounds).toMatchObject({ width: 450, height: 450 });
    expect(x.state().form).toBe('bleed');
  });

  it('记住上次用的封面态，收起与重新启动都不丢', async () => {
    const x = setup();
    await x.mini.ready;
    expect(x.store.get(miniCoverFormAtom)).toBe('framed');
    await x.mini.enter();
    await x.mini.setForm('bleed');
    await x.mini.setForm('compact');
    expect(x.store.get(miniCoverFormAtom)).toBe('bleed');
    const store = createStore();
    const again = startMiniWindow(store, x.prefs.storage, x.shell, x.host.fb);
    onTestFinished(() => again.dispose());
    expect(store.get(miniCoverFormAtom)).toBe('bleed');
  });

  it('记住从哪种形态展开歌词与队列，重新启动也不丢', async () => {
    const x = setup();
    await x.mini.ready;
    await x.mini.enter();
    expect(x.store.get(miniPanelOriginAtom)).toBe('compact');
    await x.mini.setForm('bleed');
    await x.mini.setForm('panel');
    expect(x.store.get(miniPanelOriginAtom)).toBe('bleed');
    const store = createStore();
    const again = startMiniWindow(store, x.prefs.storage, x.shell, x.host.fb);
    onTestFinished(() => again.dispose());
    expect(store.get(miniPanelOriginAtom)).toBe('bleed');
    await x.mini.setForm('compact');
    await x.mini.setForm('panel');
    expect(x.store.get(miniPanelOriginAtom)).toBe('compact');
  });

  it('记住展开后上次看的一页，展开不改变上次用的封面态', async () => {
    const x = setup();
    await x.mini.ready;
    await x.mini.enter();
    await x.mini.setForm('bleed');
    x.mini.setPage('queue');
    await x.mini.setForm('panel');
    expect(x.native().bounds).toMatchObject({ width: 348, height: 480 });
    const store = createStore();
    const again = startMiniWindow(store, x.prefs.storage, x.shell, x.host.fb);
    onTestFinished(() => again.dispose());
    expect(store.get(miniPageAtom)).toBe('queue');
    expect(store.get(miniCoverFormAtom)).toBe('bleed');
  });

  it('缺省回到上次使用的形态，重新启动后也是', async () => {
    const x = setup();
    await x.mini.ready;
    await x.mini.enter();
    expect(x.state().form).toBe('compact');
    await x.mini.setForm('panel');
    await x.mini.leave();
    const store = createStore();
    const again = startMiniWindow(store, x.prefs.storage, x.shell, x.host.fb, {
      pixelRatio: () => 1,
      screen: () => null,
      settleMove: async () => {},
      painted: async () => {},
      viewport: () => ({ width: 1100, height: 760 }),
      sized: async () => {},
      resized: async () => {},
      frames: (_, draw) => draw(1),
    });
    onTestFinished(() => again.dispose());
    await again.ready;
    await again.enter();
    expect(store.get(miniWindowAtom).form).toBe('panel');
    expect(x.native().bounds).toMatchObject({ width: 348, height: 480 });
  });

  it('指定了打开时的形态就用它，封面取上次用的一种', async () => {
    const x = setup();
    await x.mini.ready;
    await x.mini.enter();
    await x.mini.setForm('bleed');
    await x.mini.setForm('compact');
    await x.mini.leave();
    chooseMiniPlayerOptions(x.store, { start: 'cover' }, null);
    await x.mini.enter();
    expect(x.state().form).toBe('bleed');
    expect(x.native().bounds).toMatchObject({ width: 300, height: 300 });
  });

  it('打开时置顶，返回后恢复原来的状态', async () => {
    const x = setup();
    await x.mini.ready;
    chooseMiniPlayerOptions(x.store, { pin: true }, null);
    await x.mini.enter();
    expect(x.native().pinned).toBe(true);
    expect(x.state().pinned).toBe(true);
    await x.mini.leave();
    expect(x.native().pinned).toBe(false);
  });

  it('只在迷你模式里经宿主拖动窗口', async () => {
    const x = setup();
    await x.mini.ready;
    x.mini.drag();
    expect(x.host.callsTo('window.startDrag')).toHaveLength(0);
    await x.mini.enter();
    x.mini.drag();
    await vi.waitFor(() => expect(x.host.callsTo('window.startDrag')).toHaveLength(1));
  });

  it('最大化与全屏进入，返回时恢复原窗口模式', async () => {
    const x = setup({ maximized: true, fullscreen: true });
    await x.mini.ready;
    await x.mini.enter();
    expect(x.native()).toMatchObject({ maximized: false, fullscreen: false });
    await x.mini.leave();
    expect(x.native()).toMatchObject({ maximized: true, fullscreen: true, bounds: x.normal });
  });

  it('恢复记录未能落盘时不改变宿主窗口', async () => {
    const x = setup();
    await x.mini.ready;
    x.prefs.fail();
    await x.mini.enter();
    expect(x.state()).toMatchObject({ active: false, busy: false, failure: 'save' });
    expect(x.native().bounds).toEqual(x.normal);
    expect(x.host.callsTo('window.setBounds')).toEqual([]);
  });

  it('进入时宿主拒绝缩放，回退完整窗口并保留错误', async () => {
    const x = setup();
    await x.mini.ready;
    const original = x.host.answer;
    let first = true;
    original.call(x.host, 'window.setBounds', () => {
      if (first) {
        first = false;
        return hostFailure('OPERATION_FAILED');
      }
      return { success: true };
    });
    await x.mini.enter();
    expect(x.state()).toMatchObject({ active: false, busy: false, failure: 'enter' });
    expect(x.native()).toMatchObject({ resizable: true, min: { width: 800, height: 500 } });
  });

  it('返回失败时保留恢复记录，下一次返回可以继续恢复', async () => {
    const x = setup();
    await x.mini.ready;
    await x.mini.enter();
    x.host.answer('window.restore', hostFailure('OPERATION_FAILED'));
    await x.mini.leave();
    expect(x.state()).toMatchObject({ active: true, busy: false, failure: 'restore' });
    expect(readMiniWindowSnapshot(x.prefs.storage)).not.toBeNull();
    x.host.answer('window.restore', { success: true });
    await x.mini.leave();
    expect(x.state().active).toBe(false);
    expect(x.native().bounds).toEqual(x.normal);
  });

  it('页面重新启动时先恢复记录中的完整窗口', async () => {
    const x = setup({
      seed: JSON.stringify({
        bounds: { x: 35, y: 45, width: 1000, height: 720 },
        min: { width: 700, height: 400 },
        max: { width: 0, height: 0 },
        pinned: true,
        maximized: false,
        fullscreen: false,
        resizable: true,
      }),
    });
    expect(x.state()).toMatchObject({ active: true, busy: true });
    await x.mini.ready;
    expect(x.state()).toMatchObject({ active: false, failure: null });
    expect(x.native()).toMatchObject({
      bounds: { x: 35, y: 45, width: 1000, height: 720 },
      pinned: true,
    });
  });

  it('连续点击不会交错修改窗口，释放后不继续下发步骤', async () => {
    const x = setup();
    await x.mini.ready;
    const held = x.host.hold('window.getBounds');
    const entering = x.mini.enter();
    await vi.waitFor(() => expect(held.pending.length).toBe(1));
    await x.mini.enter();
    await x.mini.setForm('framed');
    expect(x.host.callsTo('window.getMode')).toHaveLength(1);
    x.mini.dispose();
    held.respond(0, { success: true, ...x.normal });
    await entering;
    expect(x.host.callsTo('window.setBounds')).toEqual([]);
  });

  it('靠下靠右时贴着右下角伸缩：展开往上、往左长，收起回到原处', async () => {
    const work = { left: 0, top: 0, right: 1920, bottom: 1040 };
    const x = setup({ work, normal: { x: 900, y: 300, width: 1000, height: 700 } });
    await x.mini.ready;
    await x.mini.enter();
    expect(x.native().bounds).toEqual({ x: 1552, y: 876, width: 348, height: 124 });
    await x.mini.setForm('framed');
    expect(x.native().bounds).toEqual({ x: 1612, y: 596, width: 288, height: 404 });
    await x.mini.setForm('compact');
    expect(x.native().bounds).toEqual({ x: 1552, y: 876, width: 348, height: 124 });
  });

  it('靠上靠左时贴着左上角伸缩，展开往下长', async () => {
    const work = { left: 0, top: 0, right: 1920, bottom: 1040 };
    const x = setup({ work, normal: { x: 0, y: 0, width: 1200, height: 800 } });
    await x.mini.ready;
    await x.mini.enter();
    expect(x.native().bounds).toEqual({ x: 0, y: 0, width: 348, height: 124 });
    await x.mini.setForm('framed');
    expect(x.native().bounds).toEqual({ x: 0, y: 0, width: 288, height: 404 });
  });

  it.each([
    ['靠上时上边不动', { x: 0, y: 0, width: 1200, height: 800 }, 'top'],
    ['靠下时下边不动', { x: 900, y: 300, width: 1000, height: 700 }, 'bottom'],
  ] as const)('换形态途中逐帧改尺寸：%s', async (_, normal, edge) => {
    const work = { left: 0, top: 0, right: 1920, bottom: 1040 };
    const x = setup({ work, normal });
    await x.mini.ready;
    await x.mini.enter();
    const changes = new Set<unknown>();
    onTestFinished(x.store.sub(miniWindowAtom, () => changes.add(x.state().change)));
    await x.mini.setForm('panel');
    expect([...changes]).toContainEqual({ from: 'compact', to: 'panel', edge, gradual: true });
    expect(x.state()).toMatchObject({ form: 'panel', change: null, busy: false });
  });

  it('减弱动效时一步改好尺寸', async () => {
    const work = { left: 0, top: 0, right: 1920, bottom: 1040 };
    const x = setup({ work });
    chooseMotion(x.store, 'reduce', null);
    await x.mini.ready;
    await x.mini.enter();
    const changes = new Set<unknown>();
    onTestFinished(x.store.sub(miniWindowAtom, () => changes.add(x.state().change)));
    await x.mini.setForm('panel');
    expect([...changes]).toContainEqual(expect.objectContaining({ gradual: false }));
    expect(x.native().bounds).toMatchObject({ width: 348, height: 480 });
  });

  it('离开与拖完时记下贴着的那一角，下次进入按那一角放回', async () => {
    const work = { left: 0, top: 0, right: 1920, bottom: 1040 };
    const x = setup({ work, normal: { x: 100, y: 100, width: 1000, height: 700 } });
    await x.mini.ready;
    await x.mini.enter();
    x.moveTo(1560, 880);
    x.mini.drag();
    await vi.waitFor(() =>
      expect(readMiniPosition(x.prefs.storage)).toEqual({
        corner: { vertical: 'bottom', horizontal: 'right' },
        x: 1908,
        y: 1004,
      }),
    );
    await x.mini.setForm('framed');
    await x.mini.leave();
    expect(readMiniPosition(x.prefs.storage)).toEqual({
      corner: { vertical: 'bottom', horizontal: 'right' },
      x: 1908,
      y: 1004,
    });
    expect(x.native().bounds).toEqual({ x: 100, y: 100, width: 1000, height: 700 });
    await x.mini.enter();
    expect(x.native().bounds).toEqual({ x: 1620, y: 600, width: 288, height: 404 });
  });

  it('记住的位置已不在任何屏幕上时交给宿主居中', async () => {
    const work = { left: 0, top: 0, right: 1920, bottom: 1040 };
    const x = setup({ work, normal: { x: 100, y: 100, width: 1000, height: 700 } });
    x.prefs.storage.setItem(
      MINI_POSITION_STORAGE_KEY,
      JSON.stringify({ corner: { vertical: 'top', horizontal: 'left' }, x: 4000, y: 200 }),
    );
    await x.mini.ready;
    await x.mini.enter();
    expect(x.native().bounds).toMatchObject({ x: 4000, y: 200 });
    expect(x.host.callsTo('window.center')).toHaveLength(1);
  });

  it('记住的位置越出工作区一部分时推回来', async () => {
    const work = { left: 0, top: 0, right: 1920, bottom: 1040 };
    const x = setup({ work, normal: { x: 100, y: 100, width: 1000, height: 700 } });
    x.prefs.storage.setItem(
      MINI_POSITION_STORAGE_KEY,
      JSON.stringify({ corner: { vertical: 'bottom', horizontal: 'right' }, x: 2000, y: 1100 }),
    );
    await x.mini.ready;
    await x.mini.enter();
    expect(x.native().bounds).toEqual({ x: 1572, y: 916, width: 348, height: 124 });
    expect(x.host.callsTo('window.center')).toEqual([]);
  });

  it('面板模式不发窗口修改命令', async () => {
    const x = setup();
    await x.mini.ready;
    x.host.answer('window.getMode', {
      success: true,
      mode: 'dui',
      panelMode: true,
      windowId: 'panel',
    });
    await x.mini.enter();
    expect(x.state()).toMatchObject({ active: false, failure: 'enter' });
    expect(x.host.callsTo('window.setBounds')).toEqual([]);
  });
});

describe('逐帧改窗口尺寸', () => {
  it('四条边各自取整，贴着角的两条边全程不动', () => {
    const from = { x: 900, y: 300, width: 1000, height: 700 };
    const to = { x: 1552, y: 876, width: 348, height: 124 };
    for (let step = 0; step <= 60; step += 1) {
      const box = boxBetween(from, to, step / 60);
      expect([box.x + box.width, box.y + box.height]).toEqual([1900, 1000]);
    }
    expect(boxBetween(from, to, 0)).toEqual(from);
    expect(boxBetween(from, to, 1)).toEqual(to);
  });
});

describe('窗口恢复记录', () => {
  it.each(['bad json', 'null', '{"bounds":{"width":-1}}', '{"bounds":{"width":"420"}}'])(
    '拒绝无效记录 %s',
    (raw) => {
      expect(readMiniWindowSnapshot(memory(raw).storage)).toBeNull();
    },
  );
  it('使用独立偏好键，不覆盖宿主或完整界面的现有存档', () => {
    expect(MINI_WINDOW_STORAGE_KEY).toBe('default-theme.mini-window.v1');
  });
});

describe('迷你窗口位置记录', () => {
  it.each([
    'bad json',
    '{"x":1,"y":2}',
    '{"corner":{"vertical":"middle","horizontal":"left"},"x":1,"y":2}',
    '{"corner":{"vertical":"top","horizontal":"left"},"x":"1","y":2}',
  ])('拒绝无效记录 %s', (raw) => {
    expect(readMiniPosition({ getItem: () => raw })).toBeNull();
  });
  it('使用独立偏好键', () => {
    expect(MINI_POSITION_STORAGE_KEY).toBe('default-theme.mini-position.v1');
  });
});
