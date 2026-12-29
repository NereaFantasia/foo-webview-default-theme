import { useLayoutEffect, useMemo, useRef, type RefObject } from 'react';
import { createSeekGlide } from './seekGlide.ts';
import { createSeekMotion, type SeekMotionClock, type SeekMotionInput } from './seekMotion.ts';

/** 随播放匀速推进的进度。意图缓动未播完时让位，播完接着推进 */
export interface SeekPlayhead {
  readonly active: boolean;
  /** 从头走到尾要多久，毫秒 */
  readonly span: number;
  /** 按 `performance.now()` 的时刻给出该显示的比例，0 到 1 */
  estimate(now: number): number;
}

/**
 * 填充与指示器共用时钟、各自保留显示位置；鼠标定位只让填充缓动，之后切换输入也从各自位置接续
 * 缓动逐帧写 `--seek-progress` 与 `--seek-indicator`。`playhead` 开着且缓动停稳后改由 `createSeekGlide` 推进，
 * 每次渲染按 estimate 核对一次位置，两个变量只在起步、对准与停下时写；宿主每拍报来的位置由提供方对准，不在这里换算
 */
export function useSeekMotion(
  element: RefObject<HTMLElement | null>,
  input: Omit<SeekMotionInput, 'visible'>,
  playhead: SeekPlayhead,
): void {
  const latest = useRef(input);
  const ahead = useRef(playhead);
  const motion = useMemo(() => {
    let time = 0;
    const clock: SeekMotionClock = {
      now: () => time,
      request: (callback) =>
        requestAnimationFrame((now) => {
          time = now;
          callback();
          advance();
        }),
      cancel: (handle) => cancelAnimationFrame(handle),
    };
    const glide = createSeekGlide(() => element.current);
    const places = new Map<string, number>();
    const write = () => {
      for (const [name, fraction] of places)
        element.current?.style.setProperty(name, String(fraction));
    };
    const paint = (name: string) => (fraction: number) => {
      places.set(name, fraction);
      if (glide.shown() === null) write();
    };
    const progress = createSeekMotion(clock, paint('--seek-progress'));
    const indicator = createSeekMotion(clock, paint('--seek-indicator'));
    function advance(): void {
      const { active, span, estimate } = ahead.current;
      if (active && !document.hidden && !progress.moving && !indicator.moving) {
        if (glide.run(span, estimate(performance.now()))) write();
      } else if (glide.shown() !== null) {
        glide.stop();
        write();
      }
    }
    return {
      update(next: SeekMotionInput) {
        time = performance.now();
        const shown = glide.shown();
        if (shown !== null) {
          progress.place(shown);
          indicator.place(shown);
        }
        progress.update(next);
        indicator.update(
          next.intent?.kind === 'click'
            ? { ...next, intent: { ...next.intent, kind: 'drag' } }
            : next,
        );
        advance();
      },
      dispose() {
        glide.stop();
        progress.dispose();
        indicator.dispose();
      },
    };
  }, [element]);

  useLayoutEffect(() => {
    latest.current = input;
    ahead.current = playhead;
    motion.update({ ...input, visible: !document.hidden });
  });
  useLayoutEffect(() => {
    const visibility = () => motion.update({ ...latest.current, visible: !document.hidden });
    document.addEventListener('visibilitychange', visibility);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      motion.dispose();
    };
  }, [motion]);
}
