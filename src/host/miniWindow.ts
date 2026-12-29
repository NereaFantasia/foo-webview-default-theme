import { fb } from 'foo-webview-sdk/bridge';
import { atom } from 'jotai/vanilla';
import type { Store } from '../kit/store.ts';
import { serviceKey } from '../kit/serviceKey.ts';
import { MINI_GLIDE_MS, miniGlideEase } from '../motion/miniTransition.ts';
import { reducedMotionAtom } from '../motion/reducedMotion.ts';
import { DURATION_MS, motionDuration } from '../motion/timing.ts';
import { backgroundSourceAtom } from '../theme/background/windowBackground.ts';
import { colorSchemeAtom } from '../theme/colorScheme.ts';
import { hostCommand, settle } from './hostCall.ts';
import { waitForHost, type HostReadyFace } from './waitForHost.ts';
import type { WindowShellService } from './windowShell.ts';
import {
  BROWSER_ENV,
  boxBetween,
  createMiniPlacement,
  type Box,
  type Corner,
  type MiniWindowEnv,
} from './miniPlacement.ts';
import {
  loadMiniPlayerPrefs,
  miniPlayerOptionsAtom,
  miniStartForm,
  rememberMiniForm,
  rememberMiniPage,
  type MiniPage,
  type MiniPlayerForm,
} from './miniPlayerPrefs.ts';
import {
  readMiniWindowSnapshot,
  saveMiniWindowSnapshot,
  type MiniWindowSnapshot,
  type MiniWindowStorage,
} from './miniWindowSnapshot.ts';

/** 换形态的途中 */
export interface MiniFormChange {
  readonly from: MiniPlayerForm;
  readonly to: MiniPlayerForm;
  /** 窗口上下两边中不动的那一边 */
  readonly edge: Corner['vertical'];
  /** 窗口逐帧改尺寸。为假时等旧的内容淡完，再一步改好 */
  readonly gradual: boolean;
}

export interface MiniWindowState {
  /** 不在完整界面：进出途中也算 */
  readonly active: boolean;
  readonly busy: boolean;
  /** `entering`、`leaving` 时窗口正在换尺寸，完整界面与迷你播放器叠在一起过渡（`miniTransition.ts`） */
  readonly phase: 'full' | 'entering' | 'mini' | 'leaving';
  /**
   * 过渡途中完整界面固定的尺寸，CSS 像素：窗口逐帧变化时它不重排。为 null 时，除 `full` 以外完整界面都不画
   */
  readonly canvas: Pick<Box, 'width' | 'height'> | null;
  /** 窗口的形态。换形态途中仍是旧的，换好才改 */
  readonly form: MiniPlayerForm;
  readonly change: MiniFormChange | null;
  readonly pinned: boolean;
  readonly failure: 'enter' | 'restore' | 'resize' | 'pin' | 'save' | null;
}

const INITIAL: MiniWindowState = {
  active: false,
  busy: false,
  phase: 'full',
  canvas: null,
  form: 'compact',
  change: null,
  pinned: false,
  failure: null,
};
export const miniWindowAtom = atom<MiniWindowState>(INITIAL);
/** 只有进场结束后完整界面才完全不可见。开始还原时就要准备原画面 */
export const miniOnlyAtom = atom((get) => get(miniWindowAtom).phase === 'mini');
/**
 * 窗口的宽窄暂时不归完整界面：从进入迷你播放器到窗口放回原样为止。按窗口宽度定的版式这期间保持原来的结果，
 * 否则过渡途中侧边栏与页面会跟着窗口重排
 */
export const viewportHeldAtom = atom((get) => {
  const { phase, canvas } = get(miniWindowAtom);
  return phase !== 'full' || canvas !== null;
});
const FULL = { active: false, phase: 'full', canvas: null } as const;
const MINI = { active: true, phase: 'mini', canvas: null, change: null } as const;
/** 各形态的窗口尺寸，CSS 像素 */
export const MINI_PLAYER_SIZE = {
  compact: { width: 348, height: 124 },
  panel: { width: 348, height: 480 },
  framed: { width: 288, height: 404 },
  bleed: { width: 300, height: 300 },
} as const;

export interface MiniWindowFace extends HostReadyFace {
  readonly ui: Pick<
    typeof fb.ui,
    | 'getMode'
    | 'getState'
    | 'getBounds'
    | 'getMinSize'
    | 'getMaxSize'
    | 'isResizable'
    | 'setResizable'
    | 'setBounds'
    | 'setMinSize'
    | 'setMaxSize'
    | 'restore'
    | 'maximize'
    | 'setFullscreen'
    | 'setAlwaysOnTop'
    | 'startDrag'
    | 'center'
  >;
}

export interface MiniWindowService {
  readonly ready: Promise<void>;
  enter(): Promise<void>;
  leave(): Promise<void>;
  setForm(form: MiniPlayerForm): Promise<void>;
  /** 选展开后上面显示哪一页，不改变形态 */
  setPage(page: MiniPage): void;
  togglePin(): Promise<void>;
  /**
   * 拖动窗口：在主键按下的那一刻调用，宿主接着按标题栏拖动处理，松手后才应答，这时记下新位置
   * 迷你态不用 CSS 拖动区，拖动区里的指针归宿主，页面收不到悬停
   */
  drag(): void;
  dismissFailure(): void;
  dispose(): void;
}

export function startMiniWindow(
  store: Store,
  storage: MiniWindowStorage,
  shell: Pick<WindowShellService, 'setTitlebarHeight' | 'setMaximizeButtonRegion'>,
  host: MiniWindowFace = fb,
  environment: Partial<MiniWindowEnv> = {},
): MiniWindowService {
  const env: MiniWindowEnv = { ...BROWSER_ENV, ...environment };
  const placement = createMiniPlacement(host, storage, env);
  let snapshot: MiniWindowSnapshot | null = readMiniWindowSnapshot(storage);
  let disposed = false;
  const waiter = waitForHost(host);
  // 页面在迷你态里重新加载过：窗口还小，先画迷你播放器，连上宿主后还原
  store.set(miniWindowAtom, snapshot ? { ...INITIAL, ...MINI, busy: true } : INITIAL);
  loadMiniPlayerPrefs(store, storage);
  const state = () => store.get(miniWindowAtom);
  const update = (patch: Partial<MiniWindowState>) => {
    if (!disposed) store.set(miniWindowAtom, { ...state(), ...patch });
  };
  const command = async (call: () => Promise<{ success: boolean }>) => {
    if (disposed || !(await hostCommand(call))) throw new Error('窗口操作未完成');
    if (disposed) throw new Error('窗口服务已释放');
  };

  /** 逐帧把窗口挪到 `target`；减弱动效与读不到窗口位置时一步到位 */
  async function glide(target: Box, ms: number): Promise<void> {
    const from = store.get(reducedMotionAtom) ? null : await settle(() => host.ui.getBounds());
    if (!from?.success) await command(() => host.ui.setBounds(target));
    else
      await env.frames(ms, (progress) =>
        command(() => host.ui.setBounds(boxBetween(from, target, miniGlideEase(progress)))),
      );
    await env.sized(target);
  }

  /** 放大时能否逐帧。网页跟不上窗口，右边与下边会露出宿主的底色，它固定是深色，浅色下页面自己画背景时很显眼 */
  const growsGradually = () =>
    !store.get(reducedMotionAtom) &&
    (store.get(colorSchemeAtom) === 'dark' || store.get(backgroundSourceAtom) === 'material');

  async function restore(): Promise<void> {
    const saved = snapshot;
    if (!saved) return;
    // 最大化与全屏的最后尺寸事先不知道，完整界面没法先排好
    const gradual = !saved.maximized && !saved.fullscreen && growsGradually();
    const reduced = store.get(reducedMotionAtom);
    const ratio = env.pixelRatio();
    // 逐帧放大时，完整界面先按最后的尺寸排好，压在迷你播放器下面，随着窗口展开露出来
    update({
      canvas: gradual
        ? { width: saved.bounds.width / ratio, height: saved.bounds.height / ratio }
        : null,
    });
    await env.painted();
    await command(() => host.ui.setFullscreen(false));
    await command(() => host.ui.restore());
    await command(() => host.ui.setMaxSize(0, 0));
    await command(() => host.ui.setMinSize(0, 0));
    await command(() => host.ui.setResizable(saved.resizable));
    await command(() => host.ui.setAlwaysOnTop(saved.pinned));
    // 其余命令都发完才开始过渡，与窗口的缩放同时起步
    update({ phase: 'leaving' });
    if (gradual) await glide(saved.bounds, MINI_GLIDE_MS.leave);
    else {
      // 等文字与按键淡完再换尺寸
      await env.frames(motionDuration(DURATION_MS.faster, reduced), async () => {});
      await command(() => host.ui.setBounds(saved.bounds));
      await env.sized(saved.bounds);
    }
    await command(() => host.ui.setMinSize(saved.min.width, saved.min.height));
    await command(() => host.ui.setMaxSize(saved.max.width, saved.max.height));
    if (saved.maximized || saved.fullscreen) {
      const resized = env.resized();
      if (saved.maximized) await command(() => host.ui.maximize());
      if (saved.fullscreen) await command(() => host.ui.setFullscreen(true));
      await resized;
    }
    if (!gradual) {
      // 窗口已经到位，换上完整界面，等盖在上面的底淡完
      update({ canvas: env.viewport() });
      await env.painted();
      await env.frames(motionDuration(MINI_GLIDE_MS.leave, reduced), async () => {});
    }
    update(FULL);
    const cleared = await saveMiniWindowSnapshot(storage, null);
    if (!disposed) {
      snapshot = null;
      update({ failure: cleared ? null : 'save' });
    }
  }

  /**
   * 换尺寸。`recall` 为真（进入时）把窗口放回上次记下的位置；没记过或平时贴着离屏幕边近的那一角伸缩：
   * 靠下的往上长，靠右的往左长
   */
  async function resize(form: MiniPlayerForm, recall = false): Promise<void> {
    const size = MINI_PLAYER_SIZE[form];
    const ratio = env.pixelRatio();
    const width = Math.round(size.width * ratio);
    const height = Math.round(size.height * ratio);
    const remembered = recall ? placement.recalled(width, height) : null;
    const anchored = remembered ? null : await placement.anchored(width, height);
    const place = remembered ?? anchored;
    const target = place && { x: place.x, y: place.y, width, height };
    const from = state().form;
    const grows = size.height > MINI_PLAYER_SIZE[from].height;
    const gradual =
      target !== null && (recall || (grows ? growsGradually() : !store.get(reducedMotionAtom)));
    if (!recall && from !== form)
      update({ change: { from, to: form, edge: anchored?.edge ?? 'top', gradual } });
    await command(() => host.ui.setMinSize(0, 0));
    if (gradual) await glide(target, recall ? MINI_GLIDE_MS.enter : DURATION_MS.slow);
    else {
      if (state().change)
        await env.frames(
          motionDuration(DURATION_MS.faster, store.get(reducedMotionAtom)),
          async () => {},
        );
      await command(() => host.ui.setBounds(target ?? { width, height }));
      await env.sized({ width, height });
    }
    await command(() => host.ui.setMinSize(width, height));
    update({ form, ...MINI });
    if (remembered) await placement.keepOnScreen();
  }

  async function enter(): Promise<void> {
    if (disposed || state().busy || state().active) return;
    update({ busy: true, failure: null });
    try {
      const mode = await settle(() => host.ui.getMode());
      if (!mode?.success || mode.panelMode || mode.windowId !== 'main') throw new Error('非主窗口');
      const [window, min, max, resizable] = await Promise.all([
        settle(() => host.ui.getState()),
        settle(() => host.ui.getMinSize()),
        settle(() => host.ui.getMaxSize()),
        settle(() => host.ui.isResizable()),
      ]);
      if (disposed) return;
      if (!window?.success || !min?.success || !max?.success || !resizable?.success)
        throw new Error('无法读取窗口状态');
      snapshot = {
        bounds: { x: window.x, y: window.y, width: window.width, height: window.height },
        min: { width: min.width, height: min.height },
        max: { width: max.width, height: max.height },
        maximized: window.maximized,
        fullscreen: window.fullscreen,
        pinned: window.alwaysOnTop,
        resizable: resizable.resizable,
      };
      if (!(await saveMiniWindowSnapshot(storage, snapshot))) {
        snapshot = null;
        update({ failure: 'save' });
        return;
      }
      if (disposed) return;
      // 从这里起完整界面不再重排。最大化、全屏的窗口先还原，过渡等它还原好了再开始
      update({ canvas: env.viewport() });
      if (window.fullscreen || window.maximized || window.minimized) {
        if (window.fullscreen) await command(() => host.ui.setFullscreen(false));
        const normal = await settle(() => host.ui.getState());
        if (!normal?.success) throw new Error('无法读取普通窗口状态');
        snapshot = { ...snapshot, maximized: normal.maximized };
        if (normal.maximized || normal.minimized) await command(() => host.ui.restore());
        const bounds = await settle(() => host.ui.getBounds());
        if (!bounds?.success || disposed) throw new Error('无法读取窗口位置');
        snapshot = { ...snapshot, bounds };
        if (!(await saveMiniWindowSnapshot(storage, snapshot))) throw new Error('无法保存窗口位置');
      }
      shell.setMaximizeButtonRegion({ x: 0, y: 0, width: 0, height: 0 });
      shell.setTitlebarHeight(24);
      await command(() => host.ui.setMaxSize(0, 0));
      await command(() => host.ui.setResizable(false));
      const pinned = window.alwaysOnTop || store.get(miniPlayerOptionsAtom).pin;
      if (pinned !== window.alwaysOnTop) await command(() => host.ui.setAlwaysOnTop(pinned));
      update({ active: true, phase: 'entering', form: miniStartForm(store), pinned });
      await env.painted();
      await resize(state().form, true);
    } catch {
      if (!disposed) {
        try {
          await restore();
          update({ failure: 'enter' });
        } catch {
          update({ ...MINI, failure: 'restore' });
        }
      }
    } finally {
      update({ busy: false });
    }
  }

  async function leave(): Promise<void> {
    if (disposed || state().busy || !state().active) return;
    update({ busy: true, failure: null });
    try {
      await placement.remember(false);
      await restore();
    } catch {
      update({ ...MINI, failure: 'restore' });
    } finally {
      update({ busy: false });
    }
  }

  async function setForm(form: MiniPlayerForm): Promise<void> {
    if (disposed || state().busy || !state().active || state().form === form) return;
    const previous = state().form;
    update({ busy: true, failure: null });
    try {
      await resize(form);
      rememberMiniForm(store, form, previous, storage);
    } catch {
      try {
        await resize(previous);
      } catch {
        // 恢复记录仍在，用户可以返回完整窗口
      }
      update({ failure: 'resize' });
    } finally {
      update({ busy: false, change: null });
    }
  }

  async function connect() {
    const ready = await waiter.done;
    if (disposed) return;
    if (snapshot && ready) {
      try {
        await restore();
      } catch {
        // 把迷你播放器画回来，用户才能重试
        update({ ...MINI, failure: 'restore' });
      }
    }
    update({ busy: false });
  }

  return {
    ready: connect(),
    enter,
    leave,
    setForm,
    setPage: (page) => rememberMiniPage(store, page, storage),
    async togglePin() {
      if (disposed || state().busy || !state().active) return;
      update({ busy: true, failure: null });
      const pinned = !state().pinned;
      const ok = await hostCommand(() => host.ui.setAlwaysOnTop(pinned));
      update(ok ? { pinned, busy: false } : { busy: false, failure: 'pin' });
    },
    drag() {
      if (disposed || !state().active) return;
      void hostCommand(() => host.ui.startDrag()).then((ok) => {
        if (ok && !disposed && state().active) return placement.remember(true);
      });
    },
    dismissFailure: () => update({ failure: null }),
    dispose() {
      disposed = true;
      waiter.cancel();
    },
  };
}

export const miniWindowKey = serviceKey<MiniWindowService>('miniWindow');
