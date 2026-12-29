import { holdPressLayers, settled } from '../../motion/steadyText.ts';
import { CHANGE } from './overheadSprings.ts';

interface Size {
  readonly width: number;
  readonly height: number;
}

export interface MorphParts {
  readonly bar: HTMLElement;
  readonly shell: HTMLElement;
  readonly content: HTMLElement;
  /** `content` 里铺满它的一层，装着 `strip` 与 `card` */
  readonly layers: HTMLElement;
  readonly strip: HTMLElement;
  readonly card: HTMLElement;
}

export interface Morph {
  /** 停下并撤掉临时的图层，返回此刻的大小；已经停稳时返回 null */
  stop(): Size | null;
}

/** 上下两半在这里分开，离顶边多远，CSS 像素。取外壳的圆角 */
const SPLIT = 18;
/** 四角的窗口往外多留这么多，容下外壳的投影与弹簧冲过终点的部分，CSS 像素 */
const SHADOW = 40;
/** 底色换到另一种要多久，毫秒 */
const TINT_MS = 150;

const sizeOf = (element: HTMLElement): Size => {
  const { width, height } = getComputedStyle(element);
  return { width: Number.parseFloat(width), height: Number.parseFloat(height) };
};

/**
 * 外框从此刻的大小变到 `open` 对应的大小。在 `data-open` 刚换过、布局已经到终点时调；`from` 给出上一次没走完时停在的大小
 *
 * 只用平移与缩放，由合成线程播放：展开着点了别的页面，主线程忙着搭新页，外框照样走完。逐帧改宽高的话会停在半路
 *
 * 途中把外壳藏起，换成几层临时的副本。外壳不能整块缩放，圆角与描边会变形，因此拆成四角：每角一份卡片那么大的外壳，
 * 跟着自己那一角平移，外面开一个不动的窗口，只露出自己那四分之一。上沿的高光另放一层，横向缩放
 *
 * 毛玻璃与底色分成先后两遍画：合在一起时，后画的一角会把先画的一角的底色采进模糊里，中线上出现拼缝
 *
 * 不用 `clip-path`：它的画面比平移晚一两帧，底与描边会分开。内容的下缘同样用平移来裁：外层上移，里层反向移回原处
 */
export function startMorph(
  { bar, shell, content, layers, strip, card }: MorphParts,
  open: boolean,
  from: Size | null,
): Morph {
  const look = getComputedStyle(shell);
  const tint = look.backgroundColor;
  // 收紧的长条从收紧的宽度开始
  const squeeze = Number.parseFloat(look.scale) || 1;
  const [small, large] = [sizeOf(strip), sizeOf(card)];
  const target = open ? large : small;
  const start = from ?? (open ? { ...small, width: small.width * squeeze } : large);
  // 折返的过渡由浏览器缩短了时长，外框与里面两层一样长才对得齐
  const timed = strip
    .getAnimations()
    .find((one) => one instanceof CSSTransition && one.transitionProperty === 'scale');
  // 长条从放大的样子缩回原大，见 `steadyText.ts`
  if (!open) holdPressLayers(strip, settled(strip.getAnimations()));
  const timing: KeyframeAnimationOptions = {
    duration: Number(timed?.effect?.getTiming().duration ?? CHANGE.ms),
    easing: CHANGE.easing,
    fill: 'both',
  };

  // 终点取整到设备像素，换回真的外壳时才对得上。外壳自成一层，浏览器把它的左缘与宽度分别取整
  const pixel = 1 / (window.devicePixelRatio || 1);
  const snap = (value: number) => Math.round(value / pixel) * pixel;
  const origin = bar.getBoundingClientRect();
  const left = snap(origin.left);
  const end = { left, right: left + snap(origin.width), top: snap(origin.top) };
  const axis = (end.left + end.right) / 2;
  const reach = open ? 0 : snap((large.width - small.width) / 2);
  /** 四角各层的大小与位置：卡片那么大 */
  const base = {
    left: end.left - reach,
    right: end.right + reach,
    top: end.top,
    bottom: end.top + snap(large.height),
  };
  const edges = ({ width, height }: Size) => ({
    left: axis - width / 2,
    right: axis + width / 2,
    bottom: end.top + height,
  });
  const first = edges(start);
  const last = { left: end.left, right: end.right, bottom: end.top + snap(target.height) };
  type Edges = typeof first;

  const stage = document.createElement('div');
  stage.dataset['morph'] = '';
  const place = (
    element: HTMLElement,
    box: { left: number; right: number; top: number; bottom: number },
    parent: { left: number; top: number } = origin,
  ) =>
    Object.assign(element.style, {
      position: 'absolute',
      inset: `${box.top - parent.top}px auto auto ${box.left - parent.left}px`,
      width: `${box.right - box.left}px`,
      height: `${box.bottom - box.top}px`,
    });
  const copy = (part: 'glass' | 'paint' | 'gloss') => {
    const layer = shell.cloneNode(false) as HTMLElement;
    layer.dataset['part'] = part;
    if (part !== 'paint') layer.style.background = 'none';
    if (part !== 'glass') layer.style.backdropFilter = 'none';
    return layer;
  };
  const running: Animation[] = [];
  const run = (element: HTMLElement, frame: (at: Edges) => Keyframe) =>
    running.push(element.animate([frame(first), frame(last)], timing));

  const split = { x: snap(axis), y: end.top + snap(SPLIT) };
  const corners: [HTMLElement, (at: Edges) => Keyframe][] = [];
  const quarters = (['left', 'right'] as const).flatMap((side) =>
    [true, false].map((upper) => ({ side, upper })),
  );
  for (const part of ['glass', 'paint'] as const)
    for (const { side, upper } of quarters) {
      const view = {
        left: side === 'left' ? base.left - SHADOW : split.x,
        right: side === 'left' ? split.x : base.right + SHADOW,
        top: upper ? base.top - SHADOW : split.y,
        bottom: upper ? split.y : base.bottom + SHADOW,
      };
      const window = document.createElement('div');
      place(window, view);
      window.style.overflow = 'hidden';
      const corner = copy(part);
      place(corner, base, view);
      window.append(corner);
      stage.append(window);
      if (part === 'paint') corner.animate([{ backgroundColor: tint, offset: 0 }], TINT_MS);
      corners.push([
        corner,
        (at) => ({
          translate: `${at[side] - base[side]}px ${upper ? 0 : at.bottom - base.bottom}px`,
        }),
      ]);
    }

  const gloss = copy('gloss');
  place(gloss, { ...end, bottom: last.bottom });
  stage.append(gloss);

  shell.after(stage);
  shell.style.visibility = 'hidden';
  // 收起时内容的框先留在卡片那么大，不然卡片当场被裁成长条。左右各多出整数个设备像素，文字的位置不变
  const room = { left: origin.left - reach, right: origin.right + reach, bottom: base.bottom };
  if (!open) place(content, { ...room, top: origin.top });

  run(content, (at) => ({ translate: `0px ${at.bottom - base.bottom}px` }));
  run(layers, (at) => ({ translate: `0px ${base.bottom - at.bottom}px` }));
  for (const [corner, frame] of corners) run(corner, frame);
  run(gloss, (at) => ({
    scale: `${(at.right - at.left) / (end.right - end.left)} 1`,
  }));

  let over = false;
  const clear = () => {
    over = true;
    for (const animation of running) animation.cancel();
    stage.remove();
    shell.style.removeProperty('visibility');
    for (const name of ['position', 'inset', 'width', 'height']) content.style.removeProperty(name);
  };
  void Promise.allSettled(running.map((animation) => animation.finished)).then(() => {
    if (!over) clear();
  });
  return {
    stop() {
      if (over) return null;
      const progress = running[0]?.effect?.getComputedTiming().progress ?? 1;
      clear();
      const between = (one: number, other: number) => one + (other - one) * progress;
      return {
        width: between(start.width, target.width),
        height: between(start.height, target.height),
      };
    },
  };
}
