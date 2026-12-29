import { useEffect, useRef, useState, type RefObject } from 'react';

/** 播放时闲置多久隐藏控件，毫秒 */
const IDLE_MS = 2000;

const NEVER_BUSY = () => false;

/**
 * 播放时画面上的控件闲置 `IDLE_MS` 后隐藏，指针移动与按键唤出。菜单或浮层开着、正按着、指针停在视频工具条上，
 * 或 `busy` 答真（如盖在画面上的全局胶囊在用）时都算活动。用键盘时焦点在控件里不隐藏；隐藏时焦点若在控件里，移到 `controls` 上。
 * `busy` 要保持引用稳定
 */
export function useVideoIdle(
  controls: RefObject<HTMLElement | null>,
  playing: boolean,
  busy: () => boolean = NEVER_BUSY,
) {
  const [visible, setVisible] = useState(true);
  const last = useRef(0);
  const keyboard = useRef(true);
  const touch = () => {
    last.current = Date.now();
    setVisible(true);
  };
  const pointer = () => {
    keyboard.current = false;
    touch();
  };
  /** `wake` 为 false 时只记下在用键盘，不唤出控件 */
  const key = (wake: boolean) => {
    keyboard.current = true;
    if (wake) touch();
  };
  useEffect(() => {
    touch();
    if (!playing) return;
    const timer = setInterval(() => {
      if (
        busy() ||
        controls.current?.querySelector(
          '[aria-expanded="true"], :active, [data-video-controls]:hover',
        )
      ) {
        last.current = Date.now();
        return;
      }
      if (
        keyboard.current &&
        document.activeElement !== controls.current &&
        controls.current?.contains(document.activeElement)
      )
        return;
      if (Date.now() - last.current >= IDLE_MS) {
        if (
          document.activeElement !== controls.current &&
          controls.current?.contains(document.activeElement)
        )
          controls.current.focus({ preventScroll: true });
        setVisible(false);
      }
    }, 250);
    return () => clearInterval(timer);
  }, [controls, playing, busy]);
  return { visible: !playing || visible, touch, pointer, key };
}
