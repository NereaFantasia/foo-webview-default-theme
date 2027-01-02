import { createStore } from 'jotai/vanilla';
import { expect, it, onTestFinished, vi } from 'vitest';
import { startDesktopLyricsPopup } from '../../../../src/lyrics/desktop/desktopLyricsPopup.ts';
import {
  DESKTOP_LYRICS_VIEW_KEY,
  desktopLyricsViewJson,
  type DesktopLyricsView,
} from '../../../../src/lyrics/desktop/desktopLyricsLink.ts';
import type { WindowSpec } from '../../../../src/lyrics/desktop/desktopLyricsLayout.ts';
import { DEFAULT_LYRICS_DISPLAY } from '../../../../src/lyrics/lyricsDisplay.ts';
import { installFakeHost } from '../../../fixtures/unitHost.ts';

const VIEW: DesktopLyricsView = {
  labels: {
    previous: '上一首',
    play: '播放',
    pause: '暂停',
    next: '下一首',
    earlier: '提前 0.1 秒',
    later: '延后 0.1 秒',
    resetTime: '恢复原时间',
    smaller: '缩小字号',
    larger: '放大字号',
    lock: '锁定',
    unlock: '解锁',
    more: '更多',
    close: '关闭',
  },
  locked: false,
  align: 'center',
  mode: 'multi',
  singleMotion: 'depth',
  multiMotion: { blur: false, scale: true, hidePassedLines: false, alignPosition: 0.5 },
  multilineSize: null,
  singleWidth: null,
  fontSize: 26,
  translationFontSize: 16,
  font: '',
  fontWeight: null,
  uiFont: '',
  cjkFont: '',
  sung: null,
  unsung: null,
  tint: null,
  plate: true,
  plateOpacity: 0.7,
  glow: null,
  showTranslation: true,
  showRomanization: false,
  offset: 0,
  title: '曲名',
  album: '专辑',
  hidden: false,
  menu: false,
  process: {
    optimize: DEFAULT_LYRICS_DISPLAY.optimize,
    maskMode: DEFAULT_LYRICS_DISPLAY.maskMode,
    maskChar: DEFAULT_LYRICS_DISPLAY.maskChar,
    overscan: DEFAULT_LYRICS_DISPLAY.overscan,
  },
};

const SPECS: Readonly<Record<DesktopLyricsView['mode'], WindowSpec>> = {
  single: { mode: 'single', width: 920, height: 240, minWidth: 420, minHeight: 240, room: 48 },
  multi: { mode: 'multi', width: 560, height: 428, minWidth: 340, minHeight: 188, room: 4 },
};
/** 缩放 125% 时的物理像素 */
const SINGLE = { width: 1150, height: 300 };

interface SetupOptions {
  /** 浏览器报的工作区，缺省读不到 */
  readonly screen?: object;
  /** 浏览器报的窗口尺寸，CSS 像素 */
  readonly outer?: { readonly width: number; readonly height: number };
}

async function setup({ screen, outer = { width: 640, height: 472 } }: SetupOptions = {}) {
  vi.stubGlobal('devicePixelRatio', 1.25);
  vi.stubGlobal('screen', screen);
  vi.stubGlobal('screenX', 80);
  vi.stubGlobal('screenY', 160);
  vi.stubGlobal('outerWidth', outer.width);
  vi.stubGlobal('outerHeight', outer.height);
  const host = installFakeHost();
  const store = createStore();
  let bounds = { x: 100, y: 200, width: 800, height: 590 };
  let resizable = true;
  host.answer('state.get', (params) => ({
    success: true,
    exists: true,
    value:
      params['key'] === DESKTOP_LYRICS_VIEW_KEY
        ? desktopLyricsViewJson(VIEW)
        : { id: 'none', lines: null },
  }));
  host.answer('window.getBounds', () => ({ success: true, ...bounds }));
  host.answer('window.setMinSize', { success: true, windowId: 'popup-1' });
  host.answer('window.setResizable', (params) => {
    resizable = params['resizable'] === true;
    return { success: true, windowId: 'popup-1' };
  });
  host.answer('window.setBounds', (params) => {
    bounds = {
      x: Number(params['x']),
      y: Number(params['y']),
      width: Number(params['width']),
      height: Number(params['height']),
    };
    return { success: true, windowId: 'popup-1' };
  });
  host.answer('window.setPosition', (params) => {
    bounds = { ...bounds, x: Number(params['x']), y: Number(params['y']) };
    return { success: true, windowId: 'popup-1' };
  });
  const popup = startDesktopLyricsPopup(store, host.fb, 'popup-1');
  onTestFinished(() => {
    popup.dispose();
    vi.unstubAllGlobals();
  });
  await vi.waitFor(() => expect(store.get(popup.view)).not.toBeNull());
  const setView = (patch: Partial<DesktopLyricsView>) => {
    const view = { ...VIEW, ...patch };
    host.emit('state:changed', {
      key: DESKTOP_LYRICS_VIEW_KEY,
      previousValue: null,
      sourceWindowId: 'main',
      value: desktopLyricsViewJson(view),
    });
    popup.setLayout(SPECS[view.mode]);
  };
  return { host, popup, setView, bounds: () => bounds, resizable: () => resizable };
}

/** 歌词区底边的中点，物理像素 */
const anchor = (
  { x, y, width, height }: { x: number; y: number; width: number; height: number },
  mode: DesktopLyricsView['mode'],
) => ({ x: x + width / 2, y: y + height - SPECS[mode].room * 1.25 });

it('换形态时歌词区底边的中点不动；换回多行恢复记住的尺寸', async () => {
  const { setView, bounds, resizable } = await setup();
  setView({});
  await vi.waitFor(() => expect(resizable()).toBe(true));
  expect(bounds()).toEqual({ x: 100, y: 200, width: 800, height: 590 });
  const from = anchor(bounds(), 'multi');
  const multilineSize = { width: 800, height: 590 };
  setView({ mode: 'single', multilineSize });
  await vi.waitFor(() => expect(bounds()).toMatchObject(SINGLE));
  expect(anchor(bounds(), 'single')).toEqual(from);
  await vi.waitFor(() => expect(resizable()).toBe(true));
  setView({ mode: 'multi', multilineSize });
  await vi.waitFor(() => expect(bounds()).toMatchObject(multilineSize));
  expect(anchor(bounds(), 'multi')).toEqual(from);
});

it('单句只换字号时宽度不变，高按新的算；锁定时不能改尺寸', async () => {
  const { host, popup, setView, bounds, resizable } = await setup();
  setView({ mode: 'single' });
  await vi.waitFor(() => expect(bounds()).toMatchObject({ width: 800, height: 300 }));
  popup.setLayout({ ...SPECS.single, height: 280, minHeight: 280 });
  await vi.waitFor(() => expect(bounds()).toMatchObject({ width: 800, height: 350 }));
  // 变高时先摆好再抬下限，宿主才不会从左上角撑大窗口
  const order = host.calls.map(({ method }) => method);
  expect(order.lastIndexOf('window.setBounds')).toBeLessThan(
    order.lastIndexOf('window.setMinSize'),
  );
  setView({ mode: 'single', locked: true });
  await vi.waitFor(() => expect(resizable()).toBe(false));
});

it('换成更宽的形态时留在屏幕的工作区里', async () => {
  const { setView, bounds } = await setup();
  vi.stubGlobal('screen', { availLeft: 0, availTop: 0, availWidth: 900, availHeight: 720 });
  setView({});
  await new Promise((resolve) => setTimeout(resolve, 0));
  setView({ mode: 'single', singleWidth: 2000 });
  await vi.waitFor(() => expect(bounds()).toMatchObject({ width: 1125, height: 300 }));
  expect(bounds().x).toBe(0);
});

it('约束请求未返回时换形态，只按最新的摆，锁定时保持不能改尺寸', async () => {
  const { host, setView, bounds, resizable } = await setup();
  const pending = host.hold('window.setMinSize');
  setView({});
  await vi.waitFor(() => expect(pending.pending).toHaveLength(1));
  setView({ mode: 'single', locked: true });
  pending.release();
  await vi.waitFor(() => expect(bounds()).toMatchObject({ height: 300 }));
  expect(resizable()).toBe(false);
});

it('释放期间的旧应答不再写尺寸', async () => {
  const { host, popup, setView, bounds } = await setup();
  const pending = host.hold('window.setMinSize');
  setView({ mode: 'single' });
  await vi.waitFor(() => expect(pending.pending).toHaveLength(1));
  popup.dispose();
  pending.release();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(bounds()).toEqual({ x: 100, y: 200, width: 800, height: 590 });
});

it('刚打开时浏览器报的窗口尺寸还是 0，记住的位置不动', async () => {
  const { bounds } = await setup({
    screen: { availLeft: 0, availTop: 0, availWidth: 2048, availHeight: 1104 },
    outer: { width: 0, height: 0 },
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(bounds()).toEqual({ x: 100, y: 200, width: 800, height: 590 });
});

it('记住的位置所在的屏幕不在了，移到工作区下方居中', async () => {
  const { bounds } = await setup({
    screen: { availLeft: 3000, availTop: 0, availWidth: 2000, availHeight: 1000 },
  });
  await vi.waitFor(() => expect(bounds().x).not.toBe(100));
  // 工作区中线在浏览器坐标 4000，窗口宽 640
  expect(bounds().x).toBe(100 + (4000 - 320 - 80) * 1.25);
});

it('菜单弹在键的下沿：页面里的位置换算成屏幕的物理像素', async () => {
  const { host, popup } = await setup();
  host.answer('window.sendMessage', { success: true });
  popup.openMenu({ x: 40, y: 48 });
  await vi.waitFor(() => expect(host.callsTo('window.sendMessage')).toHaveLength(1));
  expect(host.callsTo('window.sendMessage')[0]).toMatchObject({
    message: { command: { type: 'menu', at: { x: 150, y: 260 } } },
  });
});

it('拖动合并未完成请求，松手后采用最终屏幕位移', async () => {
  const { host, popup, bounds } = await setup();
  const pending = host.hold('window.setPosition');
  popup.beginDrag();
  popup.dragBy(10, 20);
  await vi.waitFor(() => expect(pending.pending).toHaveLength(1));
  popup.dragBy(80, 40);
  popup.endDrag();
  pending.release();
  await vi.waitFor(() => expect(bounds()).toMatchObject({ x: 200, y: 250 }));
});
