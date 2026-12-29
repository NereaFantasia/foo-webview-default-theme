import { useStore } from 'jotai/react';
import { atom } from 'jotai/vanilla';
import { useEffect } from 'react';
import type { SeekBarProps } from './SeekBar.tsx';

/** 进度条上的装饰：章节断口、比这一首更长的时间轴与悬停处的预览 */
export type SeekDecor = Pick<SeekBarProps, 'marks' | 'preview' | 'timeline'>;

/**
 * 全局播放栏的进度条照它画，它的悬停预览取代播放栏自己的歌词预览。
 * 视频页在前台、正在播的视频有章节或预览帧时由视频页给出，其余时候为 null
 */
export const seekDecorAtom = atom<SeekDecor | null>(null);

/**
 * `active` 为真且装饰带预览时，把装饰交给全局播放栏。
 * `active` 变假、装饰换掉或卸载时收回。`decor` 要保持引用稳定，否则每次重画都会让播放栏跟着重画
 */
export function usePublishSeekDecor(active: boolean, decor: SeekDecor): void {
  const store = useStore();
  useEffect(() => {
    if (!active || !decor.preview) return;
    store.set(seekDecorAtom, decor);
    return () => store.set(seekDecorAtom, null);
  }, [active, decor, store]);
}
