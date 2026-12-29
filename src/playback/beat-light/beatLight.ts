/**
 * 播放栏随拍亮起时，光在外框里怎么走：二维光线追踪，外框是圆角矩形，圆角半径取高的一半即胶囊
 * 光从底边的中段射出，在内壁间来回反射，传到左右两端。结果按光走过的路程分成几层，各层先后亮起，就是光传开的过程
 */

/** 第一层是底边往上的直射，其余是向两端传开的光，由近到远 */
export const LIGHT_LAYERS = 5;

/** 直射与传开各追踪的光线数 */
const RAYS = 40_000;
/** 光线上相邻两个取样点的间隔，CSS 像素；传开的光在宽的外框里取得更疏 */
const STEP = 0.6;
/** 直射的光源半宽（占外框宽的比例，标准差）与光走多远减到 1/e，CSS 像素 */
const DIRECT = { spread: 0.2, fade: 13 };
/**
 * 传开的光：光源半宽、与水平方向的夹角（弧度，标准差）、减到 1/e 的路程，与最远的一层的路程（占外框宽的比例）
 * 减到 1/e 的路程取 `fade` CSS 像素与外框宽乘 `fadePerWidth` 中较大的一个，整条底栏这样宽的外框里光才铺得到两端
 */
const GUIDED = { spread: 0.05, tilt: 0.42, fade: 420, fadePerWidth: 0.45, reach: 0.67 };
/** 上下两边近于镜面，两端与圆角是磨砂的：镜面的圆头会聚出细纹，压在两端的图标下像污渍 */
const WALL = { keep: 0.9, scatter: 0.02 };
const END = { keep: 0.55, scatter: 0.55 };
/** 光照到内壁时留在壁上的一份，画成贴着边缘的亮线 */
const RIM = 4.5;
/** 外框里的光柔化多少（标准差），CSS 像素；贴边的亮线不柔化 */
const SOFT = 3;

export interface LightMaps {
  /** 像素尺寸 */
  readonly width: number;
  readonly height: number;
  /** 各层逐像素的光量，长度 `LIGHT_LAYERS`。与光线数、清晰度无关 */
  readonly layers: readonly Float32Array[];
}

/** 固定种子的随机数：同样的尺寸每次得到同样的光 */
function createRandom() {
  let seed = 7;
  const next = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const normal = () => Math.sqrt(-2 * Math.log(next() + 1e-12)) * Math.cos(2 * Math.PI * next());
  return { next, normal };
}

interface Hit {
  distance: number;
  /** 内法线 */
  nx: number;
  ny: number;
}

/** 外框左右两侧的圆角半径，CSS 像素，同一侧上下两角相同，不超过高的一半 */
export interface Corners {
  readonly left: number;
  readonly right: number;
}

/** 四个圆角的半径、圆心与朝向 */
function quarters(width: number, height: number, { left, right }: Corners) {
  return [
    { radius: left, cx: left, cy: left, sx: -1, sy: -1 },
    { radius: left, cx: left, cy: height - left, sx: -1, sy: 1 },
    { radius: right, cx: width - right, cy: right, sx: 1, sy: -1 },
    { radius: right, cx: width - right, cy: height - right, sx: 1, sy: 1 },
  ].filter(({ radius }) => radius > 0);
}

/** 从 (x, y) 沿单位方向 (dx, dy) 走到内壁 */
function hitWall(
  x: number,
  y: number,
  dx: number,
  dy: number,
  width: number,
  height: number,
  corners: Corners,
  round: ReturnType<typeof quarters>,
): Hit | null {
  let hit: Hit | null = null;
  const nearer = (distance: number) => distance > 1e-3 && distance < (hit?.distance ?? Infinity);
  if (dy !== 0) {
    const distance = ((dy < 0 ? 0 : height) - y) / dy;
    const at = x + dx * distance;
    if (nearer(distance) && at >= corners.left && at <= width - corners.right)
      hit = { distance, nx: 0, ny: -Math.sign(dy) };
  }
  if (dx !== 0) {
    const radius = dx < 0 ? corners.left : corners.right;
    const distance = ((dx < 0 ? 0 : width) - x) / dx;
    const at = y + dy * distance;
    if (nearer(distance) && at >= radius && at <= height - radius)
      hit = { distance, nx: -Math.sign(dx), ny: 0 };
  }
  for (const { radius, cx, cy, sx, sy } of round) {
    const px = x - cx;
    const py = y - cy;
    const along = px * dx + py * dy;
    const inside = along * along - (px * px + py * py - radius * radius);
    if (inside <= 0) continue;
    const distance = Math.sqrt(inside) - along;
    const atX = x + dx * distance;
    const atY = y + dy * distance;
    if (nearer(distance) && (atX - cx) * sx >= 0 && (atY - cy) * sy >= 0)
      hit = { distance, nx: (cx - atX) / radius, ny: (cy - atY) / radius };
  }
  return hit;
}

/** 反复做 1-2-1 平均，`passes` 次的标准差是 √(passes / 2) 像素 */
function soften(values: Float32Array, width: number, height: number, passes: number): void {
  const temp = new Float32Array(values.length);
  const pass = (
    from: Float32Array,
    to: Float32Array,
    stride: number,
    edge: (at: number) => 0 | 1 | 2,
  ) => {
    for (let at = 0; at < from.length; at += 1) {
      const side = edge(at);
      const here = from[at] ?? 0;
      const before = side === 1 ? here : (from[at - stride] ?? here);
      const after = side === 2 ? here : (from[at + stride] ?? here);
      to[at] = (before + 2 * here + after) / 4;
    }
  };
  const column = (at: number) => {
    const x = at % width;
    return x === 0 ? 1 : x === width - 1 ? 2 : 0;
  };
  const row = (at: number) => (at < width ? 1 : at >= width * (height - 1) ? 2 : 0);
  for (let turn = 0; turn < passes; turn += 1) {
    pass(values, temp, 1, column);
    pass(temp, values, width, row);
  }
}

/**
 * 算出 `width` × `height`（CSS 像素）的外框里的光，每 CSS 像素 `scale` 个像素
 * 不给 `corners` 时是胶囊
 */
export function traceLight(
  width: number,
  height: number,
  scale: number,
  corners: Corners = { left: height / 2, right: height / 2 },
): LightMaps {
  const columns = Math.round(width * scale);
  const rows = Math.round(height * scale);
  const round = quarters(width, height, corners);
  const { next, normal } = createRandom();
  const create = () => Array.from({ length: LIGHT_LAYERS }, () => new Float32Array(columns * rows));
  const volume = create();
  const rims = create();

  function put(
    layers: readonly Float32Array[],
    layer: number,
    x: number,
    y: number,
    amount: number,
  ) {
    const column = Math.floor(x * scale);
    const row = Math.floor(y * scale);
    const values = layers[layer];
    if (!values || column < 0 || column >= columns || row < 0 || row >= rows) return;
    const at = row * columns + column;
    values[at] = (values[at] ?? 0) + amount;
  }

  const reach = width * GUIDED.reach;
  const fade = Math.max(GUIDED.fade, width * GUIDED.fadePerWidth);
  // 宽的外框里路程长，取样放疏，免得算上几秒；柔化后看不出
  const step = Math.max(STEP, width / 800);
  const last = LIGHT_LAYERS - 1;
  /** 走了 `travelled` 的光按路程分到相邻两层 */
  function spread(
    layers: readonly Float32Array[],
    x: number,
    y: number,
    amount: number,
    travelled: number,
  ) {
    const at = Math.min(last, 1 + (travelled / reach) * (last - 1));
    const layer = Math.floor(at);
    put(layers, layer, x, y, amount * (1 - at + layer));
    if (layer < last) put(layers, layer + 1, x, y, amount * (at - layer));
  }

  /** 底边中段上的一点 */
  function source(deviation: number): number {
    for (;;) {
      const x = width * (0.5 + deviation * normal());
      if (x >= corners.left && x <= width - corners.right) return x;
    }
  }

  for (let ray = 0; ray < RAYS; ray += 1) {
    const x = source(DIRECT.spread);
    const dx = 2 * next() - 1;
    const dy = -Math.sqrt(1 - dx * dx);
    const up = hitWall(x, height - 0.01, dx, dy, width, height, corners, round);
    const distance = up?.distance ?? 0;
    for (let at = STEP * next(); at < distance; at += STEP)
      put(volume, 0, x + dx * at, height + dy * at, STEP * Math.exp(-at / DIRECT.fade));
  }

  // 最远的一层之外再走四分之一，逐渐减到零
  const end = reach * 1.25;
  for (let ray = 0; ray < RAYS; ray += 1) {
    let x = source(GUIDED.spread);
    let y = height - 0.01;
    const angle = GUIDED.tilt * normal();
    let dx = (next() < 0.5 ? -1 : 1) * Math.cos(angle);
    let dy = -Math.abs(Math.sin(angle)) - 1e-4;
    let energy = 1;
    let travelled = 0;
    while (travelled < end && energy > 0.03) {
      const hit = hitWall(x, y, dx, dy, width, height, corners, round);
      if (!hit) break;
      const { distance, nx, ny } = hit;
      for (let at = step * next(); at < distance && travelled + at < end; at += step) {
        const tail = Math.min(1, (end - travelled - at) / (end - reach));
        const amount = energy * step * tail * Math.exp(-at / fade);
        spread(volume, x + dx * at, y + dy * at, amount, travelled + at);
      }
      x += dx * distance;
      y += dy * distance;
      travelled += distance;
      energy *= Math.exp(-distance / fade);
      if (travelled < reach) spread(rims, x + nx * 0.7, y + ny * 0.7, energy * RIM, travelled);
      const wall = nx === 0 ? WALL : END;
      energy *= wall.keep;
      const into = 2 * (dx * nx + dy * ny);
      dx += wall.scatter * normal() - into * nx;
      dy += wall.scatter * normal() - into * ny;
      const length = Math.hypot(dx, dy);
      dx /= length;
      dy /= length;
      // 散射到壁外的那份不再追
      if (dx * nx + dy * ny <= 0) break;
      x += nx * 0.01;
      y += ny * 0.01;
    }
  }

  // 柔化会把靠边的光匀到外框外，按外框自身柔化后的样子除回去，边缘才不会发暗
  const inside = new Float32Array(columns * rows).map((_, at) => {
    const x = ((at % columns) + 0.5) / scale;
    const y = (Math.floor(at / columns) + 0.5) / scale;
    const outside = round.some(
      ({ radius, cx, cy, sx, sy }) =>
        (x - cx) * sx > 0 && (y - cy) * sy > 0 && Math.hypot(x - cx, y - cy) > radius,
    );
    return outside ? 0 : 1;
  });
  const passes = Math.round(2 * (SOFT * scale) ** 2);
  const kept = Float32Array.from(inside);
  soften(kept, columns, rows, passes);
  const unit = (width * scale * scale) / RAYS / 2;
  const layers = volume.map((values, layer) => {
    const rim = rims[layer] ?? new Float32Array(values.length);
    soften(values, columns, rows, layer === 0 ? passes / 3 : passes);
    soften(rim, columns, rows, 2);
    return values.map((value, at) => {
      const body = layer === 0 ? value : value / Math.max(0.05, kept[at] ?? 1);
      return unit * (inside[at] ?? 0) * (body + (rim[at] ?? 0));
    });
  });
  return { width: columns, height: rows, layers };
}

export type LightScheme = 'light' | 'dark';

/** 各层的浓淡：`gain` 放大光量，`cap` 是最浓处的不透明度，`curve` 大于 1 时压暗弱处、突出边缘的亮弧 */
const TONES = [
  { gain: 1.6, curve: 1, cap: { dark: 1, light: 0.62 } },
  { gain: 0.2, curve: 1.2, cap: { dark: 0.46, light: 0.34 } },
  { gain: 0.34, curve: 1.5, cap: { dark: 0.36, light: 0.3 } },
  { gain: 0.42, curve: 1.6, cap: { dark: 0.7, light: 0.52 } },
  { gain: 0.5, curve: 1.6, cap: { dark: 0.56, light: 0.42 } },
] as const;
/** 光量换算到多少起，颜色从 `base` 转向 `hot` */
const HOT_FROM = 0.35;

export type Rgb = readonly [number, number, number];

/** 第 `layer` 层的像素（RGBA）：弱处是 `base` 色，强处转向 `hot` 色 */
export function paintLayer(
  { layers }: LightMaps,
  layer: number,
  { scheme, base, hot }: { scheme: LightScheme; base: Rgb; hot: Rgb },
): Uint8ClampedArray<ArrayBuffer> {
  const values = layers[layer] ?? new Float32Array();
  const { gain, curve, cap } = TONES[layer] ?? TONES[0];
  const pixels = new Uint8ClampedArray(values.length * 4);
  values.forEach((value, at) => {
    const level = 1 - Math.exp(-((value * gain) ** curve));
    const heat = Math.max(0, (level - HOT_FROM) / (1 - HOT_FROM));
    base.forEach((channel, index) => {
      pixels[at * 4 + index] = channel + ((hot[index] ?? channel) - channel) * heat;
    });
    pixels[at * 4 + 3] = 255 * cap[scheme] * level;
  });
  return pixels;
}
