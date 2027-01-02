import { FULL_REST, spring } from '../../motion/spring.ts';
import { sweepWords } from '../focus/depthMotion.ts';
import { focusSegmentsOf, type FocusCue, type FocusWord } from '../focus/focusCues.ts';
import { playDots } from '../focus/focusDots.ts';
import focusStyles from '../focus/FocusLyrics.module.css';
import {
  addShade,
  element,
  fitWords,
  layVoice,
  placeVoice,
  type LaidVoice,
} from '../focus/focusLine.ts';
import { retireWords, STRONG_FROM } from '../focus/focusMotion.ts';
import type { LyricsClockFace } from '../lyricsDriver.ts';
import type { DesktopMultiMotion } from './desktopLyricsPrefs.ts';
import styles from './ScrollLyrics.module.css';

export interface ScrollSettings {
  /** 各句歌词，按开始时间排列 */
  readonly cues: readonly FocusCue[];
  /** 字号，CSS 像素 */
  readonly fontSize: number;
  readonly motion: DesktopMultiMotion;
  readonly reduced: boolean;
  /** 歌词的播放校正，秒；正值延后显示 */
  readonly offset: number;
  /** 上一行唱完后，新的一行开唱前就提前到位 */
  readonly advance: boolean;
  /** 离窗口上下沿这么远以内的行照常画，CSS 像素 */
  readonly overscan: number;
}

export interface ScrollStage {
  update(settings: ScrollSettings): void;
  /** 看不见时停掉动画与计时；再看得见时按当前位置直接显示到位 */
  setActive(active: boolean): void;
  /** 滚轮翻看，CSS 像素。停手 `BROWSE_MS` 后回到当前行 */
  wheel(delta: number): void;
  dispose(): void;
}

/** 换行的移动。弹簧采样成 `linear()`，由合成线程推进 */
const MOVE = spring(0.86, 0.63, FULL_REST);
/** 当前行以下的各行依次晚动这么久，最多晚 `STAGGER_ROWS` 行，毫秒 */
const STAGGER = 45;
const STAGGER_ROWS = 8;
const BROWSE_MOVE_MS = 140;
/** 停手这么久后回到当前行，毫秒 */
const BROWSE_MS = 3200;
/** 离当前行 0、1、2、3 行及更远时的不透明度，都比当前行未唱的字淡；翻看时各行一样，都看得清 */
const LEVELS = [1, 0.44, 0.34, 0.26] as const;
const BROWSE_LEVEL = 0.82;
/** 非当前行缩小到多少 */
const REST_SCALE = 0.95;
/** 模糊按离当前行的行数递增，CSS 像素 */
const BLUR_FIRST = 0.4;
const BLUR_STEP = 0.7;
const BLUR_MOST = 4;
/** 新的一行最多提前这么久到位，秒；上一行没唱完时不提前 */
const LEAD = 0.35;
/** 换行后，上一行已唱的颜色淡去的时间，毫秒 */
const FADE_MS = 320;
/** 间奏圆点一行的高，相对字号 */
const DOTS_HEIGHT = 1.5;

/** 一行歌词，或一段间奏（`cue` 为 null，轮到它时才占位置） */
interface Row {
  readonly root: HTMLElement;
  readonly cue: FocusCue | null;
  /** 轮到它与唱完的播放位置，秒 */
  readonly from: number;
  readonly to: number;
  readonly voices: readonly LaidVoice[];
  /** 排版高度，CSS 像素 */
  height: number;
  /** 此刻的上沿，CSS 像素；还没排过时为 null */
  top: number | null;
}

/** 长音的词拆成字母，各自起伏 */
const letters = ({ start, end }: FocusWord): boolean => end - start > STRONG_FROM;

/** 建各行，各行的起止首尾相接。间奏的起止取 `focusSegmentsOf` 的判定，与单句一致 */
function buildRows(
  cues: readonly FocusCue[],
  advance: boolean,
  onPick: (cue: FocusCue) => void,
): Row[] {
  const breaks = focusSegmentsOf(cues, advance).filter(({ show }) => show === 'interlude');
  const rows: Row[] = [];
  let sungTo = -Infinity;
  let pause = 0;
  const row = (rest: Pick<Row, 'root' | 'cue' | 'from' | 'to' | 'voices'>): void => {
    rows.push({ ...rest, height: 0, top: null });
  };
  for (const cue of cues) {
    let from = advance ? Math.max(cue.start - LEAD, Math.min(sungTo, cue.start)) : cue.start;
    const gap = breaks[pause];
    if (gap && gap.to <= cue.start) {
      pause += 1;
      const root = element(styles.row);
      root.dataset['dots'] = '';
      row({ root, cue: null, from: gap.from, to: gap.to, voices: [] });
      from = gap.to;
    }
    const root = element(styles.row);
    const voices = [layVoice(cue, undefined, letters)];
    if (cue.backing) voices.push(layVoice(cue.backing, focusStyles.backing, letters));
    voices.forEach(addShade);
    root.append(
      ...voices.map(({ main }) => main),
      ...cue.subs.map((text) => element(focusStyles.sub, text)),
    );
    root.addEventListener('click', () => onPick(cue));
    row({ root, cue, from, to: cue.end, voices });
    sungTo = cue.end;
  }
  return rows;
}

/**
 * 在 `host` 里逐行滚动歌词，当前行逐字扫亮。行的移动、淡显与扫亮都由浏览器推进，这里只在换行、暂停、跳转、
 * 翻看与尺寸变化时运行。点一行时以这一行的开始时刻（歌词时间，秒）调用 `onSeek`
 */
export function startScrollStage(
  host: HTMLElement,
  clock: LyricsClockFace,
  onSeek: (seconds: number) => void,
): ScrollStage {
  let settings: ScrollSettings | null = null;
  let rows: readonly Row[] = [];
  let current = -1;
  let active = false;
  /** 当前行跟着播放位置走的动画，`origin` 是它们的 0 时刻，秒 */
  let sung: Animation[] = [];
  /** 其中撤掉未唱字的那几个，换行时先取消，让未唱的字回来接住淡去的颜色 */
  let retired: Animation[] = [];
  let origin = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** 翻看时离当前行多远，CSS 像素 */
  let browse = 0;
  let browsing: ReturnType<typeof setTimeout> | undefined;
  let size = { width: 0, height: 0 };
  const fading = new Set<ReturnType<typeof setTimeout>>();
  host.style.setProperty('--scroll-ease', MOVE.easing);

  const position = (): number => clock.position() - (settings?.offset ?? 0);

  function after(ms: number, run: () => void): void {
    const handle = setTimeout(() => {
      fading.delete(handle);
      run();
    }, ms);
    fading.add(handle);
  }

  /** 把扫亮对准播放位置。直接写开始时刻：对已播完的动画调 `play()` 会从头重播 */
  function align(at: number): void {
    const elapsed = (at - origin) * 1000;
    for (const animation of sung) {
      if (clock.state === 'playing') animation.startTime = performance.now() - elapsed;
      else {
        animation.pause();
        animation.currentTime = elapsed;
      }
    }
  }

  /** 撤掉当前行的扫亮。`settle` 为真时立即撤掉，否则已唱的颜色淡去后再撤 */
  function dim(row: Row, settle: boolean): void {
    const old = sung;
    const extra = row.cue
      ? row.voices.flatMap(({ main, base }) =>
          Array.from(main.children).filter((node) => node !== base),
        )
      : Array.from(row.root.children);
    const clear = (): void => {
      for (const animation of old) animation.cancel();
      for (const node of extra) node.remove();
    };
    sung = [];
    for (const animation of retired) animation.cancel();
    retired = [];
    delete row.root.dataset['on'];
    if (settle) {
      clear();
      return;
    }
    for (const node of extra)
      node.animate([{ opacity: 0 }], { duration: FADE_MS, fill: 'forwards' });
    after(FADE_MS, clear);
  }

  function light(row: Row, next: Row | undefined, now: ScrollSettings, settle: boolean): void {
    row.root.dataset['on'] = '';
    origin = row.from;
    if (!row.cue) {
      const swell = element(undefined);
      const dots = element(styles.dots);
      swell.append(dots);
      row.root.append(swell);
      sung = playDots(swell, dots, row, now.reduced, settle);
      return;
    }
    sung = row.voices.flatMap((laid) => {
      const voice = placeVoice(laid);
      const words = fitWords(voice.words, next?.from ?? Infinity, 1);
      retired.push(...retireWords({ voice, words }, origin));
      return sweepWords(voice, words, origin, !now.reduced);
    });
    sung.push(...retired);
  }

  /** 各行就位。`settle` 为真时直接到位，不播移动 */
  function arrange(now: ScrollSettings, settle: boolean): void {
    const { scale, blur, hidePassedLines, alignPosition } = now.motion;
    const heightOf = (row: Row, index: number): number =>
      row.cue ? row.height : index === current ? now.fontSize * DOTS_HEIGHT : 0;
    let whole = 0;
    const tops = rows.map((row, index) => {
      const top = whole;
      whole += heightOf(row, index);
      return top;
    });
    const at = rows[current];
    const centre = (tops[current] ?? 0) + (at ? heightOf(at, current) / 2 : 0);
    browse = Math.min(Math.max(0, whole - centre), Math.max(-centre, browse));
    const base = size.height * alignPosition - centre - browse;
    const loose = browsing !== undefined;
    const rest = scale ? REST_SCALE : 1;
    rows.forEach((row, index) => {
      const { root, top: from } = row;
      const top = (tops[index] ?? 0) + base;
      const near = (y: number): boolean =>
        y < size.height + now.overscan && y + row.height > -now.overscan;
      const place = (y: number, factor: number): string =>
        `translate3d(0, ${y.toFixed(1)}px, 0) scale(${factor})`;
      row.top = top;
      if (!near(top) && (from === null || !near(from))) {
        root.dataset['far'] = '';
        return;
      }
      const quick = settle || now.reduced;
      if (root.dataset['far'] !== undefined) {
        // 刚进入视野的行从原来的位置动起，不从更早一次的位置飞过来
        root.style.transform = place(quick ? top : (from ?? top), rest);
        void root.offsetHeight;
        delete root.dataset['far'];
      }
      const distance = Math.abs(index - current);
      const level = LEVELS[Math.min(distance, LEVELS.length - 1)] ?? 1;
      const passed = hidePassedLines && index < current && !loose;
      root.style.setProperty('--scroll-move', `${quick ? 0 : loose ? BROWSE_MOVE_MS : MOVE.ms}ms`);
      root.style.setProperty(
        '--scroll-wait',
        `${quick || loose ? 0 : Math.min(STAGGER_ROWS, Math.max(0, index - current + 1)) * STAGGER}ms`,
      );
      root.style.transform = place(top, distance === 0 ? 1 : rest);
      root.style.opacity = String(passed ? 0 : distance > 0 && loose ? BROWSE_LEVEL : level);
      root.style.filter =
        blur && !loose && distance > 0
          ? `blur(${Math.min(BLUR_MOST, BLUR_FIRST + distance * BLUR_STEP).toFixed(1)}px)`
          : '';
    });
  }

  /** 按此刻的位置换到该唱的一行，并定好下一次换行 */
  function sync(settle = false): void {
    clearTimeout(timer);
    if (!active || !settings || size.height === 0 || rows.length === 0) return;
    const at = position();
    let index = 0;
    while (index + 1 < rows.length && (rows[index + 1]?.from ?? Infinity) <= at) index += 1;
    const row = rows[index];
    const next = rows[index + 1];
    if (index !== current) {
      const old = rows[current];
      if (old) dim(old, settle);
      current = index;
      if (row) light(row, next, settings, settle);
      arrange(settings, settle);
    }
    align(at);
    if (clock.state === 'playing' && next)
      timer = setTimeout(() => sync(), Math.max(0, (next.from - at) * 1000) + 2);
  }

  function stop(): void {
    clearTimeout(timer);
    clearTimeout(browsing);
    browsing = undefined;
    browse = 0;
    const old = rows[current];
    if (old) dim(old, true);
    current = -1;
  }

  /** 字号、宽度或字体变了：量一遍各行，按新的排版直接到位 */
  function relayout(): void {
    size = { width: host.clientWidth, height: host.clientHeight };
    if (!active) return;
    stop();
    for (const row of rows) if (row.cue) row.height = row.root.offsetHeight;
    sync(true);
  }

  const observer = new ResizeObserver(() => {
    const { clientWidth: width, clientHeight: height } = host;
    if (width !== size.width) relayout();
    else if (height !== size.height) {
      size = { width, height };
      if (active && settings) arrange(settings, true);
    }
  });
  observer.observe(host);
  // 字体晚到时按新字形重排
  document.fonts.addEventListener('loadingdone', relayout);
  const offClock = clock.onChange(() => sync());

  return {
    update(next) {
      const last = settings;
      const replaced = last?.cues !== next.cues || last.advance !== next.advance;
      if (replaced) stop();
      settings = next;
      host.style.fontSize = `${next.fontSize}px`;
      if (replaced) {
        rows = buildRows(next.cues, next.advance, (cue) => onSeek(cue.start));
        host.replaceChildren(...rows.map(({ root }) => root));
      }
      if (replaced || last?.fontSize !== next.fontSize || last.reduced !== next.reduced) relayout();
      else if (active) {
        sync();
        arrange(next, false);
      }
    },
    setActive(value) {
      if (value === active) return;
      active = value;
      if (active) relayout();
      else stop();
    },
    wheel(delta) {
      if (!active || !settings) return;
      browse += delta;
      clearTimeout(browsing);
      browsing = setTimeout(() => {
        browsing = undefined;
        browse = 0;
        if (settings) arrange(settings, false);
      }, BROWSE_MS);
      arrange(settings, false);
    },
    dispose() {
      stop();
      active = false;
      for (const handle of fading) clearTimeout(handle);
      offClock();
      observer.disconnect();
      document.fonts.removeEventListener('loadingdone', relayout);
      host.replaceChildren();
    },
  };
}
