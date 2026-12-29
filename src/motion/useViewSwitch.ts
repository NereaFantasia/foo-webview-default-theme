import { useAtomValueRawSync } from 'jotai/react';
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { viewSwitch } from './pageTransition.ts';
import { reducedMotionAtom } from './reducedMotion.ts';
import { steadyLegs } from './steadyText.ts';

/**
 * 页内换视图：`view` 变了，`target` 里的新内容上移并淡入。首次挂载不播；`view` 为 null 是内容还没有，从 null 换过来
 * 也不播。`skip` 在换的那一刻读，为真时直接到位，例如后退回来恢复现场
 */
export function useViewSwitch(
  target: RefObject<HTMLElement | null>,
  view: string | null,
  skip?: () => boolean,
): void {
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const latest = useRef({ reduced, skip });
  useLayoutEffect(() => {
    latest.current = { reduced, skip };
  });
  const shown = useRef(view);
  const running = useRef<readonly Animation[]>([]);
  useLayoutEffect(() => {
    const element = target.current;
    const previous = shown.current;
    if (previous === view || !element) return;
    shown.current = view;
    for (const animation of running.current) animation.cancel();
    running.current = [];
    if (previous === null || view === null || document.visibilityState !== 'visible') return;
    if (latest.current.skip?.()) return;
    running.current = steadyLegs(element, viewSwitch(latest.current.reduced)).map((item) =>
      element.animate(item.keyframes, item.options),
    );
  }, [target, view]);
}
