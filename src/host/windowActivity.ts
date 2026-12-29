import { atom, type Atom } from 'jotai/vanilla';
import type { Store } from '../kit/store.ts';
import { windowShellAtom, type WindowShellService } from './windowShell.ts';

export interface WindowActivityState {
  readonly documentVisible: boolean;
  readonly minimized: boolean | null;
  readonly focused: boolean;
}

export interface WindowActivitySource {
  readonly document: Pick<
    Document,
    'hidden' | 'hasFocus' | 'addEventListener' | 'removeEventListener'
  >;
  readonly window: Pick<Window, 'addEventListener' | 'removeEventListener'>;
}

const stateAtom = atom<WindowActivityState>({
  documentVisible: true,
  minimized: null,
  focused: true,
});

export const windowActivityAtom: Atom<WindowActivityState> = atom((get) => get(stateAtom));

/** 离开窗口至少这么久再回来才计一次，毫秒；短暂切走不值得重新核对 */
export const WINDOW_AWAY_MS = 60_000;

const returnsAtom = atom(0);

/** 窗口失焦、最小化或藏起满 `WINDOW_AWAY_MS` 后每次回来加一，页面据此核对可能在别处改过的内容 */
export const windowReturnsAtom: Atom<number> = atom((get) => get(returnsAtom));

export interface WindowActivityService {
  dispose(): void;
}

export function startWindowActivity(
  store: Store,
  shell: Pick<WindowShellService, 'refreshState'>,
  source: WindowActivitySource | null = typeof document === 'undefined' ||
  typeof window === 'undefined'
    ? null
    : { document, window },
): WindowActivityService {
  let disposed = false;
  let documentVisible = !(source?.document.hidden ?? false);
  let browserFocused = source?.document.hasFocus() ?? true;
  /** 离开窗口的时刻，在窗口里时为 null */
  let leftAt: number | null = null;

  function publish(): void {
    if (disposed) return;
    const host = store.get(windowShellAtom);
    const valid = host.status === 'connected' && host.minimized !== null;
    const minimized = valid ? host.minimized : null;
    const focused = valid ? host.active : browserFocused;
    const previous = store.get(stateAtom);
    if (
      previous.documentVisible !== documentVisible ||
      previous.minimized !== minimized ||
      previous.focused !== focused
    ) {
      store.set(stateAtom, { documentVisible, minimized, focused });
    }
    if (!documentVisible || minimized || !focused) leftAt ??= Date.now();
    else if (leftAt !== null) {
      const away = Date.now() - leftAt;
      leftAt = null;
      if (away >= WINDOW_AWAY_MS) store.set(returnsAtom, (count) => count + 1);
    }
  }

  function onVisibility(): void {
    if (disposed || !source) return;
    const wasVisible = documentVisible;
    documentVisible = !source.document.hidden;
    browserFocused = source.document.hasFocus();
    // 先更新浏览器事实，再撤销宿主旧快照；同步订阅方不应再看到恢复前的可见性
    if (documentVisible && !wasVisible) void shell.refreshState();
    publish();
  }

  function onFocus(): void {
    if (disposed || !source) return;
    browserFocused = source.document.hasFocus();
    void shell.refreshState();
    publish();
  }

  function onBlur(): void {
    if (disposed || !source) return;
    browserFocused = source.document.hasFocus();
    publish();
  }

  const unsubscribe = store.sub(windowShellAtom, publish);
  source?.document.addEventListener('visibilitychange', onVisibility);
  source?.window.addEventListener('focus', onFocus);
  source?.window.addEventListener('blur', onBlur);
  publish();

  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      unsubscribe();
      source?.document.removeEventListener('visibilitychange', onVisibility);
      source?.window.removeEventListener('focus', onFocus);
      source?.window.removeEventListener('blur', onBlur);
    },
  };
}
