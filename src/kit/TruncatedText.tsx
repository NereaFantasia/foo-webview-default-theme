import { useAtomValueRawSync } from 'jotai/react';
import {
  useEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type ReactNode,
  type RefObject,
} from 'react';
import { reducedMotionAtom } from '../motion/reducedMotion.ts';
import {
  MARQUEE_MIN_OVERFLOW,
  MARQUEE_REST_MS,
  conveyorCycle,
  type MarqueeCycle,
} from './marquee.ts';
import styles from './TruncatedText.module.css';

export interface TruncatedTextProps extends Omit<HTMLAttributes<HTMLSpanElement>, 'children'> {
  readonly text: string;
  /** 图文混排时排进这一行的内容；给了它，`text` 只用作悬停提示的全文 */
  readonly children?: ReactNode;
  /** 放不下时按传送带定时滚动（`useMarquee`）；减弱动效时照旧只截断 */
  readonly scroll?: boolean;
  /** 滚动速度，CSS 像素每秒；缺省是播放栏那一档，大字用 `marqueeSpeedFor(字号)` */
  readonly speed?: number;
  /** 指针悬停或键盘聚焦在这一行上时暂停滚动，离开后接着滚 */
  readonly pauseOnHover?: boolean;
  /** 最多排几行，缺省 1。大于 1 时排不下的行截掉、末行加省略号，不滚动 */
  readonly lines?: number;
}

/**
 * 会被截断的字（播放栏、迷你播放器与沉浸视图里的曲名、艺人与专辑，多行的见 `lines`）：放不下时截断、右缘渐隐，
 * 悬停出全文（`TextTips`）；放得下时既不渐隐也不出提示。`scroll` 时放不下的字后面隔 2 个字宽接一份相同的字，
 * 整行左移一圈再回到原点，第二份字只在放不下时才画，放得下与减弱动效时都只有一份。外面给的 `className` 管字号、
 * 颜色与在行里怎么伸缩，`data-*` 原样落在外层 `<span>` 上
 */
export function TruncatedText({
  text,
  children,
  scroll = false,
  speed,
  pauseOnHover = false,
  lines = 1,
  className,
  style,
  ...rest
}: TruncatedTextProps) {
  const clip = useRef<HTMLSpanElement>(null);
  const inner = useRef<HTMLSpanElement>(null);
  const lead = useRef<HTMLSpanElement>(null);
  const tail = useRef<HTMLSpanElement>(null);
  // 画不画第二份字取决于此刻在不在滚
  const moving = useMoving(clip, lead, text, scroll);
  useMarquee({ clip, inner, lead, tail }, text, moving, speed, pauseOnHover);
  // 次份排在间隔之后、不在行首，开头的空白不会像首份那样被丢弃，两份的字就差一个空格宽
  const content = children ?? text.trimStart();
  return lines > 1 ? (
    <span
      ref={clip}
      data-tip={text}
      className={`${styles.lines} ${className ?? ''}`}
      style={{ ...style, WebkitLineClamp: lines }}
      {...rest}
    >
      {content}
    </span>
  ) : (
    <span
      ref={clip}
      className={`${styles.clip} ${className ?? ''}`}
      style={style}
      data-tip={text}
      data-conveyor={moving || undefined}
      {...rest}
    >
      <span ref={inner} className={styles.text}>
        <span ref={lead} className={styles.copy}>
          {content}
        </span>
        {moving && (
          <>
            <span className={styles.gap} aria-hidden />
            <span ref={tail} className={styles.copy} aria-hidden>
              {content}
            </span>
          </>
        )}
      </span>
    </span>
  );
}

/**
 * 这一行此刻在不在滚：字比裁切层宽出 `MARQUEE_MIN_OVERFLOW` 以上。减弱动效或不滚时没有。画了第二份字之后
 * 整行的宽翻倍，不能再拿它判断放不放得下，所以按首份字的宽（`measured`）判
 */
function useMoving(
  clip: RefObject<HTMLElement | null>,
  measured: RefObject<HTMLElement | null>,
  content: string,
  enabled: boolean,
): boolean {
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const active = enabled && !reduced;
  const [moving, setMoving] = useState(false);
  useEffect(() => {
    const outer = clip.current;
    const first = measured.current;
    if (!active || !outer || !first) {
      setMoving(false);
      return;
    }
    const measure = () => setMoving(first.offsetWidth - outer.clientWidth >= MARQUEE_MIN_OVERFLOW);
    const observer = new ResizeObserver(measure);
    observer.observe(outer);
    observer.observe(first);
    return () => observer.disconnect();
  }, [clip, measured, content, active]);
  return moving && active;
}

/** 传送带的各层：`clip` 裁切，`inner` 是整行，`lead` 是首份字，`tail` 是接在后面的次份，滚动时才有 `tail` */
interface MarqueeParts {
  readonly clip: RefObject<HTMLElement | null>;
  readonly inner: RefObject<HTMLElement | null>;
  readonly lead: RefObject<HTMLElement | null>;
  readonly tail: RefObject<HTMLElement | null>;
}

/**
 * 放不下的一行字定时滚动（节奏见 `marquee.ts`），`enabled` 为假时不滚。整行的宽与裁切层的宽一变（换曲、
 * 窗口缩放、字体到位）就按新的量从头来。`content` 是这一行的字：换了字即便宽度碰巧不变也要从头来。
 * 一圈是两份字的左缘之差占整行宽的比例，量到小数；两个量都取屏幕上的尺寸，祖先的缩放在比值里抵消
 *
 * 每一轮是一段播完即止的动画，开头的停顿用定时器等：停着的时候页面上没有这一行的动画，遮罩动画不能交给
 * 合成线程，一直挂着就每一帧都要重算样式。`pauseOnHover` 时悬停或聚焦期间暂停，起点遇到仍在悬停就停在开头
 */
function useMarquee(
  parts: MarqueeParts,
  content: string,
  enabled: boolean,
  speed: number | undefined,
  pauseOnHover: boolean,
): void {
  const { clip, inner: text, lead, tail } = parts;
  useEffect(() => {
    const outer = clip.current;
    const inner = text.current;
    if (!enabled || !outer || !inner) return;
    let running: Animation[] = [];
    let rest: ReturnType<typeof setTimeout> | undefined;
    let hovered = false;
    let focused = false;
    const held = () => hovered || focused;
    const sync = () => {
      for (const animation of running) {
        if (held()) animation.pause();
        else animation.play();
      }
    };
    const stop = () => {
      clearTimeout(rest);
      for (const animation of running) animation.cancel();
      running = [];
    };
    const play = (cycle: MarqueeCycle) => {
      const timing = { duration: cycle.duration };
      const current = [inner.animate(cycle.text, timing), outer.animate(cycle.mask, timing)];
      // 两段从同一刻起算，遮罩与位移才对得上
      const now = document.timeline.currentTime;
      for (const animation of current) animation.startTime = now;
      running = current;
      if (held()) sync();
      // 取消时这个 promise 以 AbortError 落空，那时已经有新的一轮或整个停了，不用接着排
      current[0]?.finished.then(
        () => {
          if (running !== current) return;
          running = [];
          rest = setTimeout(() => play(cycle), MARQUEE_REST_MS);
        },
        () => undefined,
      );
    };
    const restart = () => {
      stop();
      // 位移不改变排版宽度，滚动中量到的仍是整行的原宽
      const first = lead.current;
      const second = tail.current;
      const span = inner.getBoundingClientRect().width;
      if (!first || !second || !(span > 0)) return;
      const share =
        (second.getBoundingClientRect().left - first.getBoundingClientRect().left) / span;
      const cycle = conveyorCycle(share, inner.offsetWidth, speed);
      if (cycle) rest = setTimeout(() => play(cycle), MARQUEE_REST_MS);
    };
    const observer = new ResizeObserver(restart);
    observer.observe(outer);
    observer.observe(inner);
    const listeners = new AbortController();
    if (pauseOnHover) {
      const watch = (type: string, set: (value: boolean) => void, value: boolean) =>
        outer.addEventListener(
          type,
          () => {
            set(value);
            sync();
          },
          { signal: listeners.signal },
        );
      watch('pointerenter', (value) => (hovered = value), true);
      watch('pointerleave', (value) => (hovered = value), false);
      watch('focusin', (value) => (focused = value), true);
      watch('focusout', (value) => (focused = value), false);
    }
    return () => {
      observer.disconnect();
      listeners.abort();
      stop();
    };
  }, [clip, text, lead, tail, content, enabled, speed, pauseOnHover]);
}
