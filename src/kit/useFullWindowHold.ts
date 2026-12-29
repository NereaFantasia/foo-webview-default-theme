import { useAtomValueRawSync } from 'jotai/react';
import { useState } from 'react';
import { miniWindowAtom, type MiniWindowState } from '../host/miniWindow.ts';

export interface FullWindowHold {
  /** 完整界面固定的尺寸，CSS 像素；窗口归完整界面时为 null */
  readonly size: MiniWindowState['canvas'];
  /** 此刻不画完整界面 */
  readonly hidden: boolean;
}

/**
 * 从进入迷你播放器到窗口放回原样为止，完整界面固定在进入前的尺寸，不随窗口重排
 *
 * `kept` 为真表示停在迷你态时没有卸下，开始恢复就能画；否则等按最后的尺寸排好才画
 */
export function useFullWindowHold(kept: boolean): FullWindowHold {
  const { phase, canvas } = useAtomValueRawSync(miniWindowAtom);
  const [last, setLast] = useState(canvas);
  if (canvas && canvas !== last) setLast(canvas);
  return {
    size: phase === 'full' ? canvas : (canvas ?? last),
    hidden: kept ? phase === 'mini' : phase !== 'full' && canvas === null,
  };
}
