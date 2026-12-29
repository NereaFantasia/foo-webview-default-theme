import { useAtomValueRawSync } from 'jotai/react';
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { reducedMotionAtom } from '../../motion/reducedMotion.ts';
import { markPaneShift } from '../../motion/paneShift.ts';
import { STEADY_SCALE } from '../../motion/steadyText.ts';
import { CURVE, PANE_DURATION_MS } from '../../motion/timing.ts';

export interface PaneMotion {
  /** 栏在不在文档里；收起播完才变假 */
  readonly present: boolean;
  /** 改开合状态之前调一次，记下右侧内容此刻的位置。没有调的那次开合直接到位，如窗口变窄改用抽屉 */
  capture(): void;
}

/**
 * 与内容并排的一栏的开合，照 WinUI SplitView：布局在第 0 帧就到终值，栏整张滑入滑出，右侧内容从旧位置移到新位置
 * 栏上方的内容因开合增减时，两者连同竖向的位移一起走。中途反向从此刻的位置接着走
 *
 * 收起时 `shown` 已为假而 `present` 仍为真，调用方此时把 `side` 移出文档流、贴住左缘
 */
export function usePaneMotion(
  shown: boolean,
  side: RefObject<HTMLElement | null>,
  content: RefObject<HTMLElement | null>,
): PaneMotion {
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const [present, setPresent] = useState(shown);
  if (shown && !present) setPresent(true);
  const settled = useRef(shown);
  const before = useRef<DOMRect | null>(null);
  const running = useRef<readonly Animation[]>([]);
  const stop = () => {
    for (const animation of running.current) animation.cancel();
    running.current = [];
  };

  useLayoutEffect(() => {
    // 只有减弱动效的设置变了时不重播
    if (settled.current === shown) return;
    settled.current = shown;
    const from = before.current;
    before.current = null;
    stop();
    const pane = side.current;
    const box = content.current?.getBoundingClientRect();
    if (!from || !box || !pane || !content.current || reduced) {
      if (!shown) setPresent(false);
      return;
    }
    const x = from.left - box.left;
    const y = from.top - box.top;
    // 收起时栏的右缘跟着内容的左缘走，终点在左缘之外
    const away = shown ? 0 : -pane.offsetWidth;
    const timing = {
      duration: shown ? PANE_DURATION_MS.open : PANE_DURATION_MS.close,
      easing: CURVE.pointToPoint.timing,
      fill: 'forwards',
    } as const;
    const slide = (start: string, end: string) => [
      { translate: start, scale: STEADY_SCALE },
      { translate: end, scale: STEADY_SCALE },
    ];
    const mine = [
      pane.animate(slide(`${x + away}px ${y}px`, `${away}px 0`), timing),
      content.current.animate(slide(`${x}px ${y}px`, '0 0'), timing),
    ];
    running.current = mine;
    markPaneShift(timing.duration);
    void Promise.all(mine.map((animation) => animation.finished)).then(
      () => {
        if (running.current !== mine) return;
        if (shown) stop();
        else setPresent(false);
      },
      () => {},
    );
  }, [shown, side, content, reduced]);
  // 栏卸掉之后才撤位移，不闪回原位
  useLayoutEffect(() => {
    if (!present) stop();
  }, [present]);
  useLayoutEffect(() => stop, []);

  return {
    present,
    capture() {
      before.current = content.current?.getBoundingClientRect() ?? null;
    },
  };
}
