import { atom } from 'jotai/vanilla';
import { windowActivityAtom } from '../host/windowActivity.ts';
import { miniWindowAtom } from '../host/miniWindow.ts';
import type { Store } from '../kit/store.ts';
import { immersiveSettledAtom } from '../immersive/scene/entryStage.ts';
import { mainHistoryAtom } from '../nav/navHistory.ts';
import { startFlowingField } from '../theme/background/flowingField.ts';

// 进入途中窗口背景还看得见，到位后才挂起；离开时等窗口放大完再恢复，创建上下文不与窗口的动画挤在一起
const MINI_PHASES: ReadonlySet<string> = new Set(['mini', 'leaving']);

// 沉浸视图盖住窗口后才挂起：挂起要同步读回一帧并销毁上下文，不与它的进场挤在同一刻
const ACTIVITY = atom((get) => {
  const window = get(windowActivityAtom);
  return {
    visible:
      window.documentVisible &&
      window.minimized !== true &&
      !MINI_PHASES.has(get(miniWindowAtom).phase) &&
      !(get(mainHistoryAtom).place.id === 'nowPlaying' && get(immersiveSettledAtom) !== null),
    focused: window.focused,
  };
});

export function startFlowingBackground(store: Store) {
  return startFlowingField({ store, activity: ACTIVITY });
}
