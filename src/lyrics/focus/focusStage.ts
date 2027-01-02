import { REDUCED_MOTION_MS } from '../../motion/timing.ts';
import type { LyricsClockFace } from '../lyricsDriver.ts';
import { depthMotion, sweepWords } from './depthMotion.ts';
import { focusSegmentAt, focusSegmentsOf, type FocusCue, type FocusSegment } from './focusCues.ts';
import { playDots } from './focusDots.ts';
import { buildLine, element, fitWords, type FocusLine } from './focusLine.ts';
import { retireWords, type FocusMotion } from './focusMotion.ts';
import { stageMotion } from './stageMotion.ts';
import styles from './FocusLyrics.module.css';

/** 换句动效：`depth` 是透视纵深，`stage` 是舞台 */
export const FOCUS_MOTIONS = ['depth', 'stage'] as const;
export type FocusMotionName = (typeof FOCUS_MOTIONS)[number];

const MOTIONS: Readonly<Record<FocusMotionName, FocusMotion>> = {
  depth: depthMotion,
  stage: stageMotion,
};

/** 减弱动效：没有位移、缩放与模糊，字的扫亮保留 */
const stillMotion: FocusMotion = {
  letters: () => false,
  tail: 1,
  spill: 0,
  sing: (_line, sung, origin) =>
    sung.flatMap(({ voice, words }) => sweepWords(voice, words, origin, false)),
  enter: () => undefined,
  leave: (line) =>
    line.root.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: REDUCED_MOTION_MS,
      fill: 'forwards',
    }).finished,
};

/** 直接压在桌面上显示：字号固定，已唱与未唱用两种颜色，字下面垫阴影。颜色与阴影由使用方经 CSS 变量给出 */
export interface FocusOverlay {
  /** 字号，CSS 像素。放不下时缩小，不小于 `minFont` */
  readonly fontSize: number;
  readonly minFont: number;
  /** 一句连同小字最多多高，CSS 像素 */
  readonly maxHeight: number;
}

export interface FocusSettings {
  readonly cues: readonly FocusCue[];
  readonly motion: FocusMotionName;
  readonly reduced: boolean;
  /** 相对缺省字号的倍数。给出 `overlay` 时不用 */
  readonly scale: number;
  readonly overlay?: FocusOverlay | undefined;
  /** 下一句开唱前就提前进场，缺省提前 */
  readonly advance?: boolean | undefined;
  /** 歌词的播放校正，秒；正值延后显示 */
  readonly offset: number;
  readonly fontFamily: string;
  /** 为 null 时用粗体 */
  readonly fontWeight: number | null;
  /** 未唱的字的不透明度，0 到 1 */
  readonly unsung: number;
  /** 译文字号相对正文的倍数 */
  readonly translationSize: number;
  /** 换句的倍速，大于 1 更快。短句仍另行加快，见 `rushOf` */
  readonly speed: number;
  /** 间奏时显示三个圆点；为假时间奏留空 */
  readonly interlude: boolean;
}

export interface FocusStage {
  update(settings: FocusSettings): void;
  /** 首次看得见时由下方升起。看不见时停掉动画与计时，移除这一句；再看得见时按当前位置直接显示到位 */
  setActive(active: boolean): void;
  dispose(): void;
}

/** 字号取画面宽的 7.4% 与高的 15% 中较小的一个 */
const FONT_WIDTH = 0.074;
const FONT_HEIGHT = 0.15;
const MIN_FONT = 24;
/** 一句连同译文最多占画面高度的比例 */
const MAX_HEIGHT = 0.7;
/** 译文排在画面底部时，给它留出位置 */
const MAX_HEIGHT_FOOT = 0.56;

/** 首次显示时整个画面由下方升起：起点在画面高的几成处，毫秒 */
const RISE = 0.14;
const RISE_MS = 900;
const RISE_FADE = 500;
/** 等原来的画面先淡出一些再升起 */
const RISE_DELAY = 120;

/** 时钟校准退回上一句的末尾、差距不超过这么久时，仍留在当前句，秒 */
const STEP_BACK = 0.3;

/** 跳到间奏里、离下一句进场不到这么久时不显示圆点，免得还没点亮就收掉 */
const DOTS_LEAST = 2400;
/** 间奏途中跳走时直接淡出 */
const DOTS_LEAVE = 250;

/** 此刻画面上的一句或间奏圆点 */
interface Shown {
  readonly segment: FocusSegment;
  readonly root: HTMLElement;
  /** 跟着播放位置走的动画，`origin` 是它们的 0 时刻，秒 */
  readonly sung: readonly Animation[];
  readonly origin: number;
  readonly line: FocusLine | null;
}

/** 换了一份歌词后，两句是不是同一句：只有译文、音译或显示设置不同 */
const sameCue = (a: FocusSegment['show'], b: FocusSegment['show']): boolean =>
  a === b ||
  (a !== null &&
    b !== null &&
    typeof a === 'object' &&
    typeof b === 'object' &&
    a.start === b.start &&
    a.text === b.text);

/**
 * 在 `host` 里一次显示一句歌词，按播放时钟换句。
 *
 * 一句的动画在建立时全部排好，由浏览器推进，这里只在换句、暂停、跳转与尺寸变化时运行。
 * 扫亮跟着播放位置，暂停时停住；进场与退场按实际时间，暂停中也播完。
 * 显示着的这一句的宽高写在 `host` 的 `data-focus-box` 上（CSS 像素，居中），没有时移除
 */
export function startFocusStage(host: HTMLElement, clock: LyricsClockFace): FocusStage {
  let settings: FocusSettings | null = null;
  let segments: readonly FocusSegment[] = [];
  let active = false;
  let shown: Shown | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let size = { width: 0, height: 0 };
  const leaving = new Set<HTMLElement>();

  const position = (): number => clock.position() - (settings?.offset ?? 0);
  const baseFont = ({ scale, overlay }: FocusSettings): number =>
    overlay?.fontSize ?? Math.min(size.width * FONT_WIDTH, size.height * FONT_HEIGHT) * scale;

  /** 移除一层，连同里面还在播的动画 */
  function drop(root: HTMLElement): void {
    for (const animation of root.getAnimations({ subtree: true })) animation.cancel();
    root.remove();
    leaving.delete(root);
  }

  /** 把扫亮对准播放位置。直接写开始时刻：对已播完的动画调 `play()` 会从头重播 */
  function align({ sung, origin }: Shown, at: number): void {
    const elapsed = (at - origin) * 1000;
    const startTime = performance.now() - elapsed;
    for (const animation of sung) {
      if (clock.state === 'playing') animation.startTime = startTime;
      else {
        animation.pause();
        animation.currentTime = elapsed;
      }
    }
  }

  /** 按倍速播放 `run` 在这一句上新建的动画。原有的不动：旧句的进场可能还没播完 */
  function paced<T>(root: HTMLElement, { speed, reduced }: FocusSettings, run: () => T): T {
    if (speed === 1 || reduced) return run();
    const before = new Set(root.getAnimations({ subtree: true }));
    const result = run();
    for (const animation of root.getAnimations({ subtree: true })) {
      if (!before.has(animation)) animation.playbackRate = speed;
    }
    return result;
  }

  function motionOf({ motion, reduced }: FocusSettings): FocusMotion {
    return reduced ? stillMotion : MOTIONS[motion];
  }

  /** `settle` 为真时原地重排，圆点直接在场 */
  function buildDots(segment: FocusSegment, now: FocusSettings, settle: boolean): Shown {
    const root = element(styles.line);
    const dots = element(styles.dots);
    root.style.fontSize = `${baseFont(now)}px`;
    root.append(dots);
    host.append(root);
    const sung = playDots(root, dots, segment, now.reduced, settle);
    return { segment, root, sung, origin: segment.from, line: null };
  }

  function buildShown(segment: FocusSegment, now: FocusSettings, settle: boolean): Shown | null {
    const { show } = segment;
    if (show === null) return null;
    if (show === 'interlude') return now.interlude ? buildDots(segment, now, settle) : null;
    const { overlay } = now;
    const motion = motionOf(now);
    const line = buildLine(host, show, {
      fontSize: baseFont(now),
      footSize: now.translationSize,
      letters: motion.letters,
      minFont: overlay?.minFont ?? MIN_FONT,
      maxHeight: overlay?.maxHeight ?? size.height * (show.foot ? MAX_HEIGHT_FOOT : MAX_HEIGHT),
      shade: overlay !== undefined,
    });
    const voices = line.voices.map((voice) => ({
      voice,
      words: fitWords(voice.words, segment.to + motion.spill / now.speed, motion.tail),
    }));
    const sung = motion.sing(line, voices, segment.from);
    if (overlay) sung.push(...voices.flatMap((voice) => retireWords(voice, segment.from)));
    return { segment, root: line.root, sung, origin: segment.from, line };
  }

  function dismiss(old: Shown, after: number | null, room: number, now: FocusSettings): void {
    leaving.add(old.root);
    const { line } = old;
    const gone = line
      ? paced(old.root, now, () => motionOf(now).leave(line, after, room * now.speed))
      : old.root.animate([{ opacity: 0 }], {
          duration: now.reduced ? REDUCED_MOTION_MS : DOTS_LEAVE,
          fill: 'forwards',
        }).finished;
    void gone.then(
      () => drop(old.root),
      () => undefined,
    );
  }

  function writeBox(): void {
    if (!shown) delete host.dataset['focusBox'];
    else if (shown.line)
      host.dataset['focusBox'] = `${Math.round(shown.line.width)} ${Math.round(shown.line.height)}`;
    else {
      const font = Number.parseFloat(shown.root.style.fontSize);
      host.dataset['focusBox'] = `${Math.round(font * 2.34)} ${Math.round(font * 0.5)}`;
    }
  }

  function clear(): void {
    clearTimeout(timer);
    for (const root of leaving) drop(root);
    if (shown) drop(shown.root);
    shown = null;
    writeBox();
  }

  /**
   * 按此刻的位置显示该显示的一段，并定好下一次换句。`settle` 为真时原地重排，不播进退场；
   * `steady` 为真时忽略时钟校准造成的小幅后退
   */
  function sync(settle = false, steady = true): void {
    clearTimeout(timer);
    if (!active || !settings || size.width === 0 || size.height === 0) return;
    let at = position();
    if (steady && shown && at < shown.origin && shown.origin - at < STEP_BACK) at = shown.origin;
    const segment = focusSegmentAt(segments, at);
    if (!segment) {
      clear();
      return;
    }
    const old = shown;
    if (settle || old?.segment !== segment) {
      const late = segment.show === 'interlude' && (segment.to - at) * 1000 < DOTS_LEAST;
      shown = late && !(settle && old) ? null : buildShown(segment, settings, settle);
      if (settle) {
        for (const root of leaving) drop(root);
        if (old) drop(old.root);
      } else {
        const before = old?.line?.height ?? null;
        const line = shown?.line ?? null;
        const room = segment.to - at;
        const now = settings;
        if (old) dismiss(old, line?.height ?? null, room, now);
        if (line) paced(line.root, now, () => motionOf(now).enter(line, before, room * now.speed));
      }
      writeBox();
    }
    if (shown) align(shown, at);
    if (clock.state === 'playing' && Number.isFinite(segment.to)) {
      timer = setTimeout(() => sync(), Math.max(0, (segment.to - at) * 1000) + 2);
    }
  }

  const relayout = (): void => {
    if (shown) sync(true);
  };
  const observer = new ResizeObserver(() => {
    const next = { width: host.clientWidth, height: host.clientHeight };
    if (next.width === size.width && next.height === size.height) return;
    size = next;
    sync(true);
  });
  observer.observe(host);
  // 字体晚到时按新字形重排
  document.fonts.addEventListener('loadingdone', relayout);
  const offClock = clock.onChange(({ reason }) => sync(false, reason !== 'seek'));
  let risen = false;

  return {
    update(next) {
      const last = settings;
      settings = next;
      host.style.fontFamily = next.fontFamily;
      if (next.fontWeight === null) host.style.removeProperty('--focus-weight');
      else host.style.setProperty('--focus-weight', String(next.fontWeight));
      host.style.setProperty('--focus-unsung', String(next.unsung));
      host.style.setProperty('--focus-sub', `${next.translationSize}em`);
      if (!last || last.cues !== next.cues || last.advance !== next.advance) {
        segments = focusSegmentsOf(next.cues, next.advance);
      }
      const upcoming = focusSegmentAt(segments, position());
      // 还是同一句时原地重排；换了曲目或歌词时照常退场、进场
      sync(shown !== null && upcoming !== null && sameCue(shown.segment.show, upcoming.show));
    },
    setActive(next) {
      if (next === active) return;
      active = next;
      if (!active) {
        clear();
        return;
      }
      size = { width: host.clientWidth, height: host.clientHeight };
      sync(true);
      if (risen) return;
      risen = true;
      if (settings?.reduced) return;
      const timing = { delay: RISE_DELAY, fill: 'backwards' } as const;
      host.animate([{ opacity: 0 }, { opacity: 1 }], { ...timing, duration: RISE_FADE });
      host.animate([{ transform: `translateY(${RISE * size.height}px)` }, { transform: 'none' }], {
        ...timing,
        duration: RISE_MS,
        easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
      });
    },
    dispose() {
      active = false;
      clear();
      offClock();
      observer.disconnect();
      document.fonts.removeEventListener('loadingdone', relayout);
    },
  };
}
