import type { FocusWord } from './focusCues.ts';
import { element, type FocusLine, type FocusVoice, type PlacedWord } from './focusLine.ts';
import styles from './FocusLyrics.module.css';

/** 一段文字与它定好时间的词 */
export interface SungVoice {
  readonly voice: FocusVoice;
  readonly words: readonly PlacedWord[];
}

/** 一套换句动效。位移与模糊按实际时间播放，扫亮跟着播放位置，两者分开返回 */
export interface FocusMotion {
  /** 这个词要不要拆成字母，各自起伏 */
  readonly letters: (word: FocusWord) => boolean;
  /** 扫完一个词所需时间与词长之比 */
  readonly tail: number;
  /** 退场开始后文字还清楚的时间，秒，末尾的词可以在这段时间里唱完 */
  readonly spill: number;
  /**
   * 逐字扫亮。返回的动画都以 `origin`（播放位置，秒）为 0 时刻，由调用方对准播放时钟
   */
  sing(line: FocusLine, sung: readonly SungVoice[], origin: number): Animation[];
  /**
   * 进场。`before` 是同时退场的那一句的高度，没有时为 null；`room` 是这一句停留的秒数
   */
  enter(line: FocusLine, before: number | null, room: number): void;
  /**
   * 退场，播完时完成。进场还没播完时叠加在它上面，两段都照常走完。`after` 是同时进场的那一句的高度，没有时为 null；`room` 是那一句停留的秒数
   */
  leave(line: FocusLine, after: number | null, room: number): Promise<unknown>;
}

/** 停留不到 `ROOM` 秒的句子，换场按比例加快，最多 `RUSH_RATE` 倍 */
const ROOM = 1.5;
const RUSH_RATE = 2.2;

/** 换场的倍速。换场的幅度除以它，短句走得快也走得近，画面上的速度不变 */
export const rushOf = (room: number): number =>
  Math.min(RUSH_RATE, Math.max(1, ROOM / Math.max(room, 0.1)));

/** 唱完的字停在上移 0.045 em 处 */
export const SUNG_LIFT = 'translateY(-0.045em)';

/**
 * 音越长越突出：短于 `STRONG_FROM` 秒的词不强调，之后逐渐加强，到 `STRONG_FULL` 秒最强。
 * 一行的最后一个词再乘 `CLOSING`
 */
export const STRONG_FROM = 0.5;
const STRONG_FULL = 2;
const CLOSING = 1.3;
/** 一个词有多突出，0 是不突出 */
export function strengthOf({ start, end }: FocusWord, closing: boolean): number {
  const share = Math.max(0, (end - start - STRONG_FROM) / (STRONG_FULL - STRONG_FROM));
  return Math.sqrt(Math.min(1, share)) * (closing ? CLOSING : 1);
}

/** 是不是一行的最后一个词 */
export const isClosing = (words: readonly FocusWord[], index: number): boolean =>
  (words[index + 1]?.gap ?? 'row') === 'row';

/** 长音最强时整个词放大多少。左右一共最多多出 `SWELL_ROOM` em，词越长放大得越少，不碰到邻词 */
const SWELL = 0.08;
const SWELL_ROOM = 0.24;
/** 放到最大时唱了词长的几成，唱到结尾时还留着几成 */
const SWELL_CREST = 0.65;
const SWELL_HELD = 0.8;
/** 唱完后缩回原大的时间，秒 */
const SWELL_RELEASE = 0.6;

/** 长音里整个词慢慢放大，字距按比例一起变，唱完缩回。`copies` 是同一个词的几份，动作一致 */
export function swellWord(
  { start, end, box }: PlacedWord,
  copies: readonly HTMLElement[],
  strength: number,
  fontSize: number,
  origin: number,
): Animation[] {
  const span = end - start;
  const whole = span + SWELL_RELEASE;
  const most = Math.min(SWELL * strength, (SWELL_ROOM * fontSize) / Math.max(1, box.width));
  return copies.map((copy) =>
    copy.animate(
      [
        { scale: '1', easing: 'cubic-bezier(0.35, 0, 0.3, 1)' },
        { scale: `${1 + most}`, offset: (span * SWELL_CREST) / whole, easing: 'ease-in-out' },
        { scale: `${1 + most * SWELL_HELD}`, offset: span / whole, easing: 'ease-in-out' },
        { scale: '1' },
      ],
      { delay: (start - origin) * 1000, duration: whole * 1000, fill: 'both' },
    ),
  );
}

/** 扫亮的光走完词尾的时间，毫秒 */
const RETIRE_MS = 220;

/**
 * 直接压在桌面上时，唱到的词补足阴影，唱完的词撤掉底下未唱的那一份，否则字的边缘会透出未唱的颜色。
 * 返回的动画以 `origin` 为 0 时刻
 */
export const retireWords = ({ voice, words }: SungVoice, origin: number): Animation[] =>
  words.flatMap(({ node, box, text, start, end }) => {
    const shade = element(styles['sung-shade'], text);
    shade.style.left = `${box.x}px`;
    shade.style.top = `${box.y}px`;
    voice.main.insertBefore(shade, voice.base);
    return [
      shade.animate([{ opacity: 0 }, { opacity: 1 }], {
        delay: (start - origin) * 1000,
        duration: Math.max(0, end - start) * 1000,
        fill: 'both',
      }),
      node.animate([{ opacity: 1 }, { opacity: 0 }], {
        delay: (end - origin) * 1000,
        duration: RETIRE_MS,
        fill: 'both',
      }),
    ];
  });
