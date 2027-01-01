import { springPath, type SpringPath, type SpringShape } from './spring.ts';
import { playScale } from './steadyText.ts';
import { motionDuration } from './timing.ts';

/** 按下不回弹，松开时略微弹过原位再停稳 */
export const PRESS_SPRING: SpringShape = { damping: 1, response: 0.28 };
export const RELEASE_SPRING: SpringShape = { damping: 0.55, response: 0.38 };

/** 点得很快时，松手前还没缩下去多少：先走完这个比例再弹回，否则看不出按过 */
const LEAST_TRAVEL = 0.6;
/** 相邻取样点的间隔，秒。中间由浏览器按屏幕刷新率线性补 */
const STEP = 0.01;

/** 每条边往里收多少像素。按像素定而不按比例，长条与小键的下陷深度才一致 */
const DEPTH = 1.25;
/** 短边超过这个长度的卡片与封面，照小键的深度几乎看不出，收得更多 */
const LARGE_SIDE = 96;
const LARGE_GAIN = 1.8;

/** Fluent 的 Link 不带网址时也是 `button`，它是文字链接，不算按键 */
export const PRESS_KEYS =
  'button:not(.fui-Link), [role="button"], [role^="menuitem"], [data-press="art"]';
const INERT = ':disabled, [aria-disabled="true"], [data-press="off"]';
/** 开菜单或浮层的键。浮层按键的矩形定位，下拉框的列表还按它定宽：弹回途中量它要得到停稳后的矩形 */
const OPENS = '[aria-haspopup], [aria-expanded]';
/** 右键按住时也往里收的块：列表行、卡片与封面，松开就弹出它的菜单 */
const OWNS_MENU = '[data-press-menu]';
/** 不常驻图层的封面（见 `global.css`） */
const COVER = '[data-press-art], [data-tile-face]';
/** 逐帧写缩放的面：封面，和跟着它缩的按键层 */
const PER_FRAME = `${COVER}, [data-press-follow]`;
/** 逐帧写缩放时单帧最多推进的毫秒数：主线程卡住后接着走，不跳到后面 */
const LONGEST_FRAME = 32;

export function pressScale(width: number, height: number): number {
  const gain = Math.min(width, height) > LARGE_SIDE ? LARGE_GAIN : 1;
  return 1 - (2 * DEPTH * gain) / Math.max(36, Math.sqrt(width * height));
}

/**
 * 跟着按键一起缩的那一块：下拉框的键在外框里面；单独浮着的圆键连同外框（`data-key-shell`）整颗缩；盖在卡片上的
 * 透明按钮写 `data-press="parent"`，缩的是卡片；整块能点的图块写 `data-press="art"`，只缩里面的封面，封面下的文字不动
 */
function surfaceOf(key: HTMLElement): HTMLElement {
  if (key.dataset['press'] === 'parent') return key.parentElement ?? key;
  if (key.dataset['press'] === 'art')
    return key.querySelector<HTMLElement>('[data-press-art]') ?? key;
  return key.closest<HTMLElement>('.fui-Dropdown, [data-key-shell]') ?? key;
}

/**
 * 盖在封面上的按键层写 `data-press-follow`，跟着封面一起缩。
 * 同一父级里可能有几层（封面墙共用按键层），中心与封面对得上的才算这张的
 */
function followersOf(key: HTMLElement, surface: HTMLElement): HTMLElement[] {
  if (!surface.matches(COVER)) return [];
  const at = surface.getBoundingClientRect();
  const layers = key.parentElement?.querySelectorAll<HTMLElement>('[data-press-follow]') ?? [];
  return [...layers].filter((layer) => {
    const box = layer.getBoundingClientRect();
    return (
      box.width > 0 &&
      Math.abs(box.left + box.right - at.left - at.right) < 4 &&
      Math.abs(box.top + box.bottom - at.top - at.bottom) < 4
    );
  });
}

/** 虚拟列表的行靠 `transform` 平移到位，`scale` 会把这段平移一起缩小：把缩放中心移到平移后的正中 */
function centre(surface: HTMLElement): void {
  const { transform } = getComputedStyle(surface);
  if (transform === 'none' || transform === '') return;
  const { e, f } = new DOMMatrixReadOnly(transform);
  surface.style.transformOrigin = `${surface.offsetWidth / 2 + e}px ${surface.offsetHeight / 2 + f}px`;
}

/** 量尺寸时去掉了缩放的元素，值是解除它的函数 */
const resting = new WeakMap<HTMLElement, () => void>();

/**
 * 在 `ms` 毫秒内，量 `element` 得到缩放之前的矩形。`scaled` 是带缩放的那一块，即 `element` 自己或它的外层
 *
 * 浮层照画面上的矩形定位的话，键弹回途中大小来回变，浮层会跟着抖
 */
function measureAtRest(element: HTMLElement, scaled: HTMLElement, ms: number): void {
  resting.get(element)?.();
  const own = Object.getOwnPropertyDescriptor(element, 'getBoundingClientRect');
  const live = element.getBoundingClientRect.bind(element);
  element.getBoundingClientRect = () => {
    const rect = live();
    const scale = Number.parseFloat(getComputedStyle(scaled).scale) || 1;
    // 缩放中心是带缩放那一块的正中
    const about = scaled === element ? rect : scaled.getBoundingClientRect();
    const x = about.left + about.width / 2;
    const y = about.top + about.height / 2;
    return new DOMRect(
      x + (rect.left - x) / scale,
      y + (rect.top - y) / scale,
      rect.width / scale,
      rect.height / scale,
    );
  };
  const restore = () => {
    clearTimeout(timer);
    if (own) Object.defineProperty(element, 'getBoundingClientRect', own);
    else Reflect.deleteProperty(element, 'getBoundingClientRect');
  };
  const timer = setTimeout(restore, ms);
  resting.set(element, restore);
}

interface Path extends SpringPath {
  /** 终点 */
  readonly to: number;
}

/** 按下的一段走到 `seconds` 时松手，接下来的走法：没走够 `LEAST_TRAVEL` 的先走够，再带着当时的速度弹回 */
function turnBack(press: Path, seconds: number): Path {
  const enough = 1 - (1 - press.to) * LEAST_TRAVEL;
  let turn = seconds;
  while (turn < press.seconds && press.at(turn).value > enough) turn += STEP;
  const from = press.at(turn);
  const back = springPath(RELEASE_SPRING, from.value, from.velocity, 1);
  const wait = turn - seconds;
  return {
    to: 1,
    seconds: wait + back.seconds,
    at: (time) => (time < wait ? press.at(seconds + time) : back.at(time - wait)),
  };
}

/** 播放中的一段。`currentTime` 是走到的毫秒数 */
type Run = Pick<Animation, 'currentTime' | 'cancel'>;

/** 整段一次算好交给浏览器动画：点击引起的重渲染不会让它卡住 */
function animate(surface: HTMLElement, path: Path, ms: number, stay: boolean): Run {
  const count = Math.ceil(path.seconds / STEP);
  const values = Array.from({ length: count + 1 }, (_, index) =>
    index === count ? path.to : path.at((path.seconds * index) / count).value,
  );
  return playScale(surface, values, { duration: ms, fill: stay ? 'forwards' : 'none' });
}

/**
 * 逐帧写样式，用于不常驻图层的封面与跟着它的按键层。交给浏览器动画的话，封面只在动画期间进合成层，
 * 画面在开始与结束时各突变一次清晰度
 */
function repaint(surface: HTMLElement, path: Path, ms: number, stay: boolean): Run {
  let time = 0;
  let last = performance.now();
  const step = () => {
    const now = performance.now();
    time = Math.min(ms, time + Math.min(now - last, LONGEST_FRAME));
    last = now;
    if (time < ms) {
      surface.style.scale = String(path.at((path.seconds * time) / ms).value);
      frame = requestAnimationFrame(step);
    } else surface.style.scale = stay ? String(path.to) : '';
  };
  let frame = requestAnimationFrame(step);
  return {
    get currentTime() {
      return time;
    },
    cancel: () => cancelAnimationFrame(frame),
  };
}

/**
 * 让所有按键按住时往里收、松开时弹回，返回停止监听的函数。键上写 `data-press="off"` 可以不参与；
 * 有右键菜单的行与卡片写 `data-press-menu`，右键按住时同样往里收
 *
 * 只动 `scale`，不占用按键自己的 `transition`。文字不跳动靠 `global.css` 里按键常驻的图层
 */
export function watchPress(root: Document, reduced: () => boolean): () => void {
  let held: {
    readonly button: number;
    readonly key: HTMLElement;
    /** 第一个是主面，其余跟着它走同一条曲线 */
    readonly surfaces: readonly [HTMLElement, ...HTMLElement[]];
    readonly box: DOMRect;
  } | null = null;
  /** 每块面上最近播的一段。改道时从它此刻的位置与速度接着走 */
  const latest = new WeakMap<HTMLElement, { path: Path; motion: Run; ms: number }>();

  const play = (surface: HTMLElement, path: Path, stay: boolean) => {
    const before = latest.get(surface)?.motion;
    const ms = motionDuration(path.seconds * 1000, reduced());
    const start = surface.matches(PER_FRAME) ? repaint : animate;
    latest.set(surface, { path, motion: start(surface, path, ms, stay), ms });
    before?.cancel();
  };

  /** 那一段走到了第几秒。按进度换算：减弱动效时整段压在 1 毫秒里 */
  const reached = (path: Path, motion: Run, ms: number) =>
    typeof motion.currentTime === 'number'
      ? (path.seconds * motion.currentTime) / ms
      : path.seconds;

  const within = (box: DOMRect, event: MouseEvent) =>
    event.clientX >= box.left &&
    event.clientX < box.right &&
    event.clientY >= box.top &&
    event.clientY < box.bottom;

  const release = () => {
    if (!held) return;
    const { key, surfaces } = held;
    const [lead] = surfaces;
    const pressed = latest.get(lead);
    held = null;
    if (!pressed) return;
    const { path, motion, ms } = pressed;
    const back = turnBack(path, reached(path, motion, ms));
    for (const surface of surfaces) play(surface, back, false);
    if (!key.matches(OPENS)) return;
    for (const element of new Set([key, lead])) {
      // `data-press="art"` 的键自己不缩，缩的是它里面的封面
      if (lead.contains(element)) {
        measureAtRest(element, lead, motionDuration(back.seconds * 1000, reduced()));
      }
    }
  };

  const press = (event: PointerEvent) => {
    release();
    const { button, target } = event;
    if ((button !== 0 && button !== 2) || !event.isPrimary || !(target instanceof Element)) return;
    const key = target.closest<HTMLElement>(button === 0 ? PRESS_KEYS : OWNS_MENU);
    if (!key || (button === 0 && key.matches(INERT))) return;
    const surface = surfaceOf(key);
    const surfaces = [surface, ...followersOf(key, surface)] as const;
    const to = pressScale(surface.offsetWidth, surface.offsetHeight);
    const before = latest.get(surface);
    const from = before
      ? before.path.at(reached(before.path, before.motion, before.ms))
      : { value: 1, velocity: 0 };
    // 圆键点得中的范围是整个外框，指针在外框里就不算移出
    const reach = key.closest('[data-key-shell]') ?? key;
    held = { button, key, surfaces, box: reach.getBoundingClientRect() };
    const path = { ...springPath(PRESS_SPRING, from.value, from.velocity, to), to };
    for (const each of surfaces) {
      centre(each);
      play(each, path, true);
    }
  };

  const move = (event: PointerEvent) => {
    if (held && !within(held.box, event)) release();
  };

  // 收进去的一圈点不中：在键原来的范围里松开时，浏览器把点击或右键发给了键的上级，这里改发给键
  const lift = (event: PointerEvent) => {
    const missed =
      held &&
      event.button === held.button &&
      within(held.box, event) &&
      event.target instanceof Node &&
      !held.key.contains(event.target)
        ? held.key
        : null;
    release();
    if (!missed) return;
    const type = event.button === 0 ? 'click' : 'contextmenu';
    const redirect = (astray: MouseEvent) => {
      astray.stopImmediatePropagation();
      astray.preventDefault();
      if (type === 'click') missed.click();
      else missed.dispatchEvent(new MouseEvent(type, astray));
    };
    root.addEventListener(type, redirect, { capture: true, once: true });
    setTimeout(() => root.removeEventListener(type, redirect, { capture: true }));
  };

  // 指针被别处接管，说明已经拖起来了：这次按下作废，松手时也不补发点击
  const taken = (event: PointerEvent) => {
    if (held && event.target instanceof Node && !held.key.contains(event.target)) release();
  };

  const listeners = new AbortController();
  const options = { capture: true, passive: true, signal: listeners.signal };
  root.addEventListener('pointerdown', press, options);
  root.addEventListener('pointermove', move, options);
  root.addEventListener('gotpointercapture', taken, options);
  root.addEventListener('pointerup', lift, options);
  root.addEventListener('pointercancel', release, options);
  root.addEventListener('dragstart', release, options);
  root.defaultView?.addEventListener('blur', release, { signal: listeners.signal });
  return () => {
    release();
    listeners.abort();
  };
}
