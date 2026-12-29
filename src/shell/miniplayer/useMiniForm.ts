import { useAtomValueRawSync } from 'jotai/react';
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { MINI_PLAYER_SIZE, miniWindowAtom, type MiniFormChange } from '../../host/miniWindow.ts';
import type { MiniPlayerForm } from '../../host/miniPlayerPrefs.ts';
import { reducedMotionAtom } from '../../motion/reducedMotion.ts';
import { CURVE, DURATION_MS, motionDuration } from '../../motion/timing.ts';

/** 旧的内容淡完之后隔这么久再淡入新的，毫秒。淡出、间隔与淡入加起来与窗口的缩放一样长 */
const ARRIVE_DELAY_MS = 83;

/** 封面停在各形态里的位置：左、上、边长、圆角，CSS 像素。数值与 `MiniPlayer.module.css` 一致 */
const COVER_BOX = {
  compact: [12, 12, 100, 8],
  panel: [12, 368, 100, 8],
  framed: [12, 12, 264, 8],
  bleed: [0, 0, 300, 0],
} as const;

/** 封面与三行排在底部的两种形态，两者的这一部分完全相同 */
const stacked = (form: MiniPlayerForm) => form === 'compact' || form === 'panel';

/** 途中三行贴着窗口底边走，不用换。只在窗口往下长时可行，见 `useMiniForm` */
const rides = ({ from, to, edge, gradual }: MiniFormChange) =>
  gradual && edge === 'top' && stacked(from) && stacked(to);

function partsOf(root: HTMLElement | null, names: readonly string[]): HTMLElement[] {
  const parts = root ? [...root.querySelectorAll<HTMLElement>('[data-mini-part]')] : [];
  return parts.filter((part) => names.includes(part.dataset['miniPart'] ?? ''));
}

/** 线性淡出或淡入，另一端取元素自己的不透明度。淡出停在透明，由下一次淡入撤掉 */
function fade(
  parts: readonly HTMLElement[],
  to: 'in' | 'out',
  reduced: boolean,
  delay = 0,
): Animation[] {
  return parts.map((part) => {
    for (const animation of part.getAnimations()) animation.cancel();
    return part.animate([{ opacity: 0, offset: to === 'in' ? 0 : 1 }], {
      duration: motionDuration(to === 'in' ? DURATION_MS.fast : DURATION_MS.faster, reduced),
      delay: reduced ? 0 : delay,
      easing: CURVE.linear.timing,
      fill: to === 'in' ? 'backwards' : 'forwards',
    });
  });
}

/**
 * 封面在两处之间移动，返回撤掉它的函数。进度取自页面此刻的高度，不另外计时：页面比窗口晚到一两帧时，
 * 封面与页面的边缘仍然对得上
 */
function moveCover(cover: HTMLElement, { from, to }: MiniFormChange): () => void {
  const start = MINI_PLAYER_SIZE[from].height;
  const span = MINI_PLAYER_SIZE[to].height - start;
  const draw = () => {
    const progress = Math.min(1, Math.max(0, (innerHeight - start) / span));
    const at = (index: 0 | 1 | 2 | 3) =>
      COVER_BOX[from][index] + (COVER_BOX[to][index] - COVER_BOX[from][index]) * progress;
    Object.assign(cover.style, {
      inset: `${at(1)}px auto auto ${at(0)}px`,
      width: `${at(2)}px`,
      height: `${at(2)}px`,
      borderRadius: `${at(3)}px`,
    });
  };
  draw();
  addEventListener('resize', draw);
  return () => {
    removeEventListener('resize', draw);
    cover.removeAttribute('style');
  };
}

export interface MiniFormView {
  /** 此刻画哪种形态的版式。换形态时比窗口先换 */
  readonly form: MiniPlayerForm;
  /** 内容按 `form` 的尺寸贴着窗口左上角，不随窗口伸缩 */
  readonly pinned: boolean;
}

/**
 * 换形态时内容怎样跟着窗口走。旧的文字与按键先淡出，换好版式，再在窗口快到位时淡入；封面在两处之间连续移动。
 * 窗口不能逐帧缩放时，封面也一起淡出，等窗口一步改好再淡入
 *
 * 窗口改了尺寸，网页要晚一两帧才跟上。窗口往上长时左上角在动，网页跟着它走，只有贴着左上角的内容能与窗口同步，
 * 贴着底边的会上下跳动。因此途中内容按新的版式贴着左上角。例外是窗口往下长时的展开与收起：三行贴着底边走，不淡出
 */
export function useMiniForm(root: RefObject<HTMLElement | null>): MiniFormView {
  const { form: windowForm, change } = useAtomValueRawSync(miniWindowAtom);
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const [swapped, setSwapped] = useState<MiniFormChange | null>(null);
  const hidden = useRef<HTMLElement[]>([]);
  const form = change && swapped === change ? change.to : windowForm;

  useLayoutEffect(() => {
    if (!change) return;
    const { from, to, gradual } = change;
    const riding = rides(change);
    const travels = gradual && !(stacked(from) && stacked(to));
    const names = riding ? [] : ['panel', 'scrim'];
    if (from === 'panel') names.push('side');
    if (!riding && !travels) names.push('cover');
    hidden.current = partsOf(root.current, names);
    const leaving = fade(hidden.current, 'out', reduced);
    const [cover] = partsOf(root.current, ['cover']);
    const stop = travels && cover ? moveCover(cover, change) : undefined;
    let current = true;
    if (riding && to === 'panel') setSwapped(change);
    else if (gradual)
      void Promise.allSettled(leaving.map((animation) => animation.finished)).then(() => {
        if (current) setSwapped(change);
      });
    return () => {
      current = false;
      stop?.();
    };
  }, [change, reduced, root]);

  // 版式换好，或没有换成、仍是原来的形态：把藏起的内容淡入
  useLayoutEffect(() => {
    if (change && form !== change.to) return;
    fade(hidden.current, 'in', reduced, change?.gradual ? ARRIVE_DELAY_MS : 0);
    hidden.current = [];
  }, [change, form, reduced]);

  return { form, pinned: change !== null && change.gradual && !rides(change) };
}
