/** 沉浸视图的按键。视图与设置里的快捷键一览共用这一份；空格与方向键带 Shift 时同样响应，一览里不列 */
export const IMMERSIVE_KEYS = {
  exit: [{ key: 'Escape' }],
  playPause: [{ key: ' ' }],
  back: [{ key: 'ArrowLeft' }],
  forward: [{ key: 'ArrowRight' }],
  volumeUp: [{ key: 'ArrowUp' }],
  volumeDown: [{ key: 'ArrowDown' }],
  perfOverlay: [{ key: 'P', ctrl: true, shift: true }],
} as const;

/** Coverflow 的按键，焦点在封面或 CD 盒上时起作用，先于沉浸视图的同一按键 */
export const COVERFLOW_KEYS = {
  left: [{ key: 'ArrowLeft' }],
  right: [{ key: 'ArrowRight' }],
  /** 打开或合上 CD 盒，平面封面为开始播放 */
  open: [{ key: 'Enter' }],
  flip: [{ key: 'f' }],
  first: [{ key: 'Home' }],
  last: [{ key: 'End' }],
  previousGroup: [{ key: 'PageUp' }],
  nextGroup: [{ key: 'PageDown' }],
} as const;
