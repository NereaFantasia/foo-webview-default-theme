/**
 * 画面与播放时钟相差超过这么多毫秒才重新对准。进度事件约 100 ms 一拍，送达时间有几毫秒的抖动，
 * 逐拍对准只会让进度来回微动
 */
const DRIFT_MS = 50;

/** 整条线从头走到尾的样子：填充横向展开，随播放位置移动的标记整层平移 */
const FILL = [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }];
const FOLLOW = [{ transform: 'translateX(0)' }, { transform: 'translateX(100%)' }];

export interface SeekGlide {
  /** 画面此刻的比例；没有在推进时为 `null` */
  shown(): number | null;
  /**
   * 从 `fraction` 起匀速推进，`span` 是走完整条线的时长，毫秒。已在推进时只在偏差过大时对准
   * 起步或对准过答 `true`
   */
  run(span: number, fraction: number): boolean;
  /** 停止推进，画面回到样式变量给出的位置 */
  stop(): void;
}

/**
 * 播放中匀速推进进度条，由浏览器的合成线程完成，主线程忙时照样前进
 *
 * 不能逐帧改样式：填充的 `transform` 由脚本改一次，Chromium 就重新划分整页的合成图层，图层多的页面一次要二十多毫秒；
 * 动画推进的 `transform` 不触发重划
 *
 * 动画全长等于整条线的时长，动画时间就是播放位置。`line` 里带 `data-seek-fill` 的是填充，带 `data-seek-follow` 的
 * 是与线等宽、装着标记的层
 */
export function createSeekGlide(line: () => HTMLElement | null): SeekGlide {
  const running = new Map<Element, Animation>();
  let total = 0;
  const stop = () => {
    for (const animation of running.values()) animation.cancel();
    running.clear();
  };
  return {
    shown() {
      const [first] = running.values();
      return typeof first?.currentTime === 'number' ? first.currentTime / total : null;
    },
    run(span, fraction) {
      if (span !== total) stop();
      total = span;
      const at = fraction * span;
      const parts = new Set(line()?.querySelectorAll('[data-seek-fill], [data-seek-follow]'));
      for (const [part, animation] of running) {
        if (parts.has(part)) continue;
        animation.cancel();
        running.delete(part);
      }
      let placed = false;
      for (const part of parts) {
        const current = running.get(part);
        if (current && Math.abs(Number(current.currentTime) - at) <= DRIFT_MS) continue;
        const animation =
          current ?? part.animate(part.matches('[data-seek-fill]') ? FILL : FOLLOW, span);
        animation.currentTime = at;
        running.set(part, animation);
        placed = true;
      }
      return placed;
    },
    stop,
  };
}
