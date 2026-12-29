import { useAtomValueRawSync, useStore } from 'jotai/react';
import { useLayoutEffect, useState } from 'react';
import { browserSceneTransition } from '../scene/sceneActions.ts';
import { immersiveSceneAtom, type ImmersiveScene } from './immersivePrefs.ts';

/**
 * 沉浸视图正在显示的场景。偏好变化后经场景过渡换上新场景，旧画面整页淡出。
 * 过渡截取旧画面之前返回值不变，旧场景的取数服务不提前停止，截到的画面保留数据
 */
export function useShownScene(): ImmersiveScene {
  const store = useStore();
  const wanted = useAtomValueRawSync(immersiveSceneAtom);
  const [shown, setShown] = useState(wanted);
  useLayoutEffect(() => {
    if (wanted === shown) return;
    browserSceneTransition(store)(() => setShown(store.get(immersiveSceneAtom)), 'scene');
  }, [store, wanted, shown]);
  return shown;
}
