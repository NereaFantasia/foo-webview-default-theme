import { trackKeyMenu } from './keyMenu.ts';
import { RELEASE_SPRING } from './pressMotion.ts';
import { FULL_REST, spring, springPath, type SpringShape } from './spring.ts';
import { playScale, toDevicePixel } from './steadyText.ts';
import type { SurfaceTransition } from './surfaceTransition.ts';
import { motionDuration } from './timing.ts';

/** 菜单从哪里来：一颗键，或指针所在的一点（视口坐标） */
export type MenuSource = HTMLElement | { readonly x: number; readonly y: number };

const SHAPE: SpringShape = { damping: 0.82, response: 0.4 };
const RETURN: SpringShape = { damping: 0.72, response: 0.34 };
const FOLD: SpringShape = { damping: 1, response: 0.28 };
const REVEAL: SpringShape = { damping: 1, response: 0.34 };
const POP: SpringShape = { damping: 1, response: 0.3 };
const QUICK: SpringShape = { damping: 1, response: 0.2 };
const DROP: SpringShape = { damping: 1, response: 0.16 };
const LEAVE: SpringShape = { damping: 1, response: 0.24 };
/** 正文开始与结束时的大小 */
const SMALL = '0.8';
/**
 * 有共用图形时，其余内容入场滑多远，CSS 像素；离它每远 1 像素晚多少毫秒出现。滑动距离用时取整到设备像素：
 * 菜单项的图层按起点画好后不再重画，起点落在半个像素上，停稳后文字仍发虚
 */
const SLIDE = 6;
const SPREAD = 0.35;
const GONE = { opacity: 0, scale: '1.5', filter: 'blur(6px)' };
const CLEAR = { opacity: 1, scale: '1', filter: 'blur(0px)' };
/** 菜单开着时仍要保留的几段：键与仿画的键一直藏着，关闭时才还原 */
const HELD = ['key', 'glass', 'glyph', 'skin', 'mark'];
/**
 * 藏起的键连毛玻璃一起撤掉。视图过渡把具名元素的 `backdrop-filter` 搬到快照组上，不受元素自己的不透明度影响，
 * 只写 `opacity: 0` 时菜单上面会露出一块模糊的键形
 */
const NO_GLASS: Keyframe[] = [{ backdropFilter: 'none' }, { backdropFilter: 'none' }];

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/**
 * 改尺寸的一段只走到弹簧第一次到位，余下的过冲与回弹改用缩放：边框只能落在整像素上，慢慢走两三个像素时
 * 会停几帧、跳一格，缩放能走不到一像素的距离
 */
function landing(shape: SpringShape) {
  const path = springPath(shape, 1, 0, 0);
  let at = 0;
  while (path.at(at).value > 0) at += 0.0005;
  const steps = 40;
  const points = Array.from({ length: steps + 1 }, (_, index) =>
    index === steps ? 1 : 1 - path.at((at * index) / steps).value,
  );
  return {
    ms: at * 1000,
    easing: `linear(${points.map((point) => point.toFixed(4)).join(',')})`,
    /** 到位后冲过头多少，占全程的比例 */
    over: (seconds: number) => -path.at(at + seconds).value,
    restMs: (path.seconds * FULL_REST - at) * 1000,
  };
}
const GROW = landing(SHAPE);
const HOME = landing(RETURN);
/** 菜单缩回后由键接着走完的回弹：先压小约 8% 再弹回 */
const BOUNCE = springPath(RELEASE_SPRING, 1, -2.5, 1);
const BOUNCE_ID = 'menu-bounce';
/** 键退出「菜单开着」的样子时图标变色要多久，毫秒，比 Fluent 按钮的 `durationFaster` 略长 */
const INK_MS = 110;

/** 底板自己的底、描边与投影都不画，只剩上面仿画的键 */
const BARE = { backgroundColor: 'transparent', borderColor: 'transparent', boxShadow: 'none' };
/** 底板自己画了与键同类的样子时，只有底色从键那里变来 */
const DRESSED = { backgroundColor: 'var(--bg-menu)' };

type Side = 'left' | 'right';
type Rise = 'top' | 'bottom';

/** 键在视口里的位置与圆角。菜单开着时键可能随悬停一起撤掉，收起时回到最后记下的位置 */
interface Place {
  readonly rect: DOMRect;
  readonly radius: number;
}

/** 键此刻看得见。键自己由动画藏着，只看它的上级 */
function shown(body: HTMLElement): boolean {
  let parent = body.parentElement;
  // `display: contents` 的元素没有盒，`checkVisibility` 一律答假，往上找有盒的一级
  while (parent && getComputedStyle(parent).display === 'contents') parent = parent.parentElement;
  return (
    body.isConnected &&
    (parent?.checkVisibility({ opacityProperty: true }) ?? false) &&
    body.getBoundingClientRect().width > 0
  );
}

/**
 * 菜单从一颗键或指针处长出来，关闭时回到那里
 *
 * - 从自成一块的键（外框写 `data-key-shell`）：底板从键的样子变大，边变大边由键的底色变成菜单的底，看上去是键
 *   自己变成菜单；关闭时变回键的样子，缩到键的大小，在还没停稳的那一刻换成真键，余下的回弹由键走完
 * - 从共用一块底的键：底板由键的矩形走到菜单的矩形，键糊掉并藏起；关闭时原路缩回。键与菜单里都有
 *   `data-menu-anchor` 时两者是同一枚图形：展开时它从键上的位置走到菜单里，其余内容由近到远淡入；收起时各在原处淡入淡出
 * - 从点：整块以那一点为中心弹开，关闭时略缩小并淡出
 *
 * 透明度都写在底板与正文两层上，不写在外层，原因见 `createMenuTransition`
 */
export function createMenuGrowth(
  element: HTMLElement,
  source: () => MenuSource | null,
): SurfaceTransition {
  const part = (name: string) => element.querySelector<HTMLElement>(`[data-menu-${name}]`);
  const backplate = part('backplate');
  const viewport = part('viewport');
  const content = part('content');
  if (!backplate || !viewport || !content) throw new Error('菜单缺少表面层');
  /** 底板自己画了与键同类的底、描边与高光（沉浸视图的编辑面板），不蒙仿画的键，只借图标；`--bg-menu` 给键的底色 */
  const dressed = backplate.hasAttribute('data-menu-dressed');
  const running = new Map<string, Animation>();
  let generation = 0;
  let frame = 0;
  let ink: ReturnType<typeof setTimeout> | undefined;
  let instant = false;
  let home: Place | null = null;
  let untrack: (() => void) | undefined;
  /** 底板上仿画的键：底色、描边、高光与图标 */
  let skin: { readonly node: HTMLElement; readonly glyph: SVGElement | null } | null = null;

  function stop(name: string): void {
    running.get(name)?.cancel();
    running.delete(name);
  }

  function run(
    name: string,
    target: Element,
    frames: Keyframe[],
    ms: number,
    timing: KeyframeAnimationOptions = {},
  ): void {
    const animation = target.animate(frames, {
      fill: 'both',
      ...timing,
      duration: motionDuration(ms, instant),
      delay: instant ? 0 : (timing.delay ?? 0),
    });
    running.get(name)?.cancel();
    running.set(name, animation);
  }

  /** `like` 里各项此刻的值 */
  function now(target: Element, like: Keyframe): Keyframe {
    const style = getComputedStyle(target);
    return Object.fromEntries(
      Object.keys(like).map((key) => [key, String(Reflect.get(style, key))]),
    );
  }

  /** 从此刻的样子走到 `to`；`from` 给出首次出现时的起点 */
  function go(
    name: string,
    target: Element,
    from: Keyframe | null,
    to: Keyframe,
    shape: SpringShape,
    delay = 0,
  ): void {
    const { ms, easing } = spring(shape.damping, shape.response);
    run(name, target, [from ?? now(target, to), to], ms, { easing, delay });
  }

  /**
   * 展开与收起途中，正文按原尺寸画成一张图来缩放。否则文字按途中的尺寸反复重画，字高要取整，
   * 停稳的一刻会高出一个像素
   */
  function freeze(moving: boolean): void {
    for (const layer of [viewport, content])
      layer?.style.setProperty('will-change', moving ? 'transform' : '');
    // 共用图形途中会移出它在菜单里的格子，装着它的几层这时不裁剪。放不下、要滚动的那层照旧
    let node = part('anchor')?.parentElement;
    for (; node && node !== content; node = node.parentElement)
      if (!moving || node.scrollHeight <= node.clientHeight)
        node.style.overflow = moving ? 'visible' : '';
  }

  function letGo(): void {
    untrack?.();
    untrack = undefined;
  }

  function settle(held: readonly string[] = []): void {
    generation++;
    cancelAnimationFrame(frame);
    clearTimeout(ink);
    freeze(false);
    for (const name of [...running.keys()]) if (!held.includes(name)) stop(name);
    for (const node of [backplate, viewport, content])
      node?.style.removeProperty('transform-origin');
    if (!held.length) undress();
  }

  /**
   * 键的矩形，写成菜单四边往里收多少。有的菜单打开后才读到内容、中途变大，
   * 因此离键近的两边写距离，另两边按键的大小从菜单当时的尺寸里减
   */
  function keyFrames({ rect: at, radius: corner }: Place) {
    const box = element.getBoundingClientRect();
    const gap = {
      top: at.top - box.top,
      right: box.right - at.right,
      bottom: box.bottom - at.bottom,
      left: at.left - box.left,
    };
    const x = gap.left <= gap.right ? 'left' : 'right';
    const y = gap.top <= gap.bottom ? 'top' : 'bottom';
    const near = (distance: number) => `${distance}px`;
    const far = (distance: number, size: number) => `calc(100% - ${distance + size}px)`;
    const inset = {
      top: y === 'top' ? near(gap.top) : far(gap.bottom, at.height),
      right: x === 'right' ? near(gap.right) : far(gap.left, at.width),
      bottom: y === 'bottom' ? near(gap.bottom) : far(gap.top, at.height),
      left: x === 'left' ? near(gap.left) : far(gap.right, at.width),
    };
    const radius = `${Math.min(corner, at.width / 2, at.height / 2)}px`;
    return {
      plate: { ...inset, borderRadius: radius },
      clip: {
        clipPath: `inset(${inset.top} ${inset.right} ${inset.bottom} ${inset.left} round ${radius})`,
      },
      x,
      y,
    } as const;
  }

  /**
   * 仿画的图标对准键上的图标，按离菜单近的两边定位。打开时键多半还没从按下弹回，量到的是缩小后的位置，
   * 收起前要再对一次，换成真键时才不错位
   */
  function aim(copy: SVGElement, drawn: SVGElement, shell: HTMLElement, x: Side, y: Rise): void {
    const size = Number.parseFloat(getComputedStyle(drawn).width);
    const [at, dot] = [shell.getBoundingClientRect(), drawn.getBoundingClientRect()];
    const middle = { x: (dot.left + dot.right) / 2, y: (dot.top + dot.bottom) / 2 };
    Object.assign(copy.style, {
      [x]: `${Math.abs(middle.x - at[x]) - size / 2}px`,
      [y]: `${Math.abs(middle.y - at[y]) - size / 2}px`,
      width: `${size}px`,
      height: `${size}px`,
    });
  }

  /** 底板换上键的样子：底色、描边、上沿高光与图标照抄 */
  function dress(plate: HTMLElement, shell: HTMLElement, key: HTMLElement, x: Side, y: Rise): void {
    const look = getComputedStyle(shell);
    const edge = getComputedStyle(shell, '::before');
    const fill = { position: 'absolute', borderRadius: 'inherit' };
    const node = document.createElement('div');
    // 底板的边框占着一圈，往外让出它才与键的外框重合
    Object.assign(node.style, fill, { inset: `-${getComputedStyle(plate).borderTopWidth}` });
    if (!dressed) {
      Object.assign(node.style, {
        backgroundColor: look.backgroundColor,
        boxShadow: look.boxShadow,
      });
      const light = node.appendChild(document.createElement('div'));
      Object.assign(light.style, fill, {
        inset: '0',
        boxShadow: edge.boxShadow,
        maskImage: edge.maskImage,
      });
      // 有的键在底上另铺一层颜色
      const wash = shell.querySelector('[data-key-wash]');
      if (wash) {
        const { backgroundColor, boxShadow } = getComputedStyle(wash);
        const tone = node.appendChild(document.createElement('div'));
        Object.assign(tone.style, fill, { inset: '0', backgroundColor, boxShadow });
      }
    }
    const drawn = key.querySelector('svg');
    const glyph = drawn ? (drawn.cloneNode(true) as SVGElement) : null;
    if (drawn && glyph) {
      aim(glyph, drawn, shell, x, y);
      Object.assign(glyph.style, {
        position: 'absolute',
        color: getComputedStyle(drawn).color,
        transition: 'color 50ms linear',
      });
      node.append(glyph);
    }
    plate.append(node);
    skin = { node, glyph };
  }

  function undress(): void {
    skin?.node.remove();
    skin = null;
  }

  /** 菜单里除共用图形以外的内容，从它的兄弟起逐层往外 */
  function around(anchor: HTMLElement): Element[] {
    const rest: Element[] = [];
    for (let node: Element = anchor; node !== content && node.parentElement;) {
      const parent = node.parentElement;
      for (const child of parent.children) if (child !== node) rest.push(child);
      node = parent;
    }
    return rest;
  }

  /**
   * 展开时共用图形从键上走到菜单里，其余内容离它越远越晚出现。键上与菜单里的两枚只画一枚：键还在从按下弹回，
   * 两枚都画会错开成重影
   *
   * 收起时它留在原处，与其余内容一起淡出，键上的那枚随键淡入。走回键上再换成真键的话，两层各自对齐像素，会跳一下
   */
  function carry(
    anchor: HTMLElement,
    there: Element,
    visible: boolean,
    fresh: boolean,
    y: Rise,
  ): void {
    const at = anchor.getBoundingClientRect();
    const rest = around(anchor).map((node) => {
      const { top, bottom } = node.getBoundingClientRect();
      return { node, far: Math.abs((top + bottom) / 2 - (at.top + at.bottom) / 2) };
    });
    if (visible) {
      const drawn = there.getBoundingClientRect();
      // 静止的图层停在整像素上，按小数位置起步会差半格
      const [x, top] = [
        toDevicePixel(drawn.left) - toDevicePixel(at.left),
        toDevicePixel(drawn.top) - toDevicePixel(at.top),
      ];
      const onKey = {
        translate: `${x}px ${top}px`,
        scale: String(drawn.height / anchor.offsetHeight || 1),
      };
      anchor.style.transformOrigin = '0 0';
      run('mark', there, [{ opacity: 0 }, { opacity: 0 }], 1);
      run(
        'anchor',
        anchor,
        [fresh ? onKey : now(anchor, onKey), { translate: '0px 0px', scale: '1' }],
        GROW.ms,
        { easing: GROW.easing },
      );
      if (!fresh) go('dim', anchor, null, { opacity: 1 }, REVEAL);
    } else {
      stop('mark');
      go('dim', anchor, null, { opacity: 0 }, DROP);
    }
    const slide = toDevicePixel(SLIDE);
    const hidden = { opacity: 0, translate: `0px ${y === 'top' ? -slide : slide}px` };
    const clear = { opacity: 1, translate: '0px 0px' };
    for (const [index, { node, far }] of rest.entries()) {
      const name = `rest-${index}`;
      if (visible) go(name, node, fresh ? hidden : null, clear, REVEAL, 30 + far * SPREAD);
      else go(name, node, null, { opacity: 0 }, DROP);
    }
  }

  function fromKey(key: HTMLElement, visible: boolean, fresh: boolean): void {
    if (!backplate || !viewport || !content) return;
    // 强制颜色下键与菜单都由系统上色，没有可沿用的样子
    const shell = matchMedia('(forced-colors: active)').matches
      ? null
      : key.closest<HTMLElement>('[data-key-shell]');
    const body = shell ?? key;
    const present = shown(body);
    if (present)
      home = {
        rect: body.getBoundingClientRect(),
        radius: Number.parseFloat(getComputedStyle(body).borderTopLeftRadius) || 0,
      };
    if (!home) return;
    const { plate, clip, x, y } = keyFrames(home);
    const radius = getComputedStyle(element).borderTopLeftRadius;
    const full = {
      plate: { top: '0px', right: '0px', bottom: '0px', left: '0px', borderRadius: radius },
      clip: { clipPath: `inset(0px 0px 0px 0px round ${radius})` },
    };
    const hidden = { opacity: 0, scale: SMALL, filter: 'blur(8px)' };
    const anchor = shell ? null : part('anchor');
    const there = anchor && key.querySelector('[data-menu-anchor]');
    const glyph = there ? null : key.querySelector('svg');
    if (anchor && there) carry(anchor, there, visible, fresh, y);
    content.style.transformOrigin = `${x} ${y}`;

    if (visible) {
      for (const bounce of body.getAnimations()) if (bounce.id === BOUNCE_ID) bounce.cancel();
      for (const name of ['swap', 'leave', 'swell']) stop(name);
      if (shell && fresh) dress(backplate, shell, key, x, y);
      const { ms, easing } = GROW;
      run('plate', backplate, [fresh ? plate : now(backplate, plate), full.plate], ms, { easing });
      run('clip', viewport, [fresh ? clip : now(viewport, clip), full.clip], ms, { easing });
      swell(backplate, home, x, y);
      if (!there) go('text', content, fresh ? hidden : null, CLEAR, REVEAL, 20);
      if (skin) {
        const { ms: castMs, easing: cast } = spring(REVEAL.damping, REVEAL.response);
        const flat = dressed ? DRESSED : BARE;
        go('skin', skin.node, fresh ? { opacity: 1 } : null, { opacity: 0 }, REVEAL);
        // 只给起点，终点是底板自己的样子：菜单底色中途换了也跟得上
        run('tone', backplate, [{ ...(fresh ? flat : now(backplate, flat)), offset: 0 }], castMs, {
          easing: cast,
        });
        run('key', body, [{ opacity: 0 }, { opacity: 0 }], 1);
        run('glass', body, NO_GLASS, 1);
        if (skin.glyph) go('glyph', skin.glyph, fresh ? CLEAR : null, GONE, POP);
        return;
      }
      go('fade', backplate, fresh ? { opacity: 0 } : null, { opacity: 1 }, DROP);
      go('key', key, null, { opacity: 0 }, QUICK);
      if (glyph) go('glyph', glyph, null, GONE, QUICK);
      return;
    }

    // 开完之后裁剪已经撤掉，没有能接着走的值，从铺满的样子开始
    const clipped = running.has('clip') ? now(viewport, clip) : full.clip;
    if (!there) go('text', content, null, hidden, QUICK);
    if (skin) {
      const { ms, easing } = HOME;
      run('plate', backplate, [now(backplate, plate), plate], ms, { easing });
      run('clip', viewport, [clipped, clip], ms, { easing });
      go('skin', skin.node, null, { opacity: 1 }, DROP);
      // 晚一点才变透，途中不露出后面的页面
      go('tone', backplate, null, dressed ? DRESSED : BARE, DROP, 80);
      if (!present) {
        // 键已随悬停撤掉：缩回它原来的位置并淡出。指针还在封面上时键会自己淡入，不拦着
        stop('key');
        stop('glass');
        go('swap', backplate, null, { opacity: 0 }, DROP, ms / 2);
        go('leave', viewport, null, { opacity: 0 }, DROP, ms / 2);
        return;
      }
      if (shell && glyph && skin.glyph) aim(skin.glyph, glyph, shell, x, y);
      handOver([backplate, viewport], body, skin.glyph, glyph);
      return;
    }
    go('clip', viewport, clipped, clip, FOLD);
    go('plate', backplate, null, plate, FOLD);
    go('fade', backplate, null, { opacity: 0 }, LEAVE, 40);
    if (!running.has('key')) return;
    // 有的键只在悬停时显示，还原到它自己此刻该有的样子
    const { opacity } = getComputedStyle(key);
    stop('key');
    go('key', key, { opacity }, { opacity: getComputedStyle(key).opacity }, POP);
    if (glyph) go('glyph', glyph, null, CLEAR, POP);
  }

  /** 展开到位之后的过冲与回弹 */
  function swell(plate: HTMLElement, { rect }: Place, x: Side, y: Rise): void {
    const box = element.getBoundingClientRect();
    const reach = { x: 1 - rect.width / box.width, y: 1 - rect.height / box.height };
    const steps = 32;
    const frames = Array.from({ length: steps + 1 }, (_, index) => {
      const over = index === steps ? 0 : GROW.over((GROW.restMs / 1000) * (index / steps));
      return { scale: `${1 + over * reach.x} ${1 + over * reach.y}` };
    });
    plate.style.transformOrigin = `${x} ${y}`;
    run('swell', plate, frames, GROW.restMs, { delay: GROW.ms, fill: 'none' });
  }

  /** 菜单缩到键的大小时换成真键：两边的显隐写在同一条时间轴的同一刻，中间没有空帧 */
  function handOver(
    [plate, view]: readonly [HTMLElement, HTMLElement],
    body: HTMLElement,
    copy: SVGElement | null,
    glyph: SVGElement | null,
  ): void {
    const whole = HOME.ms + 50;
    const offset = HOME.ms / whole;
    const cut = (before: number, after: number) => [
      { opacity: before },
      { opacity: before, offset },
      { opacity: after, offset },
      { opacity: after },
    ];
    run('swap', plate, cut(1, 0), whole);
    run('leave', view, cut(1, 0), whole);
    run('key', body, cut(0, 1), whole);
    run('glass', body, NO_GLASS, HOME.ms, { fill: 'none' });
    if (copy) {
      go('glyph', copy, null, CLEAR, DROP, 30);
      ink = setTimeout(() => {
        if (glyph) copy.style.color = getComputedStyle(glyph).color;
      }, INK_MS);
    }
    if (instant) return;
    // 菜单此后随即卸载，回弹要接着走，不记在 `running` 里
    const steps = 24;
    const values = Array.from({ length: steps + 1 }, (_, index) =>
      index === steps ? 1 : BOUNCE.at((BOUNCE.seconds * index) / steps).value,
    );
    playScale(body, values, {
      id: BOUNCE_ID,
      duration: BOUNCE.seconds * 1000,
      delay: HOME.ms,
    });
  }

  function fromPoint(at: { x: number; y: number }, visible: boolean, fresh: boolean): void {
    if (!backplate || !viewport || !content) return;
    const box = element.getBoundingClientRect();
    const x = clamp(at.x - box.left, 0, box.width);
    const y = clamp(at.y - box.top, 0, box.height);
    const shape = visible ? POP : DROP;
    for (const [name, layer] of Object.entries({ backplate, viewport })) {
      layer.style.transformOrigin = `${x}px ${y}px`;
      const from = fresh ? { scale: SMALL, opacity: 0 } : null;
      const to = visible ? { scale: '1', opacity: 1 } : { scale: '0.96', opacity: 0 };
      go(name, layer, from, to, shape);
    }
    if (visible)
      go('text', content, fresh ? { filter: 'blur(6px)' } : null, { filter: 'blur(0px)' }, QUICK);
  }

  function start(visible: boolean, fresh: boolean): void {
    freeze(true);
    const from = source() ?? { x: 0, y: 0 };
    if (from instanceof HTMLElement) fromKey(from, visible, fresh);
    else fromPoint(from, visible, fresh);
  }

  return {
    async play(visible, reduced) {
      const fresh = visible && running.size === 0;
      const mine = ++generation;
      cancelAnimationFrame(frame);
      instant = reduced;
      const from = source();
      if (visible && from instanceof HTMLElement)
        untrack ??= trackKeyMenu(from.closest<HTMLElement>('[data-key-shell]') ?? from);
      if (fresh) {
        // 定位层在这一帧画出来之前才写好位置，等到那时再量；在此之前不显示
        running.set('wait', element.animate({ opacity: [0, 0] }, { duration: 1000, fill: 'both' }));
        await new Promise((resolve) => {
          frame = requestAnimationFrame(resolve);
        });
        if (mine !== generation) return false;
        start(visible, fresh);
        running.get('wait')?.cancel();
        running.delete('wait');
      } else start(visible, fresh);
      try {
        await Promise.all([...running.values()].map((animation) => animation.finished));
      } catch {
        return false;
      }
      if (mine !== generation) return false;
      if (visible) settle(HELD);
      else letGo();
      return true;
    },
    jump: () => settle(),
    setPlaybackRate(rate) {
      for (const animation of running.values()) animation.updatePlaybackRate(rate);
    },
    setPlayState(state) {
      for (const animation of running.values()) {
        if (state === 'paused') animation.pause();
        else animation.play();
      }
    },
    dispose() {
      letGo();
      settle();
    },
  };
}
