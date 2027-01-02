import { useAtomValueRawSync, useStore } from 'jotai/react';
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { reducedMotionAtom } from '../../motion/reducedMotion.ts';
import { createTheme } from '../../theme/themes.ts';
import { playbackAtom } from '../playback.ts';
import { LEAD_S, transitionTime, type TransitionCue } from './transitionCue.ts';
import { glowFrames, keyframesOf, spanOf } from './transitionFrames.ts';

/** 与播放位置相差超过这么多毫秒才重新对准；进度事件约 100 毫秒一拍，逐拍对准会来回微动 */
const DRIFT_MS = 150;
/** 换曲后按换曲的时刻推算，它与声音能差两百毫秒，放宽到这么多，免得光往回跳 */
const SWITCH_DRIFT_MS = 500;

/**
 * 播放过渡的动画：`root` 所在的 `data-light-scope` 里，带 `data-light` 的元素各按 `glowFrames` 里同名的一份走，
 * 时间跟着播放位置，暂停时停住。只用透明度与变换，由浏览器的合成线程推进
 *
 * 两首的颜色写进 `root` 的样式变量：`--from`、`--to` 是线的颜色，`--from-light`、`--to-light` 是光的颜色。
 * 所在的面用中性色画进度线时（`--line-neutral`），换曲前后线都是同一个颜色，只有光带封面的颜色
 */
export function useTransitionMotion(root: RefObject<HTMLElement | null>, cue: TransitionCue): void {
  const store = useStore();
  const calm = useAtomValueRawSync(reducedMotionAtom);
  const latest = useRef(cue);
  const line = useRef<string | null>(null);

  useLayoutEffect(() => {
    latest.current = cue;
    const node = root.current;
    if (!node) return;
    const style = getComputedStyle(node);
    // 换曲后页面的强调色就是下一首的了，上一首的只在挂上的那一刻取
    line.current ??= style.getPropertyValue('--accent');
    const dark = style.colorScheme.includes('dark');
    const neutral = style.getPropertyValue('--line-neutral') !== '';
    const { from, to } = cue.ramps;
    node.dataset['tone'] = dark ? 'dark' : 'light';
    const colors = {
      '--from': line.current,
      '--to':
        neutral || from === to
          ? line.current
          : createTheme(dark ? 'dark' : 'light', to).colorBrandForeground1,
      // 浅色的底上最亮的一档散开后看不见
      '--from-light': from[dark ? 120 : 100],
      '--to-light': to[dark ? 120 : 100],
    };
    for (const [name, color] of Object.entries(colors)) node.style.setProperty(name, color);
  }, [root, cue]);

  useLayoutEffect(() => {
    const node = root.current;
    if (!node) return;
    const parts = glowFrames(latest.current, calm);
    const span = spanOf(latest.current);
    const running: Animation[] = [];
    const scope = node.closest('[data-light-scope]') ?? node.parentElement ?? node;
    for (const part of scope.querySelectorAll<HTMLElement>('[data-light]')) {
      const frame = parts[part.dataset['light'] ?? ''];
      if (!frame) continue;
      const keyframes = keyframesOf(latest.current, frame);
      running.push(part.animate(keyframes, { duration: span, fill: 'both' }));
    }
    const follow = () => {
      const playback = store.get(playbackAtom);
      const time = transitionTime(latest.current, playback, performance.now());
      if (time === null) return;
      const at = Math.min(span, Math.max(0, (time + LEAD_S) * 1000));
      const drift = latest.current.switchedAt === null ? DRIFT_MS : SWITCH_DRIFT_MS;
      for (const animation of running) {
        if (Math.abs(Number(animation.currentTime) - at) > drift) animation.currentTime = at;
        // 已经放完的不动：暂停再播放会从头重放
        const { playState } = animation;
        if (playback.state !== 'playing') {
          if (playState === 'running') animation.pause();
        } else if (playState === 'paused') animation.play();
      }
    };
    follow();
    const off = store.sub(playbackAtom, follow);
    return () => {
      off();
      for (const animation of running) animation.cancel();
    };
  }, [root, store, calm]);
}
