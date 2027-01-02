import type { FocusWord } from './focusCues.ts';
import {
  createSweep,
  element,
  type FocusLine,
  type FocusVoice,
  type PlacedWord,
} from './focusLine.ts';
import {
  isClosing,
  rushOf,
  STRONG_FROM,
  strengthOf,
  SUNG_LIFT,
  swellWord,
  type FocusMotion,
} from './focusMotion.ts';
import styles from './FocusLyrics.module.css';

/** 扫亮的柔边与四周外扩，em */
const SOFT = 0.55;
const PAD = 0.7;
/** 柔边最多提前这么久碰到词头，唱完后最多再用这么久扫出词尾，秒。相邻两个词的光因此首尾相接 */
const SWEEP_LEAD = 0.14;
const SWEEP_TAIL = 0.22;

/** 最强时，字母比唱完的位置再高多少，em */
const RAISE = 0.04;
/**
 * 字母由左到右依次升起，相邻的字母大部分时间一起动。升到最高用去词长的 `RISE_SHARE`，最后一个字母比第一个晚
 * 词长的 `WAVE_SHARE`，两项各有上限，秒
 */
const RISE_SHARE = 0.6;
const RISE_MOST = 1.2;
const WAVE_SHARE = 0.4;
const WAVE_MOST = 0.8;
/** 唱住时逐渐放松，每秒放松这么多，最多放松到 `SUSTAIN` */
const EASE_OFF = 0.6;
const SUSTAIN = 0.6;
/** 唱完后落回、光收回笔画里的时间，秒；最强时再加 `RELEASE_MORE` */
const RELEASE = 0.4;
const RELEASE_MORE = 0.3;
const RISE_EASING = 'cubic-bezier(0.3, 0, 0.2, 1)';
const RELEASE_EASING = 'cubic-bezier(0.4, 0, 0.3, 1)';
/** 过曝的光升到最亮的时间，秒；长音用去词长的 `BLOOM_SHARE`，但不短于它 */
const BLOOM_IN = 0.18;
const BLOOM_SHARE = 0.3;
/** 过曝的光最亮时的不透明度：短词的，以及长音由弱到强的 */
const BLOOM_SHORT = 0.35;
const BLOOM_FROM = 0.5;
const BLOOM_FULL = 1;
/** 短词上移到位的时间，秒 */
const LIFT_SECONDS = 0.5;

/** 透视的视距，CSS 像素；`near` 是镜头前的缩放，`far` 是远处的缩放，1 在对焦平面上 */
const VIEW = 1000;
const NEAR = 1.45;
const FAR = 0.56;

/** 新句比旧句晚走的时间，毫秒，让旧句先让开 */
const LAG = 160;
/** 进场不冲过头，收尾短，到位就停住 */
const ENTER_MS = 780;
const ENTER_EASING = 'cubic-bezier(0.25, 0.5, 0.3, 1)';
const ENTER_FADE = 420;
const LEAVE_MS = 950;
const LEAVE_EASING = 'cubic-bezier(0.45, 0, 0.15, 1)';
const LEAVE_FADE = 700;
/** 先保持清楚，走开一段才淡下去 */
const LEAVE_FADE_EASING = 'cubic-bezier(0.5, 0, 0.8, 0.6)';
const LEAVE_SUBS = 220;

/** 屏幕上偏移 `y`、缩放 `scale` 的位置，换成透视里的坐标；途中的缩放由透视算出，不是匀速变化 */
function place(y: number, scale: number): string {
  const depth = VIEW - VIEW / scale;
  return `perspective(${VIEW}px) translate3d(0, ${(y / scale).toFixed(1)}px, ${depth.toFixed(1)}px)`;
}
const CENTRE = place(0, 1);

/** 离开中央要走多远：两句各让开一半，再留出空隙 */
const apart = (other: number, line: FocusLine, scale: number): number =>
  (other + line.height * scale) * 0.45 + 0.35 * line.fontSize;

/**
 * 各档模糊：离清晰区多远（em）时用多大的模糊（em）与多高的不透明度。相邻两档按距离交叉淡化。
 * 越模糊越暗：大字模糊后是一片亮色，与清晰的字同样亮时比当前句更显眼
 */
const BANDS: readonly (readonly [distance: number, blur: number, opacity: number])[] = [
  [0, 0, 1],
  [0.2, 0.03, 0.84],
  [0.5, 0.085, 0.62],
  [0.95, 0.18, 0.42],
  [1.5, 0.34, 0.26],
];
const FADE_END = 3;

/** 第 `index` 档的竖向遮罩，上下对称。`half` 是清晰区的半高 */
function bandMask(index: number, half: number, fontSize: number): string {
  const at = (band: number): number => half + (BANDS[band]?.[0] ?? FADE_END) * fontSize;
  const on = 'black';
  const off = 'transparent';
  const down: readonly (readonly [string, number])[] =
    index === 0
      ? [
          [on, at(0)],
          [off, at(1)],
        ]
      : [
          [off, at(index - 1)],
          [on, at(index)],
          [off, at(index + 1)],
        ];
  const stops = [
    ...[...down].reverse().map(([color, y]) => `${color} calc(50% - ${y.toFixed(1)}px)`),
    ...down.map(([color, y]) => `${color} calc(50% + ${y.toFixed(1)}px)`),
  ];
  return `linear-gradient(to bottom, ${stops.join(', ')})`;
}

type Layer = Pick<FocusLine, 'band' | 'still' | 'move'>;

/** 给一句挂上各档模糊的副本，返回清晰的那份与全部副本 */
function blurLayers(line: FocusLine): Layer[] {
  const half = line.height / 2 + 0.12 * line.fontSize;
  line.band.style.maskImage = bandMask(0, half, line.fontSize);
  const copies = BANDS.slice(1).map(([, blur, opacity], index): Layer => {
    const band = element(styles.band);
    const still = element(styles.still);
    const move = element(styles.move);
    for (const part of line.move.children) {
      const voice = line.voices.find(({ main }) => main === part);
      const twin = part.cloneNode(!voice) as HTMLElement;
      if (voice) {
        const text = voice.base.cloneNode(true) as HTMLElement;
        twin.append(text);
      }
      move.append(twin);
    }
    move.style.filter = `blur(${(blur * line.fontSize).toFixed(1)}px)`;
    band.dataset['copy'] = '';
    band.style.maskImage = bandMask(index + 1, half, line.fontSize);
    band.style.opacity = String(opacity);
    still.append(move);
    band.append(still);
    line.root.append(band);
    return { band, still, move };
  });
  return [line, ...copies];
}

/** 还在进场的句子的各层，落稳后移除 */
const entering = new WeakMap<HTMLElement, readonly Layer[]>();

/** 副本换成唱完的亮字 */
function light(copies: readonly Layer[]): void {
  for (const { move } of copies) {
    for (const text of move.querySelectorAll<HTMLElement>('[data-focus-text]')) {
      // 没有逐字时间的句子本来就是亮的，也不上移
      if (text.dataset['lit'] !== undefined) continue;
      text.dataset['lit'] = '';
      text.classList.add(styles.lit ?? '');
      text.style.transform = SUNG_LIFT;
    }
  }
}

/** `at` 是播放位置，单位秒，依次不减 */
type TimedFrame = Keyframe & { readonly at: number };

/** 按播放位置排的动画，`origin` 是它的 0 时刻 */
function timed(node: HTMLElement, origin: number, frames: readonly TimedFrame[]): Animation {
  const start = frames[0]?.at ?? origin;
  const span = Math.max(0.01, (frames.at(-1)?.at ?? start) - start);
  return node.animate(
    frames.map(({ at, ...frame }) => ({ ...frame, offset: Math.min(1, (at - start) / span) })),
    { delay: (start - origin) * 1000, duration: span * 1000, fill: 'both' },
  );
}

/** 词里的字母；没有拆开的词整个算一个 */
function lettersOf(node: HTMLElement): readonly HTMLElement[] {
  const letters = [...node.querySelectorAll<HTMLElement>('[data-letter]')];
  return letters.length > 0 ? letters : [node];
}

/** 短词：整个词上移到位，扫过时略微过曝。`bloom` 是发光的那一份，与另外几份动作一致 */
function touch(
  { start, end }: FocusWord,
  copies: readonly HTMLElement[],
  bloom: HTMLElement,
  origin: number,
): Animation[] {
  return [
    ...[...copies, bloom].map((node) =>
      timed(node, origin, [
        { at: start, transform: 'translateY(0)', easing: RISE_EASING },
        { at: start + LIFT_SECONDS, transform: SUNG_LIFT },
      ]),
    ),
    timed(bloom, origin, [
      { at: start, opacity: 0, easing: RISE_EASING },
      { at: start + BLOOM_IN, opacity: BLOOM_SHORT, easing: RELEASE_EASING },
      { at: Math.max(end, start + BLOOM_IN) + RELEASE, opacity: 0 },
    ]),
  ];
}

/**
 * 长音：整个词向镜头靠近并过曝，字母由左到右缓缓升起，唱住时留在近处，唱完后一起落回。光只露出唱到的笔画。
 * `bloom` 是发光的那一份，与 `copies` 里的几份动作一致
 */
function emphasize(
  word: PlacedWord,
  copies: readonly HTMLElement[],
  bloom: HTMLElement,
  strength: number,
  fontSize: number,
  origin: number,
): Animation[] {
  const { start, end } = word;
  const span = end - start;
  const release = RELEASE + RELEASE_MORE * Math.min(1, strength);
  const peak = Math.min(1, BLOOM_FROM + (BLOOM_FULL - BLOOM_FROM) * strength);
  const bright = start + Math.max(BLOOM_IN, BLOOM_SHARE * span);
  const sustain = Math.max(SUSTAIN, 1 - EASE_OFF * (end - bright));
  const rise = Math.min(RISE_MOST, RISE_SHARE * span);
  const wave = Math.min(WAVE_MOST, WAVE_SHARE * span);
  const all = [...copies, bloom];
  return [
    ...swellWord(word, all, strength, fontSize, origin),
    timed(bloom, origin, [
      { at: start, opacity: 0, easing: RISE_EASING },
      { at: bright, opacity: peak, easing: 'ease-in-out' },
      { at: end, opacity: peak * sustain, easing: RELEASE_EASING },
      { at: end + release, opacity: 0 },
    ]),
    ...all.flatMap((copy) =>
      lettersOf(copy).map((letter, index, { length }) => {
        const from = start + (wave * index) / Math.max(1, length - 1);
        const top = `translateY(${-(0.045 + RAISE * strength)}em)`;
        return timed(letter, origin, [
          { at: from, transform: 'translateY(0em)', easing: 'ease-in-out' },
          { at: from + rise, transform: top },
          { at: end, transform: top, easing: 'ease-in-out' },
          { at: end + release, transform: SUNG_LIFT },
        ]);
      }),
    ),
  ];
}

/**
 * 逐词扫亮，每个词各有一道柔边：前一个词还没扫完时，后一个词照样开始，中间停顿时前一个词也扫得完。
 * `lively` 为真时唱到的字上移、过曝，长音的整个词还向镜头靠近，减弱动效时为假
 */
export function sweepWords(
  voice: FocusVoice,
  words: readonly PlacedWord[],
  origin: number,
  lively: boolean,
): Animation[] {
  return words.flatMap((word, index) => {
    const { box } = word;
    const pad = PAD * voice.fontSize;
    const soft = SOFT * voice.fontSize;
    const span = Math.max(0.05, word.end - word.start);
    // 柔边的正中在开唱时位于词头，唱完时位于词尾。前后余下的各半段按同样的快慢走，唱得慢时另行封顶
    const pace = span / Math.max(1, box.width);
    const lead = Math.min(SWEEP_LEAD, (pace * soft) / 2);
    const tail = Math.min(SWEEP_TAIL, pace * (pad + soft / 2));
    const whole = lead + span + tail;
    const sweep = createSweep(voice.main, box, pad, soft);
    const place = (): HTMLElement => {
      const copy = word.node.cloneNode(true) as HTMLElement;
      copy.style.left = `${pad}px`;
      copy.style.top = `${pad}px`;
      sweep.text.append(copy);
      return copy;
    };
    const lit = place();
    lit.classList.add(styles.lit ?? '');
    const sung = sweep.animate(
      [
        { offset: 0, x: sweep.offsetAt(-soft) },
        { offset: lead / whole, x: sweep.offsetAt(-soft / 2) },
        { offset: (lead + span) / whole, x: sweep.offsetAt(box.width - soft / 2) },
        { offset: 1, x: 0 },
      ],
      { delay: (word.start - lead - origin) * 1000, duration: whole * 1000 },
    );
    if (lively) {
      const strength = strengthOf(word, isClosing(words, index));
      const copies = [word.node, lit];
      // 发光的一份也在扫亮盒子里，只有唱亮的笔画才发光
      const bloom = place();
      bloom.classList.add(styles.bloom ?? '');
      sung.push(
        ...(strength > 0
          ? emphasize(word, copies, bloom, strength, voice.fontSize, origin)
          : touch(word, copies, bloom, origin)),
      );
    }
    return sung;
  });
}

/**
 * 纵深：唱完的一句退向远处、变小，新的一句从镜头前落到对焦平面上。离开清晰区越远越模糊，
 * 同一句的上下两部分因此先后变糊
 */
export const depthMotion: FocusMotion = {
  letters: ({ start, end }) => end - start > STRONG_FROM,
  tail: 1,
  spill: 0.1,
  sing: (_line, sung, origin) =>
    sung.flatMap(({ voice, words }) => sweepWords(voice, words, origin, true)),
  enter(line, before, room) {
    const rate = rushOf(room);
    const timing: KeyframeAnimationOptions = {
      delay: before === null ? 0 : LAG / rate,
      duration: ENTER_MS / rate,
      easing: ENTER_EASING,
      fill: 'both',
    };
    const { height, fontSize, root, band } = line;
    const near = 1 + (NEAR - 1) / rate;
    const from = place(apart(before ?? height, line, near), near);
    // 模糊带由上方扫下来，文字由反向位移抵消而不受影响
    const field = height / 2 + 0.7 * fontSize;
    const layers = blurLayers(line);
    entering.set(root, layers);
    const moving = layers.flatMap((layer) => [
      layer.move.animate([{ transform: from }, { transform: CENTRE }], timing),
      layer.band.animate(
        [{ transform: `translateY(${-field}px)` }, { transform: 'translateY(0)' }],
        timing,
      ),
      layer.still.animate(
        [{ transform: `translateY(${field}px)` }, { transform: 'translateY(0)' }],
        timing,
      ),
    ]);
    root.animate([{ opacity: 0 }, { opacity: 1 }], {
      ...timing,
      duration: ENTER_FADE / rate,
      easing: 'ease-out',
      fill: 'backwards',
    });
    void moving[0]?.finished.then(
      () => {
        // 落稳后只留清晰的一份。退场已经开始时各层归退场用，不动
        if (!entering.delete(root)) return;
        for (const copy of layers.slice(1)) copy.band.remove();
        band.style.maskImage = '';
        for (const animation of moving) animation.cancel();
      },
      () => undefined,
    );
  },
  leave(line, after, room) {
    const rate = rushOf(room);
    const { height, fontSize, root } = line;
    const layers = entering.get(root) ?? blurLayers(line);
    entering.delete(root);
    light(layers.slice(1));
    const far = 1 - (1 - FAR) / rate;
    const to = place(-apart(after ?? height, line, far), far);
    const field = height / 2 + 0.7 * fontSize;
    // 退场的位移放在 `still` 上，与 `move` 上没走完的进场各走各的，画面连续
    const timing: KeyframeAnimationOptions = {
      duration: LEAVE_MS / rate,
      easing: LEAVE_EASING,
      fill: 'forwards',
      composite: 'add',
    };
    for (const { band, still } of layers) {
      band.animate(
        [{ transform: 'translateY(0)' }, { transform: `translateY(${field}px)` }],
        timing,
      );
      still.animate(
        [{ transform: `translateY(0) ${CENTRE}` }, { transform: `translateY(${-field}px) ${to}` }],
        timing,
      );
    }
    for (const sub of root.querySelectorAll('[data-sub]')) {
      sub.animate([{ opacity: 0 }], {
        duration: LEAVE_SUBS / rate,
        easing: 'ease-out',
        fill: 'forwards',
      });
    }
    // 只写终点：还在淡入时从此刻的不透明度接着变
    return root.animate([{ opacity: 0 }], {
      duration: LEAVE_FADE / rate,
      easing: LEAVE_FADE_EASING,
      fill: 'forwards',
    }).finished;
  },
};
