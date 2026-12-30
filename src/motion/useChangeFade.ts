import { useAtomValueRawSync } from 'jotai/react';
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { reducedMotionAtom } from './reducedMotion.ts';
import { CURVE, DURATION_MS, motionDuration } from './timing.ts';

/**
 * 原位换内容：`value` 变了，`target` 里的新内容 83 ms 线性淡入，旧内容当帧换掉。首次挂载不播，虚拟列表里滚进视口的行
 * 因此直接显示
 */
export function useChangeFade(target: RefObject<HTMLElement | null>, value: string | null): void {
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const latest = useRef(reduced);
  useLayoutEffect(() => {
    latest.current = reduced;
  });
  const shown = useRef(value);
  useLayoutEffect(() => {
    if (shown.current === value) return;
    shown.current = value;
    target.current?.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: motionDuration(DURATION_MS.faster, latest.current),
      easing: CURVE.linear.timing,
    });
  }, [target, value]);
}
