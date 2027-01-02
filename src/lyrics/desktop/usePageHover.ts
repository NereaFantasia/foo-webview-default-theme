import { useEffect, useMemo, useRef, type RefObject } from 'react';
import type { DesktopLyricsPopup } from './desktopLyricsPopup.ts';

/** 指针从靠边处离开后收起工具栏前等多久，毫秒；回来就不收 */
const LEAVE_MS = 300;
/** 指针在窗口中间「离开」多半是按下时宿主抓了鼠标，等久一些，期间有指针活动就当没离开 */
const CAPTURE_LEAVE_MS = 2000;
/** 离底板边缘这么近才算从边上离开，CSS 像素 */
const EDGE_MARGIN = 24;

/**
 * 页面自己判断的悬停。宿主在鼠标按下时会抓鼠标，Windows 随之报一次离开，宿主照转给页面
 * （插件 `src/webview/WebViewHostInput.cpp` 的 `WebViewHost::HandleMouseMessage`）；这时指针其实还在窗口上
 * 所以按下期间不认离开；离开时看最后的位置，在中间的按抓鼠标处理、宽限久一些；改尺寸时也保持着
 * `zone` 是工具栏出来时底板铺满的范围，窗口在它外面还有一圈全透明的地方
 */
export function usePageHover(
  popup: Pick<DesktopLyricsPopup, 'setPointerInside'>,
  zone: RefObject<HTMLElement | null>,
) {
  const pressed = useRef(false);
  const sizing = useRef(false);
  const last = useRef({ x: 0, y: 0 });
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const handlers = useMemo(() => {
    const clear = () => {
      if (timer.current !== undefined) clearTimeout(timer.current);
      timer.current = undefined;
    };
    const inside = (event?: { clientX: number; clientY: number }) => {
      if (event) last.current = { x: event.clientX, y: event.clientY };
      clear();
      popup.setPointerInside(true);
    };
    const leaveAfter = (ms: number) => {
      clear();
      const from = `${screenX},${screenY}`;
      timer.current = setTimeout(() => {
        timer.current = undefined;
        // 宿主正拖着窗口走，指针还按在上面
        if (from !== `${screenX},${screenY}`) {
          leaveAfter(ms);
          return;
        }
        sizing.current = false;
        popup.setPointerInside(false);
      }, ms);
    };
    /** `margin` 为正时，靠近边缘的一圈也算在外面 */
    const outside = ({ x, y }: { x: number; y: number }, margin: number) => {
      const box = zone.current?.getBoundingClientRect();
      return (
        !box ||
        x < box.left + margin ||
        y < box.top + margin ||
        x > box.right - margin ||
        y > box.bottom - margin
      );
    };
    return {
      inside,
      leaveAfter,
      clear,
      outside,
      onPointerEnter: inside,
      onPointerMove(event: { clientX: number; clientY: number; buttons: number }) {
        // 拖动区里右键的松开到不了页面
        if (event.buttons === 0) pressed.current = false;
        inside(event);
      },
      onPointerDown(event: { clientX: number; clientY: number }) {
        pressed.current = true;
        inside(event);
      },
      onPointerLeave() {
        if (!pressed.current)
          leaveAfter(outside(last.current, EDGE_MARGIN) ? LEAVE_MS : CAPTURE_LEAVE_MS);
      },
      /** 开始拖边改尺寸。松开时页面收不到抬起，以尺寸不再变化为准 */
      onResizeStart() {
        pressed.current = false;
        sizing.current = true;
        inside();
      },
    };
  }, [popup, zone]);
  useEffect(() => {
    const onUp = (event: PointerEvent) => {
      pressed.current = false;
      if (handlers.outside({ x: event.clientX, y: event.clientY }, 0))
        handlers.leaveAfter(LEAVE_MS);
    };
    // 拖边改尺寸时指针在边框上，页面收不到移动；尺寸在变就当指针还在
    const onResize = () => {
      if (!sizing.current) return;
      handlers.inside();
      handlers.leaveAfter(LEAVE_MS);
    };
    globalThis.addEventListener('pointerup', onUp);
    globalThis.addEventListener('resize', onResize);
    return () => {
      globalThis.removeEventListener('pointerup', onUp);
      globalThis.removeEventListener('resize', onResize);
      handlers.clear();
    };
  }, [handlers]);
  return handlers;
}
