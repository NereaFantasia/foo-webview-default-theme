import { useRef, type RefObject } from 'react';
import { holdPressLayers } from './steadyText.ts';

/** 进出场交给 Fluent 的 presence 组件时，进场期间对 `target` 用 `holdPressLayers`。返回值展开到那个组件上 */
export function usePresenceHold(target: RefObject<HTMLElement | null>) {
  const release = useRef<(() => void) | null>(null);
  return {
    onMotionStart(_: null, { direction }: { readonly direction: 'enter' | 'exit' }) {
      const element = target.current;
      if (direction !== 'enter' || !element) return;
      holdPressLayers(
        element,
        new Promise<void>((resolve) => {
          release.current = resolve;
        }),
      );
    },
    onMotionFinish() {
      release.current?.();
      release.current = null;
    },
  };
}
