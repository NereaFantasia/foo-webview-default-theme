import { useAtomValueRawSync } from 'jotai/react';
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createFlowFold, followersOf, layeredOf, partsOf } from './flowFold.ts';
import { reducedMotionAtom } from './reducedMotion.ts';

/**
 * 流内开合的一块内容在不在文档里。开合照 Expander（`flowFold.ts`）：内容从标题下面滑出、滑回去，
 * 下面的内容同步让位、补位。收起播完才卸掉，所以比 `open` 晚一步变假；展开时当场放回文档
 *
 * `instant` 为真时这一次开合当场到位，用过即复位。还原历史快照这类非用户操作用它
 */
export function useFlowFold(
  open: boolean,
  body: RefObject<HTMLElement | null>,
  toggle: RefObject<HTMLElement | null>,
  instant?: RefObject<boolean>,
): boolean {
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const [present, setPresent] = useState(open);
  if (open && !present) setPresent(true);
  const [fold] = useState(() =>
    createFlowFold({
      open,
      body: () => body.current,
      followers: followersOf,
      parts: partsOf,
      layered: layeredOf,
      onClosed: () => setPresent(false),
    }),
  );
  const applied = useRef(open);
  useLayoutEffect(() => {
    // 焦点在要收起的内容里时交给开合键，不让它随内容一起消失、落回 body
    if (!open && body.current?.contains(document.activeElement)) toggle.current?.focus();
    // `instant` 只在 `open` 变了的那一次取走；先于这次变化的同步（挂载、换减弱动效设置）不消耗它
    const changed = applied.current !== open;
    applied.current = open;
    const now = changed && instant?.current === true;
    if (changed && instant) instant.current = false;
    fold.set(open, reduced || now);
  }, [fold, open, reduced, body, toggle, instant]);
  useLayoutEffect(() => () => fold.dispose(), [fold]);
  return present;
}
