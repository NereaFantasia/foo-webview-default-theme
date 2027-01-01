/*
 * 舞台动效的时序与取值取自 braccato 1.22.0（https://github.com/better-lyrics/braccato），换句放慢到 `PACE` 倍，光与强弱另定
 * Copyright (c) 2026 Boidushya Bhattacharya，MIT License
 */
import { createSweep, type FocusVoice, type PlacedWord } from './focusLine.ts';
import { isClosing, rushOf, strengthOf, swellWord, type FocusMotion } from './focusMotion.ts';
import styles from './FocusLyrics.module.css';

/** 换句所用时间是原值的几倍 */
const PACE = 1.5;
/** 换句：新句由下方 `RISE` em 处上移到位，稍后淡入，旧句原地淡出。时间单位毫秒 */
const MOVE_MS = 380 * PACE;
const MOVE_EASING = 'cubic-bezier(0.2, 0, 0, 1)';
const RISE = 0.32;
const FADE_IN_MS = 300 * PACE;
const FADE_IN_DELAY = 70 * PACE;
const FADE_OUT_MS = 220 * PACE;
const HANDOFF_BLUR = 'blur(3px)';
/** 开唱前略小，开唱时放到原大 */
const REST_SCALE = 0.95;
const WAKE_MS = 166 * PACE;

/** 扫亮：用时是词长的几倍，提前词长的几成开始，柔边占词宽的几成 */
const SWEEP_SPAN = 1.6;
const SWEEP_EARLY = 0.1;
const SWEEP_SOFT = 0.1;
const PAD = 0.7;

/**
 * 字母起伏：升到最高再落到略高于原位，音越长升得越高。升起用去词长的 `RISE_SHARE`，不短于 `RISE_MS`；
 * 相邻两个字母最多错开词长的 `LAG`，整个词最多错开 `TRAVEL`，因此总有几个字母一起动。落下的时间是升起的
 * `FALL` 倍，不超过 `FALL_MS`
 */
const RISE_MS = 360;
const RISE_SHARE = 0.4;
const LAG = 0.16;
const TRAVEL = 0.55;
const FALL = 1.5;
const FALL_MS = 700;
const RISE_SHORT = 0.035;
const RISE_LONG = 0.04;
/** 短词的整个词横向轻弹，音越长越弱 */
const NUDGE_MS = 1000;
/** 过曝的光：短词与长音最亮时的不透明度，升到最亮与唱完后收回的时间，毫秒，长音升到最亮用去词长的 `BLOOM_SHARE`；唱住时留下几成 */
const BLOOM_SHORT = 0.35;
const BLOOM_LONG = 0.65;
const BLOOM_IN = 160;
const BLOOM_SHARE = 0.3;
const BLOOM_OUT = 500;
const BLOOM_HELD = 0.7;

/** 一个词的扫亮、字母起伏、放大或轻弹，以及过曝的光。`strength` 是它有多突出，动画以 `origin` 为 0 时刻 */
function singWord(
  voice: FocusVoice,
  word: PlacedWord,
  strength: number,
  origin: number,
): Animation[] {
  const { box, node } = word;
  const at = (word.start - origin) * 1000;
  const duration = Math.max(1, (word.end - word.start) * 1000);
  const pad = PAD * voice.fontSize;
  const sweep = createSweep(voice.main, box, pad, SWEEP_SOFT * box.width);
  const place = (className: string | undefined): HTMLElement => {
    const copy = node.cloneNode(true) as HTMLElement;
    copy.style.left = `${pad}px`;
    copy.style.top = `${pad}px`;
    if (className) copy.classList.add(className);
    sweep.text.append(copy);
    return copy;
  };
  const lit = place(styles.lit);
  const bloom = place(styles.bloom);
  // 前沿从词左侧两成词宽处扫过词尾，最后盒子移到位，露出整圈光晕
  const start = sweep.offsetAt(-0.2 * box.width);
  const hidden = Math.min(start, -(2 * pad + box.width * (1 + SWEEP_SOFT)));
  const sung = sweep.animate(
    [
      { offset: 0, x: hidden },
      { offset: 0.001, x: start },
      { offset: 0.75, x: sweep.offsetAt(box.width) },
      { offset: 1, x: 0 },
    ],
    { delay: at - duration * SWEEP_EARLY, duration: duration * SWEEP_SPAN },
  );
  const kindle = Math.max(BLOOM_IN, strength > 0 ? BLOOM_SHARE * duration : 0);
  const glowing = Math.max(duration, kindle) + BLOOM_OUT;
  const peak = Math.min(1, BLOOM_SHORT + BLOOM_LONG * strength);
  sung.push(
    bloom.animate(
      [
        { opacity: 0, easing: 'ease-out' },
        { opacity: peak, offset: kindle / glowing, easing: 'ease-in-out' },
        { opacity: peak * BLOOM_HELD, offset: 1 - BLOOM_OUT / glowing, easing: 'ease-in-out' },
        { opacity: 0 },
      ],
      { delay: at, duration: glowing, fill: 'both' },
    ),
  );
  const copies = [node, lit, bloom];
  if (strength > 0) sung.push(...swellWord(word, copies, strength, voice.fontSize, origin));
  const nudge = 1 - Math.min(1, strength);
  const rise = Math.max(RISE_MS, RISE_SHARE * duration);
  const wave = rise + Math.min(FALL_MS, FALL * rise);
  for (const copy of copies) {
    sung.push(
      copy.animate(
        [
          { transform: 'scaleX(1)' },
          {
            transform: `translateX(${0.05 * nudge}em) scaleX(${1 + 0.025 * nudge})`,
            offset: 0.125,
            easing: 'ease-in-out',
          },
          { transform: 'translateX(0) scaleX(1)', offset: 0.75 },
          { transform: 'scaleX(1)' },
        ],
        { delay: at, duration: NUDGE_MS, easing: 'ease', fill: 'forwards' },
      ),
    );
    const letters = copy.querySelectorAll<HTMLElement>('[data-letter]');
    letters.forEach((letter, index) => {
      const lag = Math.min(LAG, TRAVEL / Math.max(1, letters.length - 1));
      const crest = duration * (RISE_SHARE + lag * index);
      sung.push(
        letter.animate(
          [
            { transform: 'translateY(0em)', easing: 'ease-in-out' },
            {
              transform: `translateY(${-(RISE_SHORT + RISE_LONG * strength)}em)`,
              offset: rise / wave,
              easing: 'ease-in-out',
            },
            { transform: 'translateY(-0.02em)' },
          ],
          { delay: at + crest - rise, duration: wave, fill: 'forwards' },
        ),
      );
    });
  }
  return sung;
}

/** 舞台：旧句原地淡出，新句由略低处升上来，唱到的词由左到右起伏 */
export const stageMotion: FocusMotion = {
  letters: () => true,
  tail: 1.1,
  spill: 0.03,
  sing(line, sung, origin) {
    const animations = sung.flatMap(({ voice, words }) =>
      words.flatMap((word, index) =>
        singWord(voice, word, strengthOf(word, isClosing(words, index)), origin),
      ),
    );
    const first = sung[0]?.words[0];
    if (first) {
      animations.push(
        line.still.animate([{ transform: `scale(${REST_SCALE})` }, { transform: 'scale(1)' }], {
          delay: (first.start - origin) * 1000,
          duration: WAKE_MS,
          easing: 'ease',
          fill: 'both',
        }),
      );
    }
    return animations;
  },
  enter(line, before, room) {
    const rate = rushOf(room);
    line.move.animate(
      [{ transform: `translateY(${(RISE * line.fontSize) / rate}px)` }, { transform: 'none' }],
      { duration: MOVE_MS / rate, easing: MOVE_EASING },
    );
    line.root.animate(
      [
        { opacity: 0, filter: HANDOFF_BLUR },
        { opacity: 1, filter: 'blur(0px)' },
      ],
      {
        duration: FADE_IN_MS / rate,
        delay: before === null ? 0 : FADE_IN_DELAY / rate,
        easing: 'ease-out',
        fill: 'backwards',
      },
    );
  },
  leave: (line, _after, room) =>
    // 只写终点：还没进场完就退场时，从此刻的样子接着变
    line.root.animate([{ opacity: 0, filter: HANDOFF_BLUR }], {
      duration: FADE_OUT_MS / rushOf(room),
      easing: 'ease',
      fill: 'forwards',
    }).finished,
};
