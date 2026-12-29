import { useStore } from 'jotai/react';
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { reducedMotionAtom } from '../../motion/reducedMotion.ts';
import { STEADY_REST, STEADY_SCALE } from '../../motion/steadyText.ts';
import { CURVE, DURATION_MS, motionDuration } from '../../motion/timing.ts';

/** 内容出现时上移的距离，CSS 像素 */
const RISE_PX = 20;

/** 进场时稍后才挂载的内容淡入并上移到位。只在 `released` 由假变真时播放，挂载时已为真则不播放 */
export function useEntryReveal(target: RefObject<HTMLElement | null>, released: boolean): void {
  const store = useStore();
  const before = useRef(released);
  useLayoutEffect(() => {
    const appeared = released && !before.current;
    before.current = released;
    const element = target.current;
    if (!appeared || !element) return;
    const duration = motionDuration(DURATION_MS.normal, store.get(reducedMotionAtom));
    element.animate([{ opacity: 0 }, { opacity: 1 }], { duration });
    const from = `translateY(${RISE_PX}px) scale(${STEADY_SCALE})`;
    element.animate([{ transform: from }, { transform: STEADY_REST }], {
      duration,
      easing: CURVE.decelerateMid.timing,
    });
  }, [target, released, store]);
}
