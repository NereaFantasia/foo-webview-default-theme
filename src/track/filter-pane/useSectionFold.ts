import { useAtomValueRawSync } from 'jotai/react';
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { remainingMs } from '../../motion/flowFold.ts';
import { FOLD_CLOSE, FOLD_OPEN } from '../../motion/foldMotion.ts';
import { reducedMotionAtom } from '../../motion/reducedMotion.ts';

/**
 * 筛选栏一节的开合：内容从标题下面滑出、滑回，参数同 Expander（`foldMotion.ts`）。返回内容在不在文档里，
 * 收起播完才变假
 *
 * 几节平分高度，一节开合时上下各节的位置与高度都会变，所以逐帧改这一节的高，其余各节由布局补位。改高只影响
 * 筛选栏里的几十个元素。内容在动画期间钉住终态的高，由外面一层裁剪、贴着底边，不随每一帧重排
 *
 * @param root 整节
 * @param body 标题以下的内容，外面一层负责裁剪
 * @param head 标题行的高，像素
 */
export function useSectionFold(
  open: boolean,
  root: RefObject<HTMLElement | null>,
  body: RefObject<HTMLElement | null>,
  head: number,
): boolean {
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const [present, setPresent] = useState(open);
  if (open && !present) setPresent(true);
  const settled = useRef(open);
  const running = useRef<readonly Animation[]>([]);
  const stop = () => {
    for (const animation of running.current) animation.cancel();
    running.current = [];
  };

  useLayoutEffect(() => {
    if (settled.current === open) return;
    settled.current = open;
    const section = root.current;
    const content = body.current;
    const moving = running.current.length > 0;
    const now = section?.getBoundingClientRect().height ?? 0;
    stop();
    if (!section || !content || reduced) {
      if (!open) setPresent(false);
      return;
    }
    const full = section.getBoundingClientRect().height;
    const from = moving ? now : open ? head : full;
    const to = open ? full : head;
    const { duration, curve } = open ? FOLD_OPEN : FOLD_CLOSE;
    const span = Math.max(1, full - head);
    const timing = {
      duration: remainingMs(duration, from / span, to / span),
      easing: curve.timing,
      fill: 'forwards',
    } as const;
    const fixed = { flexGrow: 0, flexShrink: 0, flexBasis: 'auto', minHeight: 0 };
    const at = (height: number) => ({ ...fixed, maxHeight: 'none', height: `${height}px` });
    const mine = [
      section.animate([at(from), at(to)], timing),
      content.animate([at(full - head), at(full - head)], timing),
    ];
    running.current = mine;
    void Promise.all(mine.map((animation) => animation.finished)).then(
      () => {
        if (running.current !== mine) return;
        if (open) stop();
        else setPresent(false);
      },
      () => {},
    );
  }, [open, root, body, head, reduced]);
  // 内容卸掉之后才撤动画，不闪回展开的高
  useLayoutEffect(() => {
    if (!present) stop();
  }, [present]);
  useLayoutEffect(() => stop, []);

  return present;
}
