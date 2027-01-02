import type { BrandVariants } from '@fluentui/react-components';
import type { FluentIcon } from '@fluentui/react-icons';
import type { LyricLine } from '@applemusic-like-lyrics/core';
import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import {
  startConfigPrefs,
  type ConfigPersistence,
  type ConfigPrefFace,
} from '../../host/configPref.ts';
import type { ConfigWriter } from '../../host/configWrite.ts';
import { hostCommand, settle } from '../../host/hostCall.ts';
import { createHotkeyRegistrar, type HotkeyFace } from '../../host/hotkeys.ts';
import { readScreen } from '../../host/miniPlacement.ts';
import type { Translate } from '../../i18n/translate.ts';
import { serviceKey } from '../../kit/serviceKey.ts';
import type { Store } from '../../kit/store.ts';
import { TRAY_IDS, type TrayIconSvg } from '../../playback/trayMenu.ts';
import type { FontChoice } from '../../theme/fontStack.ts';
import { lyricsVersion } from '../lyricsArchive.ts';
import { stepOffset } from '../lyricsOffset.ts';
import type { LyricsService } from '../lyricsService.ts';
import { openDesktopLyricsMenu, type DesktopLyricsMenuFace } from './desktopLyricsHostMenu.ts';
import { BOTTOM_GAP, reshape, scaleSpec, windowSpecOf } from './desktopLyricsLayout.ts';
import {
  DESKTOP_LYRICS_LINES_KEY,
  DESKTOP_LYRICS_VIEW_KEY,
  desktopLyricsLinesJson,
  desktopLyricsMessage,
  desktopLyricsViewJson,
  parseDesktopLyricsMessage,
  type DesktopLyricsCommand,
  type DesktopLyricsProcess,
  type DesktopLyricsView,
} from './desktopLyricsLink.ts';
import {
  DESKTOP_LYRICS_HOTKEYS,
  DESKTOP_LYRICS_PREF,
  DESKTOP_LYRICS_SIZE_RANGE,
  desktopLyricsConfig,
  desktopLyricsPrefAtom,
  parseDesktopLyricsPref,
  type DesktopLyricsAlign,
  type DesktopLyricsBounds,
  type DesktopLyricsHotkey,
  type DesktopLyricsMode,
  type DesktopLyricsPref,
} from './desktopLyricsPrefs.ts';
import { desktopLyricsViewOf, lyricsTextSizeOf } from './desktopLyricsView.ts';

export interface DesktopLyricsFace extends ConfigPrefFace, HotkeyFace, DesktopLyricsMenuFace {
  on: typeof fb.on;
  ui: Pick<
    typeof fb.ui,
    'createPopup' | 'closePopup' | 'getAllWindows' | 'getBounds' | 'sendMessage' | 'focus'
  >;
  sharedState: Pick<typeof fb.sharedState, 'set'>;
}

export interface DesktopLyricsDeps {
  readonly lyrics: Pick<LyricsService, 'state' | 'offset' | 'setOffset'> & {
    seek(key: string, seconds: number): Promise<void>;
  };
  readonly track: Atom<{ readonly title: string; readonly album: string } | null>;
  /** 跟随主题与封面的强调色 ramp */
  readonly ramp: Atom<BrandVariants>;
  /** 主窗口在前台，且右侧卡、沉浸视图或播放栏下正显示歌词 */
  readonly shown: Atom<boolean>;
  /** 歌词设置里各视图共用的几项，桌面上同样生效 */
  readonly process: Atom<DesktopLyricsProcess>;
  /** 界面字体，弹窗的字体栈要用 */
  readonly font: Atom<FontChoice>;
  readonly translate: Atom<Translate>;
  readonly writer: Pick<ConfigWriter, 'set'>;
  /** 弹出菜单里的图标 */
  readonly menuIcon: (icon: FluentIcon) => TrayIconSvg | undefined;
  /** 弹窗页相对站点根的路径；缺省按当前页面的地址算，与主窗口同一个版本目录 */
  readonly page?: string;
}

export interface DesktopLyricsState {
  /** 弹窗状态：`opening` 为异步创建往返途中。`open` 时窗口可能暂时关着，见 `HIDDEN_RELEASE_MS` */
  readonly status: 'closed' | 'opening' | 'open';
  /** 标记上一次窗口创建是否失败 */
  readonly failed: boolean;
  /** 没能登记的快捷键，组合可能已被其他程序占用 */
  readonly hotkeyTaken: ReadonlySet<DesktopLyricsHotkey>;
}

export interface DesktopLyricsService {
  readonly state: Atom<DesktopLyricsState>;
  readonly pref: Atom<DesktopLyricsPref>;
  readonly persistence: ConfigPersistence;
  /** 打开设置请求计数原子（主窗口据此跳转至设置页「歌词」分组） */
  readonly settingsRequests: Atom<number>;
  readonly ready: Promise<void>;
  setOpen(open: boolean): void;
  toggle(): void;
  setLocked(locked: boolean): void;
  setAlign(align: DesktopLyricsAlign): void;
  /** 换形态。离开的那种形态记下窗口尺寸，换回来时恢复；窗口的底边与中线不动 */
  setMode(mode: DesktopLyricsMode): Promise<void>;
  /** 更新显示参数；开关、锁定、形态、位置及快捷键独立封装 */
  update(patch: Partial<DesktopLyricsPref>): void;
  /** 开启状态下重置窗口至当前屏幕底部居中，关闭状态下清空已记录的坐标 */
  resetPosition(): void;
  /** 设置或清空全局快捷键（传入空字符串即清除），返回宿主是否注册成功 */
  setHotkey(name: DesktopLyricsHotkey, chord: string): Promise<boolean>;
  openSettings(): void;
  dispose(): void;
}

export const desktopLyricsKey = serviceKey<DesktopLyricsService>('desktopLyrics');

/**
 * 因主窗口正在显示歌词而隐藏满这么久，就关掉窗口，毫秒。窗口独占一个渲染进程，隐藏着也占数十 MB 内存；
 * 要显示时重新建窗，到歌词画出来约 0.1 秒。短暂切到主窗口时不关，免得来回重建
 */
const HIDDEN_RELEASE_MS = 10_000;
export { DESKTOP_LYRICS_SUNG_STEP, DESKTOP_LYRICS_TINT_STEP } from './desktopLyricsView.ts';
const HOTKEY_ACTIONS: Readonly<Record<DesktopLyricsHotkey, string>> = {
  toggle: 'defaultTheme.desktopLyrics.toggle',
  lock: 'defaultTheme.desktopLyrics.lock',
};

function pagePath(): string {
  return new URL('desktop-lyrics.html', location.href).pathname.replace(/^\/+/, '');
}

/** 主窗口所在屏幕底部居中位置（物理像素）；屏幕读取失败返回 null */
function defaultBounds(view: DesktopLyricsView): DesktopLyricsBounds | null {
  const screen = readScreen();
  if (!screen) return null;
  const ratio = globalThis.devicePixelRatio || 1;
  const { work } = screen;
  const { width, height, room } = windowSpecOf(view);
  return {
    x: Math.round((work.left + (work.right - work.left - width) / 2) * ratio),
    y: Math.round((work.bottom - (height - room) - BOTTOM_GAP) * ratio),
    width: Math.round(width * ratio),
    height: Math.round(height * ratio),
  };
}

/** 32 位 FNV-1a 哈希（十六进制）：用于歌词版本轻量标识 */
function shortHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

/**
 * 主窗口桌面歌词协调服务：
 * 管理独立桌面歌词弹窗的开合、锁定及外观偏好（持久化于 `defaultTheme.desktopLyrics`），
 * 并通过共享状态下发歌词与视图参数；监听弹窗消息、托盘交互与全局系统快捷键
 * 偏好记录为开启时在启动后自动呼出弹窗；宿主或用户关闭弹窗时联动更新状态
 */
export function startDesktopLyrics(
  store: Store,
  deps: DesktopLyricsDeps,
  host: DesktopLyricsFace = fb,
): DesktopLyricsService {
  const prefs = startConfigPrefs(store, [DESKTOP_LYRICS_PREF], host, deps.writer);
  const state = atom<Omit<DesktopLyricsState, 'hotkeyTaken'>>({ status: 'closed', failed: false });
  const settingsRequests = atom(0);
  let disposed = false;
  let popup: string | null = null;
  let opening = 0;
  let creating = false;
  let menuOpen = false;
  let releaseTimer: ReturnType<typeof setTimeout> | undefined;
  let pushQueued = false;
  let sentView = '';
  let sentLines: readonly LyricLine[] | null | undefined;
  const offs: (() => void)[] = [];

  const pref = () => store.get(desktopLyricsPrefAtom);
  const patchState = (patch: Partial<Omit<DesktopLyricsState, 'hotkeyTaken'>>) => {
    if (!disposed) store.set(state, { ...store.get(state), ...patch });
  };
  const hotkeys = createHotkeyRegistrar(
    store,
    {
      names: DESKTOP_LYRICS_HOTKEYS,
      action: (name) => HOTKEY_ACTIONS[name],
      chord: (name) => pref().hotkeys[name],
    },
    host,
  );
  function save(patch: Partial<DesktopLyricsPref>): void {
    if (disposed) return;
    void prefs.set(DESKTOP_LYRICS_PREF, desktopLyricsConfig({ ...pref(), ...patch }));
  }

  function currentLines(): readonly LyricLine[] | null {
    const current = store.get(deps.lyrics.state);
    return current.status === 'ready' && current.content.kind === 'synced'
      ? current.content.lines
      : null;
  }

  /** 综合曲目与歌词内容版本生成轻量唯一标识；重载后弹窗已持有同版本数据时不重复提交 */
  function linesId(): string {
    const current = store.get(deps.lyrics.state);
    return current.status === 'ready'
      ? `${shortHash(current.key)}:${shortHash(lyricsVersion(current))}`
      : 'none';
  }

  const view = (): DesktopLyricsView =>
    desktopLyricsViewOf({
      pref: pref(),
      ramp: store.get(deps.ramp),
      translate: store.get(deps.translate),
      offset: store.get(deps.lyrics.offset),
      track: store.get(deps.track),
      shown: store.get(deps.shown),
      menu: menuOpen,
      process: store.get(deps.process),
      font: store.get(deps.font),
    });

  /** 合并同一事件循环内的多处变更，内容无变动时跳过更新 */
  function push(): void {
    pushQueued = false;
    // 窗口关着时不写，建窗前会整份重写
    if (disposed || (popup === null && !creating)) return;
    const next = view();
    const text = JSON.stringify(next);
    if (text !== sentView) {
      sentView = text;
      void settle(() => host.sharedState.set(DESKTOP_LYRICS_VIEW_KEY, desktopLyricsViewJson(next)));
    }
    const lines = currentLines();
    if (lines !== sentLines) {
      sentLines = lines;
      const id = lines ? linesId() : 'none';
      void settle(() =>
        host.sharedState.set(DESKTOP_LYRICS_LINES_KEY, {
          id,
          lines: lines && desktopLyricsLinesJson(lines),
        }),
      );
    }
  }

  function schedulePush(): void {
    if (pushQueued || disposed) return;
    pushQueued = true;
    queueMicrotask(push);
  }

  async function open(): Promise<void> {
    if (disposed || store.get(state).status !== 'closed') return;
    patchState({ status: 'opening', failed: false });
    await create();
  }

  async function create(): Promise<void> {
    const mine = ++opening;
    creating = true;
    // 弹窗创建前预先写入共享状态，确保新窗口初始化时即可同步最新歌词数据
    sentView = '';
    sentLines = undefined;
    push();
    const p = pref();
    const bounds = p.bounds ?? defaultBounds(view());
    const answer = await settle(() =>
      host.ui.createPopup({
        url: deps.page ?? pagePath(),
        title: store.get(deps.translate)('desktopLyrics.title'),
        profile: 'desktopLyrics',
        frame: false,
        transparent: true,
        alwaysOnTop: true,
        resizable: !p.locked,
        ...(bounds ?? {}),
      }),
    );
    if (mine === opening) creating = false;
    if (disposed || mine !== opening) {
      if (answer?.success) void hostCommand(() => host.ui.closePopup(answer.windowId));
      return;
    }
    if (!answer || answer.success === false) {
      patchState({ status: 'closed', failed: true });
      if (pref().open) save({ open: false });
      return;
    }
    popup = answer.windowId;
    patchState({ status: 'open' });
    if (!pref().open) save({ open: true });
    followHidden();
  }

  /** 隐藏满 `HIDDEN_RELEASE_MS` 就关掉窗口，不再隐藏时重新建窗。两种情形下桌面歌词都仍算开着 */
  function followHidden(): void {
    if (disposed || store.get(state).status !== 'open') return;
    if (!view().hidden) {
      clearTimeout(releaseTimer);
      releaseTimer = undefined;
      if (popup === null && !creating) void create();
    } else if (popup !== null && releaseTimer === undefined) {
      releaseTimer = setTimeout(() => {
        releaseTimer = undefined;
        const id = popup;
        popup = null;
        if (id) void hostCommand(() => host.ui.closePopup(id));
      }, HIDDEN_RELEASE_MS);
    }
  }

  function close(): void {
    opening += 1;
    creating = false;
    clearTimeout(releaseTimer);
    releaseTimer = undefined;
    const id = popup;
    popup = null;
    patchState({ status: 'closed' });
    if (pref().open) save({ open: false });
    if (id) void hostCommand(() => host.ui.closePopup(id));
  }

  function setOpen(next: boolean): void {
    if (disposed) return;
    if (next) void open();
    else close();
  }

  function setLocked(locked: boolean): void {
    if (pref().locked !== locked) save({ locked });
  }

  async function setMode(mode: DesktopLyricsMode): Promise<void> {
    const { mode: from, bounds: saved } = pref();
    if (disposed || mode === from) return;
    const id = popup;
    const answer = id ? await settle(() => host.ui.getBounds(id)) : null;
    if (disposed || pref().mode !== from) return;
    const size = answer?.success ? answer : saved;
    const patch: Partial<DesktopLyricsPref> = {
      mode,
      ...(size &&
        (from === 'multi'
          ? { multilineSize: { width: size.width, height: size.height } }
          : { singleWidth: size.width })),
    };
    save(!id && saved ? { ...patch, bounds: boundsIn(mode, saved) } : patch);
  }

  /** 弹窗关着时换形态，记下的位置换成新形态的尺寸。弹窗开着时由它自己摆 */
  function boundsIn(mode: DesktopLyricsMode, saved: DesktopLyricsBounds): DesktopLyricsBounds {
    const p = pref();
    const ratio = globalThis.devicePixelRatio || 1;
    const spec = (one: DesktopLyricsMode) =>
      scaleSpec(windowSpecOf(lyricsTextSizeOf(p, one)), ratio);
    const next = spec(mode);
    const { width, height } =
      mode === 'multi'
        ? (p.multilineSize ?? next)
        : { width: p.singleWidth ?? next.width, height: next.height };
    return reshape(saved, spec(p.mode).room, width, height, next.room);
  }

  /** 弹出菜单，开着期间工具栏留在场上 */
  async function openMenu(at: { readonly x: number; readonly y: number } | null): Promise<void> {
    if (menuOpen || pref().locked) return;
    menuOpen = true;
    schedulePush();
    await openDesktopLyricsMenu(
      store,
      {
        pref: pref(),
        offset: store.get(deps.lyrics.offset),
        t: store.get(deps.translate),
        icon: deps.menuIcon,
        update: service.update,
        setMode: (mode) => void setMode(mode),
        setLocked,
        setOffset: (seconds) => void deps.lyrics.setOffset(seconds),
        resetPosition: service.resetPosition,
        openSettings: service.openSettings,
      },
      at,
      host,
    );
    menuOpen = false;
    schedulePush();
  }

  function handle(command: DesktopLyricsCommand): void {
    switch (command.type) {
      case 'seek': {
        const current = store.get(deps.lyrics.state);
        if (
          pref().mode === 'multi' &&
          !pref().locked &&
          !view().hidden &&
          current.status === 'ready' &&
          command.id === linesId()
        )
          void deps.lyrics.seek(current.key, command.seconds);
        return;
      }
      case 'menu':
        void openMenu(command.at);
        return;
      case 'offset': {
        const { delta } = command;
        void deps.lyrics.setOffset(
          delta === null ? 0 : stepOffset(store.get(deps.lyrics.offset), delta),
        );
        return;
      }
      case 'font': {
        const { mode, fontSizes } = pref();
        const { min, max } = DESKTOP_LYRICS_SIZE_RANGE;
        const size = Math.min(max, Math.max(min, fontSizes[mode] + command.delta));
        save({ fontSizes: { ...fontSizes, [mode]: size } });
        return;
      }
      case 'lock':
        setLocked(command.locked);
        return;
      case 'close':
        close();
        return;
      case 'bounds':
        save({ bounds: command.bounds });
        return;
      case 'recenter':
        return;
    }
  }

  const service: DesktopLyricsService = {
    state: atom((get) => ({ ...get(state), hotkeyTaken: get(hotkeys.taken) })),
    pref: desktopLyricsPrefAtom,
    persistence: prefs,
    settingsRequests: atom((get) => get(settingsRequests)),
    ready: prefs.ready.then(async () => {
      if (disposed || !host.isAvailable()) return;
      offs.push(
        host.on('window:message', ({ sourceWindowId, message }) => {
          if (sourceWindowId !== popup) return;
          const command = parseDesktopLyricsMessage(message);
          if (command) handle(command);
        }),
        host.on('window:popupClosed', ({ windowId }) => {
          if (windowId !== popup) return;
          popup = null;
          clearTimeout(releaseTimer);
          releaseTimer = undefined;
          patchState({ status: 'closed' });
          if (pref().open) save({ open: false });
        }),
        host.on('tray:menuItemClicked', ({ id }) => {
          if (id === TRAY_IDS.desktopLyrics) service.toggle();
          else if (id === TRAY_IDS.desktopLyricsLock) setLocked(!pref().locked);
        }),
        host.on('keyboard:hotkey', ({ action }) => {
          if (action === HOTKEY_ACTIONS.toggle) service.toggle();
          else if (action === HOTKEY_ACTIONS.lock && store.get(state).status !== 'closed')
            setLocked(!pref().locked);
        }),
      );
      for (const name of DESKTOP_LYRICS_HOTKEYS) void hotkeys.apply(name);
      if (!pref().open) return;
      // 主窗口重载时不销毁弹窗，直接认领已存在的弹窗实例并同步共享状态，避免弹窗闪烁；超出单个的冗余窗口关闭
      const windows = await settle(() => host.ui.getAllWindows());
      if (disposed || store.get(state).status !== 'closed') return;
      const found = (windows?.success ? windows.items : []).flatMap((item) =>
        !item.isMain && item.url.includes('desktop-lyrics.html') ? [item] : [],
      );
      // 主题更新后，之前开着的弹窗仍是旧版本的页面，读不懂新的显示参数，要关掉重开
      const kept = found.find((item) => item.url.includes(deps.page ?? pagePath()));
      for (const item of found)
        if (item !== kept) void hostCommand(() => host.ui.closePopup(item.windowId));
      if (!kept) {
        void open();
        return;
      }
      popup = kept.windowId;
      patchState({ status: 'open' });
      sentView = '';
      sentLines = undefined;
      push();
      followHidden();
    }),
    setOpen,
    toggle: () => setOpen(store.get(state).status === 'closed'),
    setLocked,
    setAlign: (align) => save({ align }),
    setMode,
    update(patch) {
      const { open, locked, bounds, mode, multilineSize, singleWidth, hotkeys: keys } = pref();
      save(
        parseDesktopLyricsPref({
          ...desktopLyricsConfig(pref()),
          ...patch,
          open,
          locked,
          bounds,
          mode,
          multilineSize,
          singleWidth,
          hotkeys: keys,
        }),
      );
    },
    resetPosition() {
      save({ bounds: null });
      const id = popup;
      if (id)
        void settle(() => host.ui.sendMessage(id, desktopLyricsMessage({ type: 'recenter' })));
    },
    async setHotkey(name, chord) {
      save({ hotkeys: { ...pref().hotkeys, [name]: chord } });
      return hotkeys.apply(name);
    },
    openSettings() {
      if (disposed) return;
      void hostCommand(() => host.ui.focus());
      store.set(settingsRequests, store.get(settingsRequests) + 1);
    },
    dispose() {
      disposed = true;
      opening += 1;
      clearTimeout(releaseTimer);
      for (const off of offs.splice(0)) off();
      hotkeys.dispose();
      prefs.dispose();
    },
  };

  offs.push(
    ...[
      desktopLyricsPrefAtom,
      deps.lyrics.state,
      deps.lyrics.offset,
      deps.track,
      deps.ramp,
      deps.shown,
      deps.process,
      deps.font,
      deps.translate,
    ].map((input) => store.sub(input, schedulePush)),
    ...[desktopLyricsPrefAtom, deps.shown].map((input) => store.sub(input, followHidden)),
  );
  return service;
}
