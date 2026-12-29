import { useStore } from 'jotai/react';
import { useEffect, useRef, type MouseEvent } from 'react';
import { finishEdit } from './editSession.ts';

/** 按下与松开相距不超过这么远（像素）才算点击 */
const CLICK_SLOP = 3;

/** 按下的位置，以及那一刻面板里有没有展开着的下拉 */
interface Press {
  readonly x: number;
  readonly y: number;
  readonly popup: boolean;
}

/**
 * 点画面空白处等于「完成」：返回的函数在单击落到空白处时调用，由画面判断哪里算空白
 *
 * 按下后移动过的不算，以免没按准编辑线的一次拖动关掉面板。面板里的下拉开着时，这一下只收起下拉
 */
export function useBlankClick(editing: boolean): (event: MouseEvent) => void {
  const store = useStore();
  const press = useRef<Press | null>(null);
  useEffect(() => {
    if (!editing) return;
    // 下拉失焦就收起，要赶在它之前记下，所以在捕获阶段听
    const down = (event: PointerEvent) => {
      press.current = {
        x: event.clientX,
        y: event.clientY,
        popup: document.querySelector('[data-edit-panel] [aria-expanded="true"]') !== null,
      };
    };
    document.addEventListener('pointerdown', down, true);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      press.current = null;
    };
  }, [editing]);
  return (event) => {
    const from = press.current;
    if (!from || from.popup) return;
    if (Math.hypot(event.clientX - from.x, event.clientY - from.y) > CLICK_SLOP) return;
    finishEdit(store);
  };
}
