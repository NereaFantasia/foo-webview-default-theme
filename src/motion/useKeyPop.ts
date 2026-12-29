import { useAtomValueRawSync } from 'jotai/react';
import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { PresencePhase } from '../kit/usePresence.ts';
import { RELEASE_SPRING } from './pressMotion.ts';
import { reducedMotionAtom } from './reducedMotion.ts';
import { springPath } from './spring.ts';
import { playScale } from './steadyText.ts';
import { CURVE, DURATION_MS } from './timing.ts';

const SMALL = 0.8;
const POP = springPath(RELEASE_SPRING, SMALL, 0, 1);
const STEPS = 40;
const POP_VALUES = Array.from({ length: STEPS + 1 }, (_, index) =>
  index === STEPS ? 1 : POP.at((POP.seconds * index) / STEPS).value,
);

/**
 * 平时不显示、有事才出的键。出现时从八成大小放大，略微弹过原大再停稳，手感同按键松开；收起时缩小淡出，不回弹
 *
 * `rank` 越小越要紧。键已经在的时候变得更要紧，再弹一下；变得不要紧时不动
 */
export function useKeyPop(
  target: RefObject<HTMLElement | null>,
  phase: PresencePhase,
  rank: number,
): void {
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const last = useRef<{ phase: PresencePhase; rank: number }>({ phase: 'idle', rank });
  useLayoutEffect(() => {
    const before = last.current;
    last.current = { phase, rank };
    const element = target.current;
    if (!element || reduced) return;
    const entered = phase === 'enter' && before.phase !== 'enter';
    const left = phase === 'leave' && before.phase !== 'leave';
    const louder = phase !== 'leave' && rank < before.rank;
    if (!entered && !left && !louder) return;
    for (const running of element.getAnimations()) running.cancel();
    if (left) {
      element.animate(
        [
          { scale: '1', opacity: 1 },
          { scale: String(SMALL), opacity: 0 },
        ],
        { duration: DURATION_MS.fast, easing: CURVE.decelerateMid.timing, fill: 'forwards' },
      );
      return;
    }
    playScale(element, POP_VALUES, { duration: POP.seconds * 1000 });
    if (entered) element.animate({ opacity: [0, 1] }, DURATION_MS.faster);
  }, [target, phase, rank, reduced]);
}
