import type { fb } from 'foo-webview-sdk/bridge';
import type { Store } from '../kit/store.ts';
import { mainFrameAtom, type FrameRadius } from '../theme/mainFrame.ts';
import { settle } from './hostCall.ts';

export interface WindowCornersFace {
  readonly ui: Pick<typeof fb.ui, 'getCornerPreference' | 'setCornerPreference'>;
}

/** 主视图外框的圆角档位对应的窗口圆角 */
const CORNER_MODES: Readonly<Record<FrameRadius, string>> = {
  none: 'none',
  small: 'small',
  standard: 'round',
};

/**
 * 窗口自身的圆角跟随主视图外框的圆角档位。宿主不把这项存进配置，每次启动都要按存档设一次；启动时先读宿主
 * 此刻的圆角，与所选一致就不设，以免多一次窗口外框重绘。宿主把 `default` 画成标准圆角，按 `round` 看待。
 * Windows 10 上以及窗口最大化、贴靠时，系统把窗口画成直角，这项设置不生效
 */
export function startWindowCorners(store: Store, host: WindowCornersFace): { dispose(): void } {
  let disposed = false;
  let applied: string | null = null;
  let unsubscribe: (() => void) | null = null;

  const sync = () => {
    const wanted = CORNER_MODES[store.get(mainFrameAtom).radius];
    if (disposed || wanted === applied) return;
    applied = wanted;
    void settle(() => host.ui.setCornerPreference(wanted));
  };

  void settle(() => host.ui.getCornerPreference()).then((answer) => {
    if (disposed) return;
    if (answer && answer.success !== false)
      applied = answer.mode === 'default' ? 'round' : answer.mode;
    sync();
    unsubscribe = store.sub(mainFrameAtom, sync);
  });

  return {
    dispose() {
      disposed = true;
      unsubscribe?.();
    },
  };
}
