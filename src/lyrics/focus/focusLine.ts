import type { FocusCue, FocusText, FocusWord } from './focusCues.ts';
import styles from './FocusLyrics.module.css';

/** 行高，相对正文字号；与 `FocusLyrics.module.css` 的取值一致 */
const LINE_HEIGHT = 1.28;
/** 正文最多排几行，放不下就缩小字号 */
const MAX_ROWS = 2;
const SHRINK = 0.92;
/** 译文最小的字号，与 `.sub` 相同（CSS 像素） */
const FOOT_MIN = 15;
/** 单独成句的和声相对主唱的字号 */
const QUIET = 0.7;

/** 词在正文里的位置，CSS 像素 */
export interface WordBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PlacedWord extends FocusWord {
  readonly node: HTMLElement;
  readonly box: WordBox;
}

/** 一句里的一段逐字文字：主唱或和声。`main` 是定位的参照，`base` 是未唱的暗字 */
export interface FocusVoice {
  readonly main: HTMLElement;
  readonly base: HTMLElement;
  readonly words: readonly PlacedWord[];
  readonly fontSize: number;
}

/**
 * 画面上的一句。由外到内：`root` 管整句的不透明度，`band` 是清晰的那一份，`still` 抵消 `band` 自身的移动，
 * `move` 管位移与缩放，里面依次是各段文字与小字。画面底部的译文直接放在 `root` 里，只随整句淡入淡出
 */
export interface FocusLine {
  readonly root: HTMLElement;
  readonly band: HTMLElement;
  readonly still: HTMLElement;
  readonly move: HTMLElement;
  /** 主唱在前，和声在后 */
  readonly voices: readonly FocusVoice[];
  readonly fontSize: number;
  /** 各段文字与小字合起来的尺寸，CSS 像素 */
  readonly width: number;
  readonly height: number;
}

export function element(className: string | undefined, text?: string): HTMLElement {
  const node = document.createElement('div');
  node.className = className ?? '';
  if (text !== undefined) node.textContent = text;
  return node;
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
/** 拆开后字形不变的文字。其余文字的字母要连写，整个词不拆 */
const SEPARABLE =
  /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Common}\p{Script=Inherited}]+$/u;

function wordNode(text: string, letters: boolean): HTMLElement {
  const node = element(styles.word);
  if (!letters || !SEPARABLE.test(text)) {
    node.textContent = text;
    return node;
  }
  for (const { segment } of graphemes.segment(text)) {
    const letter = element(styles.letter, segment);
    letter.dataset['letter'] = '';
    node.append(letter);
  }
  return node;
}

/** 把词排进正文，不可折行的几个词包在一起；返回各词的元素 */
function layWords(
  base: HTMLElement,
  words: readonly FocusWord[],
  letters: LineOptions['letters'],
): HTMLElement[] {
  let unit = base;
  return words.map((word, index) => {
    const { text, gap } = word;
    if (index > 0 && gap === 'row') base.append(document.createElement('br'));
    if (gap === 'space') base.append(' ');
    if (gap !== 'glued' || index === 0) {
      unit = document.createElement('span');
      unit.className = styles.unit ?? '';
      base.append(unit);
    }
    const node = wordNode(text, letters(word));
    unit.append(node);
    return node;
  });
}

export interface LineOptions {
  /** 起始字号，CSS 像素 */
  readonly fontSize: number;
  /** 画面底部的译文相对起始字号的大小；不随正文缩小，各句一样大 */
  readonly footSize: number;
  /** 这个词要不要拆成字母，各自起伏 */
  readonly letters: (word: FocusWord) => boolean;
  /** 放不下时字号缩到多小为止，CSS 像素 */
  readonly minFont: number;
  /** 一句连同小字最多多高，CSS 像素 */
  readonly maxHeight: number;
  /** 在字下面垫阴影，见 `addShade` */
  readonly shade: boolean;
}

/** 一段逐字文字的元素，位置要等字号定下后再量 */
export function layVoice(
  text: FocusText,
  className: string | undefined,
  letters: LineOptions['letters'],
) {
  const main = element(styles.main);
  const base = element(styles.base);
  if (className) main.classList.add(className);
  base.dataset['focusText'] = '';
  if (text.words.length === 0) {
    base.textContent = text.text;
    base.dataset['lit'] = '';
  }
  const nodes = layWords(base, text.words, letters);
  main.append(base);
  return { main, base, words: text.words, nodes };
}

export type LaidVoice = ReturnType<typeof layVoice>;

/**
 * 垫在未唱的字下面的阴影，是 `base` 里单独一份透明的字：与字一起变淡，淡了的字才不会透出深色；
 * 又整份排在字的下面，不会压在前一个词上
 */
export function addShade({ base }: LaidVoice): void {
  const shade = base.cloneNode(true) as HTMLElement;
  shade.className = styles.shade ?? '';
  delete shade.dataset['focusText'];
  delete shade.dataset['lit'];
  base.prepend(shade);
}

/** 量出各词的位置。字号要先定好 */
export const placeVoice = ({ main, base, words, nodes }: LaidVoice): FocusVoice => ({
  main,
  base,
  fontSize: Number.parseFloat(getComputedStyle(main).fontSize),
  words: words.flatMap((word, index): PlacedWord[] => {
    const node = nodes[index];
    if (!node) return [];
    const { offsetLeft: x, offsetTop: y, offsetWidth: width, offsetHeight: height } = node;
    return [{ ...word, node, box: { x, y, width, height } }];
  }),
});

/** 建一句并放进 `host`，字号缩到放得下为止 */
export function buildLine(host: HTMLElement, cue: FocusCue, options: LineOptions): FocusLine {
  const root = element(styles.line);
  const band = element(styles.band);
  const still = element(styles.still);
  const move = element(styles.move);
  const lead = layVoice(cue, undefined, options.letters);
  const laid = cue.backing
    ? [lead, layVoice(cue.backing, styles.backing, options.letters)]
    : [lead];
  const subs = cue.subs.map((text) => {
    const sub = element(styles.sub, text);
    sub.dataset['sub'] = '';
    return sub;
  });
  const parts = [...laid.map(({ main }) => main), ...subs];
  move.append(...parts);
  still.append(move);
  band.append(still);
  root.append(band);
  if (cue.foot) {
    const foot = element(styles.foot, cue.foot);
    foot.dataset['sub'] = '';
    foot.style.fontSize = `${Math.max(FOOT_MIN, options.footSize * options.fontSize)}px`;
    root.append(foot);
  }
  host.append(root);

  const rows = Math.max(MAX_ROWS, cue.text.split('\n').length) + 0.2;
  const height = (): number => {
    const last = parts.at(-1) ?? lead.main;
    return last.offsetTop + last.offsetHeight - lead.main.offsetTop;
  };
  let fontSize = options.fontSize * (cue.quiet ? QUIET : 1);
  const fit = (): void => root.style.setProperty('font-size', `${fontSize}px`);
  fit();
  while (
    fontSize > options.minFont &&
    (lead.base.offsetHeight > fontSize * LINE_HEIGHT * rows ||
      laid.some(({ base }) => base.scrollWidth > base.clientWidth + 1) ||
      height() > options.maxHeight)
  ) {
    fontSize = Math.max(options.minFont, fontSize * SHRINK);
    fit();
  }
  if (options.shade) laid.forEach(addShade);
  return {
    root,
    band,
    still,
    move,
    voices: laid.map(placeVoice),
    fontSize,
    width: Math.max(...parts.map(({ offsetWidth }) => offsetWidth)),
    height: height(),
  };
}

/** 赶不及唱亮时，最后这一段的时间压缩到超出部分的几倍长里 */
const SPREAD = 4;
const SPREAD_MIN = 0.5;

/**
 * 让一段文字在 `cut` 之前全部唱亮：超出时把靠后的一段时间按比例压缩，前面的词不变。
 * `tail` 是扫完一个词所需时间与词长之比
 */
export function fitWords(
  words: readonly PlacedWord[],
  cut: number,
  tail: number,
): readonly PlacedWord[] {
  const first = words[0];
  const last = words.at(-1);
  if (!first || !last) return words;
  const end = Math.max(...words.map((word) => word.end)) + (tail - 1) * (last.end - last.start);
  const over = end - cut;
  if (over <= 0) return words;
  const from = Math.max(first.start, cut - Math.max(SPREAD * over, SPREAD_MIN));
  const span = Math.max(0.05, cut - from);
  const pace = span / (end - from);
  const at = (time: number): number => (time <= from ? time : from + (time - from) * pace);
  return words.map((word) => ({ ...word, start: at(word.start), end: at(word.end) }));
}

/** 带柔边的盒子向右移、里面的亮字反向移同样的距离：字在画面上不动，露出的部分变宽 */
export interface Sweep {
  readonly clip: HTMLElement;
  readonly text: HTMLElement;
  /** 露出的部分到正文坐标 `edge` 处时，盒子的位移，CSS 像素 */
  offsetAt(edge: number): number;
  animate(
    frames: readonly { readonly offset: number; readonly x: number }[],
    timing: KeyframeAnimationOptions,
  ): Animation[];
}

/** 盖在正文 `box` 上的扫亮盒子，四周外扩 `pad` 以免裁掉光晕与下伸的笔画，右侧另加宽 `soft` 的柔边 */
export function createSweep(main: HTMLElement, box: WordBox, pad: number, soft: number): Sweep {
  const clip = element(styles.clip);
  const text = element(styles.text);
  const width = 2 * pad + box.width + soft;
  clip.style.left = `${box.x - pad}px`;
  clip.style.top = `${box.y - pad}px`;
  clip.style.width = `${width}px`;
  clip.style.height = `${box.height + 2 * pad}px`;
  clip.style.setProperty('--sweep-soft', `${soft}px`);
  clip.append(text);
  main.append(clip);
  return {
    clip,
    text,
    offsetAt: (edge) => pad + edge - (width - soft),
    animate: (frames, timing) =>
      (
        [
          [clip, 1],
          [text, -1],
        ] as const
      ).map(([node, sign]) =>
        node.animate(
          frames.map(({ offset, x }) => ({ offset, transform: `translateX(${sign * x}px)` })),
          { ...timing, fill: 'both' },
        ),
      ),
  };
}
