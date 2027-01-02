import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { hostCommand, settle } from '../../host/hostCall.ts';
import { placeBox, readScreen, type Box } from '../../host/miniPlacement.ts';
import { waitForHost, type HostReadyFace } from '../../host/waitForHost.ts';
import type { Store } from '../../kit/store.ts';
import {
  BOTTOM_GAP,
  reshape,
  scaleSpec,
  windowSpecOf,
  type WindowSpec,
} from './desktopLyricsLayout.ts';
import type { DesktopLyricsSizeMemory } from './desktopLyricsPrefs.ts';
import {
  DESKTOP_LYRICS_LINES_KEY,
  DESKTOP_LYRICS_VIEW_KEY,
  desktopLyricsMessage,
  parseDesktopLyricsLines,
  parseDesktopLyricsMessage,
  parseDesktopLyricsView,
  type DesktopLyricsCommand,
  type DesktopLyricsLines,
  type DesktopLyricsView,
} from './desktopLyricsLink.ts';

export interface DesktopLyricsPopupFace extends HostReadyFace {
  on: typeof fb.on;
  sharedState: Pick<typeof fb.sharedState, 'get'>;
  player: Pick<typeof fb.player, 'prev' | 'toggle' | 'next'>;
  ui: Pick<
    typeof fb.ui,
    | 'sendMessage'
    | 'setClickThrough'
    | 'setClickThroughExcludeRegions'
    | 'clearClickThroughExcludeRegions'
    | 'setResizable'
    | 'startResize'
    | 'setMinSize'
    | 'getBounds'
    | 'setPosition'
    | 'setBounds'
  >;
}

/** 页面里的一块矩形，CSS 像素 */
export interface PopupRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** 能拖着改尺寸的边与角，取值同宿主的 `window.startResize` */
export type PopupEdge = 'left' | 'right' | 'bottom' | 'bottomleft' | 'bottomright';

export interface DesktopLyricsPopup {
  readonly view: Atom<DesktopLyricsView | null>;
  readonly lines: Atom<DesktopLyricsLines | null>;
  /** 鼠标在窗口上：穿透时由宿主轮询报，平时由页面自己的指针事件报 */
  readonly hovering: Atom<boolean>;
  send(command: DesktopLyricsCommand): void;
  transport(action: 'prev' | 'toggle' | 'next'): void;
  setPointerInside(inside: boolean): void;
  /** 穿透与否、穿透时仍可点的那块（解锁键）。同样的值不重发 */
  setClickThrough(through: boolean, keep: PopupRect | null): void;
  /** 弹出菜单：`anchor` 是菜单左上角在页面里的位置，CSS 像素 */
  openMenu(anchor: { readonly x: number; readonly y: number }): void;
  /** 从 `edge` 这条边或角开始改尺寸，要在按下指针时调用。宿主接着抓住鼠标，直到松开 */
  startResize(edge: PopupEdge): void;
  /**
   * 拖动窗口，只在原生拖动用不了的地方用（见 `DesktopLyricsWindow.module.css` 的 `.frame`）：
   * 宿主每次移动都会激活再撤回这个窗口，主窗口的标题栏与阴影跟着闪
   */
  beginDrag(): void;
  dragBy(x: number, y: number): void;
  endDrag(): void;
  /** 按形态摆好窗口的尺寸与下限。锁定、形态与记住的尺寸从共享状态读，约束与尺寸串行下发 */
  setLayout(spec: WindowSpec): void;
  dispose(): void;
}

/** 窗口位置隔多久看一次，毫秒。宿主不报窗口移动，只能看页面的屏幕坐标变没变 */
const BOUNDS_POLL_MS = 1000;
/** 窗口露在工作区里少于这么多就当看不见，CSS 像素 */
const VISIBLE_MIN = 48;

const rectKey = (rect: PopupRect | null) =>
  rect ? `${rect.x},${rect.y},${rect.width},${rect.height}` : '';

/** `spec` 换算成物理像素，连同锁定与这种形态要恢复的尺寸 */
interface PopupLayout {
  readonly spec: WindowSpec;
  readonly locked: boolean;
  readonly remembered: Partial<DesktopLyricsSizeMemory> | null;
}

interface PopupDrag {
  origin: { x: number; y: number } | null;
  delta: { x: number; y: number };
  ended: boolean;
  writing: boolean;
}

/**
 * 桌面歌词弹窗自己这一侧：读主窗口写进共享状态的显示参数与歌词（先订阅再初读，晚到的旧值不盖新值），
 * 把命令发给主窗口，按锁定与隐藏设穿透、改尺寸与解锁键的热区，窗口挪动后把位置报给主窗口记下
 */
export function startDesktopLyricsPopup(
  store: Store,
  host: DesktopLyricsPopupFace = fb,
  windowId: string = new URLSearchParams(location.search).get('windowId') ?? '',
): DesktopLyricsPopup {
  const view = atom<DesktopLyricsView | null>(null);
  const lines = atom<DesktopLyricsLines | null>(null);
  const hoverHost = atom(false);
  const hoverPage = atom(false);
  let disposed = false;
  let through: boolean | null = null;
  let keep = '';
  let layout: PopupLayout | null = null;
  let layoutKey = '';
  let applyingLayout = false;
  /** 窗口此刻的尺寸是按哪一份摆的；null 是还没摆过 */
  let sized: WindowSpec | null = null;
  let drag: PopupDrag | null = null;
  let lastPlace = '';
  let timer: ReturnType<typeof setInterval> | undefined;
  // 共享状态每个键各记一个序号：初读的应答晚于变更事件到达时丢掉初读
  const seen = { view: 0, lines: 0 };
  const offs: (() => void)[] = [];
  const waiter = waitForHost(host);
  const ratio = () => globalThis.devicePixelRatio || 1;

  async function moveDrag(current: PopupDrag): Promise<void> {
    const origin = current.origin;
    if (!origin || current.writing || disposed || drag !== current) return;
    current.writing = true;
    try {
      let applied: PopupDrag['delta'] | null = null;
      while (!disposed && drag === current && applied !== current.delta) {
        const delta: PopupDrag['delta'] = current.delta;
        applied = delta;
        if (
          !(await hostCommand(() =>
            host.ui.setPosition(
              Math.round(origin.x + delta.x * ratio()),
              Math.round(origin.y + delta.y * ratio()),
            ),
          ))
        )
          break;
      }
    } finally {
      current.writing = false;
      if (current.ended && drag === current) drag = null;
    }
  }

  /**
   * 窗口应有的矩形，物理像素。歌词区的底边与中线不动，再推回工作区里；透明的一段不计入。
   * 多行的尺寸由用户拖定，只在换到多行时恢复；单句的高总是取 `spec`
   */
  function targetOf(bounds: Box, { spec, remembered }: PopupLayout): Box {
    const switched = sized !== null && sized.mode !== spec.mode;
    const keep = spec.mode === 'single' ? { width: bounds.width, height: spec.height } : bounds;
    const wanted = switched ? { ...spec, ...remembered } : keep;
    const height = Math.max(spec.minHeight, spec.mode === 'single' ? spec.height : wanted.height);
    const screen = readScreen();
    const most = screen ? Math.floor((screen.work.right - screen.work.left) * ratio()) : Infinity;
    const width = Math.min(most, Math.max(spec.minWidth, wanted.width));
    const box = reshape(bounds, (sized ?? spec).room, width, height, spec.room);
    if (!screen) return box;
    const visible = { ...box, height: height - spec.room };
    const view = {
      ...screen,
      window: {
        ...screen.window,
        left: screen.window.left + (box.x - bounds.x) / ratio(),
        top: screen.window.top + (box.y - bounds.y) / ratio(),
      },
    };
    const corner = { horizontal: 'left', vertical: 'top' } as const;
    return { ...box, ...placeBox(visible, width, visible.height, corner, view, ratio()) };
  }

  async function applyLayout(): Promise<void> {
    if (applyingLayout || disposed) return;
    applyingLayout = true;
    try {
      let attempted: PopupLayout | null = null;
      while (!disposed && layout !== attempted) {
        const next: PopupLayout | null = layout;
        attempted = next;
        if (!next) break;
        const { spec } = next;
        const current = () => !disposed && layout === next;
        if (!(await hostCommand(() => host.ui.setResizable(false))) || !current()) continue;
        const bounds = await settle(() => host.ui.getBounds());
        if (!current() || !bounds?.success) continue;
        const target = targetOf(bounds, next);
        const moved =
          target.x !== bounds.x ||
          target.y !== bounds.y ||
          target.width !== bounds.width ||
          target.height !== bounds.height;
        const limit = () => hostCommand(() => host.ui.setMinSize(spec.minWidth, spec.minHeight));
        // 窗口比新的下限小时宿主立即从左上角撑大它，所以变高时先摆好再设下限
        const growing = target.height > bounds.height;
        if (!growing && (!(await limit()) || !current())) continue;
        if (moved && !(await hostCommand(() => host.ui.setBounds(target)))) continue;
        // 摆好后偏好已经又变了，也要记住实际摆成的样子，下一轮才知道从哪种形态换来
        sized = spec;
        if (!current() || (growing && (!(await limit()) || !current()))) continue;
        if (!next.locked) await hostCommand(() => host.ui.setResizable(true));
      }
    } finally {
      applyingLayout = false;
    }
  }

  function apply(key: string, raw: unknown): void {
    if (key === DESKTOP_LYRICS_VIEW_KEY) {
      const next = parseDesktopLyricsView(raw);
      if (next) store.set(view, next);
    } else if (key === DESKTOP_LYRICS_LINES_KEY) {
      const next = parseDesktopLyricsLines(raw);
      // 同一份歌词再交给播放器会冻住当前行的逐字动画，按 id 判重
      if (next && next.id !== store.get(lines)?.id) store.set(lines, next);
    }
  }

  async function read(key: string, slot: keyof typeof seen): Promise<void> {
    const mine = seen[slot];
    const answer = await settle(() => host.sharedState.get(key));
    if (disposed || mine !== seen[slot] || !answer?.success || !answer.exists) return;
    apply(key, answer.value);
  }

  /**
   * 窗口此刻的矩形与所在屏幕的工作区，浏览器的屏幕坐标。尺寸问宿主：窗口刚打开、宿主改它的样式时，
   * 浏览器报的尺寸会短暂变成 0
   */
  async function frameNow() {
    const screen = readScreen();
    const bounds = await settle(() => host.ui.getBounds());
    if (disposed || !screen || !bounds?.success) return null;
    const { left, top } = screen.window;
    return {
      bounds,
      work: screen.work,
      left,
      top,
      width: bounds.width / ratio(),
      height: bounds.height / ratio(),
    };
  }

  /** 移到所在屏幕的工作区下方居中，透明的一段不计入 */
  async function recenter(): Promise<void> {
    const now = await frameNow();
    const current = store.get(view);
    if (!now || !current) return;
    const { bounds, work, left, top, width, height } = now;
    const x = work.left + (work.right - work.left - width) / 2;
    const y = work.bottom - (height - windowSpecOf(current).room) - BOTTOM_GAP;
    await hostCommand(() =>
      host.ui.setPosition(
        bounds.x + Math.round((x - left) * ratio()),
        bounds.y + Math.round((y - top) * ratio()),
      ),
    );
  }

  /** 屏幕拔掉、分辨率变了时，记下的位置可能整个落在工作区外 */
  async function rescueIfLost(): Promise<void> {
    const now = await frameNow();
    if (!now) return;
    const { work, left, top, width, height } = now;
    const overlapX = Math.min(left + width, work.right) - Math.max(left, work.left);
    const overlapY = Math.min(top + height, work.bottom) - Math.max(top, work.top);
    if (overlapX < VISIBLE_MIN || overlapY < VISIBLE_MIN) await recenter();
  }

  async function reportPlace(): Promise<void> {
    if (applyingLayout) return;
    const { screenX, screenY, outerWidth, outerHeight } = globalThis;
    const place = `${screenX},${screenY},${outerWidth},${outerHeight}`;
    if (place === lastPlace) return;
    const first = lastPlace === '';
    const currentLayout = layout;
    lastPlace = place;
    if (first) return;
    const bounds = await settle(() => host.ui.getBounds());
    if (disposed || applyingLayout || currentLayout !== layout || !bounds?.success) return;
    const { x, y, width, height } = bounds;
    send({ type: 'bounds', bounds: { x, y, width, height } });
  }

  function send(command: DesktopLyricsCommand): void {
    if (disposed) return;
    void settle(() => host.ui.sendMessage('main', desktopLyricsMessage(command)));
  }

  async function connect(): Promise<void> {
    const arrived = await waiter.done;
    if (disposed || !arrived) return;
    offs.push(
      host.on('state:changed', ({ key, value }) => {
        if (key === DESKTOP_LYRICS_VIEW_KEY) seen.view += 1;
        else if (key === DESKTOP_LYRICS_LINES_KEY) seen.lines += 1;
        else return;
        apply(key, value);
      }),
      host.on('window:hoverStateChanged', (payload) => {
        if (payload.windowId === windowId) store.set(hoverHost, payload.hovering);
      }),
      host.on('window:message', ({ sourceWindowId, message }) => {
        if (sourceWindowId === 'main' && parseDesktopLyricsMessage(message)?.type === 'recenter')
          void recenter();
      }),
    );
    await Promise.all([
      read(DESKTOP_LYRICS_VIEW_KEY, 'view'),
      read(DESKTOP_LYRICS_LINES_KEY, 'lines'),
    ]);
    if (disposed) return;
    void rescueIfLost();
    void reportPlace();
    timer = setInterval(() => void reportPlace(), BOUNDS_POLL_MS);
  }
  void connect();

  return {
    view: atom((get) => get(view)),
    lines: atom((get) => get(lines)),
    hovering: atom((get) => get(hoverHost) || get(hoverPage)),
    send,
    transport(action) {
      if (!disposed) void hostCommand(() => host.player[action]());
    },
    setPointerInside(inside) {
      // 穿透时窗口收不到离开的消息，页面这边的进出不可信，只认宿主轮询报的
      if (!through) store.set(hoverPage, inside);
    },
    setClickThrough(next, region) {
      const area = next ? rectKey(region) : '';
      if (disposed || (next === through && area === keep)) return;
      if (next !== through) {
        through = next;
        void hostCommand(() => host.ui.setClickThrough({ enabled: next }));
        store.set(next ? hoverPage : hoverHost, false);
      }
      if (area === keep) return;
      keep = area;
      void hostCommand(() =>
        region && next
          ? host.ui.setClickThroughExcludeRegions({ regions: [region] })
          : host.ui.clearClickThroughExcludeRegions(),
      );
    },
    openMenu(anchor) {
      if (disposed) return;
      void settle(() => host.ui.getBounds()).then((bounds) => {
        if (disposed) return;
        const at = bounds?.success
          ? {
              x: Math.round(bounds.x + anchor.x * ratio()),
              y: Math.round(bounds.y + anchor.y * ratio()),
            }
          : null;
        send({ type: 'menu', at });
      });
    },
    startResize(edge) {
      if (!disposed) void hostCommand(() => host.ui.startResize(edge));
    },
    beginDrag() {
      const currentView = store.get(view);
      if (disposed || !currentView || currentView.locked || currentView.hidden) return;
      const current: PopupDrag = {
        origin: null,
        delta: { x: 0, y: 0 },
        ended: false,
        writing: false,
      };
      drag = current;
      void settle(() => host.ui.getBounds()).then((bounds) => {
        if (disposed || drag !== current || !bounds?.success) return;
        current.origin = { x: bounds.x, y: bounds.y };
        void moveDrag(current);
      });
    },
    dragBy(x, y) {
      if (!drag || drag.ended || disposed) return;
      drag.delta = { x, y };
      void moveDrag(drag);
    },
    endDrag() {
      if (!drag) return;
      drag.ended = true;
      void moveDrag(drag);
    },
    setLayout(spec) {
      const current = store.get(view);
      if (disposed || !current) return;
      const next: PopupLayout = {
        spec: scaleSpec(spec, ratio()),
        locked: current.locked,
        remembered:
          spec.mode === 'multi'
            ? current.multilineSize
            : current.singleWidth === null
              ? null
              : { width: current.singleWidth },
      };
      const key = JSON.stringify(next);
      if (key === layoutKey) return;
      layoutKey = key;
      drag = null;
      layout = next;
      void applyLayout();
    },
    dispose() {
      disposed = true;
      drag = null;
      waiter.cancel();
      if (timer !== undefined) clearInterval(timer);
      for (const off of offs.splice(0)) off();
    },
  };
}
