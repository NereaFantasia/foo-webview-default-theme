import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { AlbumKey } from '../../../host/libraryContract.ts';
import { focusLost } from '../../../kit/focusLost.ts';
import type { KeyedSelection } from '../../../kit/keyedSelection.ts';

/** 下拉的曲目区离开时记下、回来时交还的样子 */
export interface TracksView {
  readonly selection: KeyedSelection<string>;
  /** 停在哪一首 */
  readonly focus: string | null;
  readonly scrollTop: number;
  /** 键盘焦点当时在曲目区里 */
  readonly active: boolean;
}

/** 封面墙与开着的那条下拉交接曲目区的样子，由封面墙持有 */
export interface TracksMemory {
  /** 开着的那条登记的读取函数 */
  live: { readonly key: AlbumKey; readonly read: () => TracksView | null } | null;
  /** 要交还的一份，下拉挂上时取用；开着的换成别的专辑或收起时由 `useAlbumDropdown` 清掉 */
  restored: { readonly key: AlbumKey; readonly view: TracksView } | null;
}

/** 这张专辑此刻的曲目区；下拉还没挂上时是要交还的那份 */
export function readTracks(memory: TracksMemory, key: AlbumKey): TracksView | null {
  if (memory.live?.key === key) return memory.live.read();
  return memory.restored?.key === key ? memory.restored.view : null;
}

/** 挂上时要交还的一份，之后不变 */
export function useRestoredTracks(memory: TracksMemory | null, key: AlbumKey): TracksView | null {
  const [view] = useState(() => (memory?.restored?.key === key ? memory.restored.view : null));
  return view;
}

export interface TracksMemoryOptions {
  /** 正收起的与正被换下去的给 null，不登记 */
  readonly memory: TracksMemory | null;
  readonly key: AlbumKey;
  readonly restored: TracksView | null;
  readonly list: RefObject<HTMLElement | null>;
  /** 曲目已经画出来 */
  readonly ready: boolean;
  readonly selection: KeyedSelection<string>;
  readonly focus: string | null;
}

/**
 * 登记怎么读出曲目区此刻的样子；曲目画出来的那次提交里，把滚动位置与键盘焦点放回去。下拉滚出视口会被卸掉，
 * 卸掉时存下一份，滚回来接着用
 */
export function useTracksMemory(options: TracksMemoryOptions): void {
  const { memory, key, restored, list, ready, selection, focus } = options;
  const latest = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    latest.current = () => {};
    if (!memory) return;
    const live = {
      key,
      read: () => {
        const element = list.current;
        if (!element) return restored;
        const active = element.contains(document.activeElement);
        return { selection, focus, scrollTop: element.scrollTop, active };
      },
    };
    memory.live = live;
    latest.current = () => {
      const view = live.read();
      memory.restored = view && { key, view };
    };
    return () => {
      if (memory.live === live) memory.live = null;
    };
  });

  useLayoutEffect(() => {
    const store = latest;
    return () => store.current();
  }, []);

  const landed = useRef(false);
  useLayoutEffect(() => {
    const element = list.current;
    if (!ready || !restored || !element || landed.current) return;
    landed.current = true;
    element.scrollTop = restored.scrollTop;
    // 封面墙先把找不到去处的焦点收回网格；用户已经在别处时不抢
    const grid = element.closest('[role="grid"]');
    if (restored.active && (focusLost() || document.activeElement === grid))
      element.focus({ preventScroll: true });
  }, [ready, restored, list]);
}
