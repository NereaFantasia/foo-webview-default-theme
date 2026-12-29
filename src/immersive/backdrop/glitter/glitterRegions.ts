import type { BackdropBox, BackdropRegion, BackdropRole } from '../../scene/backdropRegion.ts';

/** 交给着色器的一块区域。长度以画面高度为 1，原点在左下角 */
export interface GlitterRegion {
  readonly role: BackdropRole;
  /** 中心的横、纵坐标，半宽与半高 */
  readonly box: readonly [number, number, number, number];
  /** 让位程度：压暗、收住高光、不绘制清晰的亮片，也不随拍翻转 */
  readonly quiet: number;
  /** 投影的浓度 */
  readonly shadow: number;
  /** 边缘羽化的宽度 */
  readonly feather: number;
  /** 亮片改取封面颜色的程度，只有满幅封面不为 0 */
  readonly melt: number;
  /** 封面颜色的亮度倍率，封面因暂停压暗时小于 1 */
  readonly light: number;
  /** 封面左右两缘都羽化的程度，0 为只有右缘 */
  readonly both: number;
  /** 整张封面图的中心与半宽、半高；没有时与 `box` 相同 */
  readonly image: readonly [number, number, number, number];
}

/** 暂停时封面的亮度倍率：`BleedCover` 的暂停滤镜压到 0.8，换算为线性颜色 */
const VEILED = 0.8 ** 2.2;

/** 区域出现与消失的时间常数，秒 */
const SHOW_EASE = 0.3;

const LOOKS: Readonly<
  Record<
    BackdropRole,
    {
      readonly quiet: number;
      readonly shadow: number;
      readonly feather: number;
      readonly melt?: number;
    }
  >
> = {
  cover: { quiet: 0, shadow: 0.8, feather: 0.11 },
  bleed: { quiet: 0, shadow: 0, feather: 0.1, melt: 1 },
  keys: { quiet: 0.85, shadow: 0, feather: 0.09 },
  list: { quiet: 1, shadow: 0, feather: 0.12 },
  lyrics: { quiet: 0.7, shadow: 0, feather: 0.2 },
  line: { quiet: 1, shadow: 0, feather: 0.16 },
};

/**
 * 内容滚动对液体的带动，时间单位为秒。`share` 是液体移动的距离相对内容的比例；
 * 液体以时间常数 `attack` 起步，停止滚动后以时间常数 `glide` 滑行至停止，不弹回。
 * `step` 是单帧计入的滚动上限，`speed` 是液体的最高速度，均以画面高度为 1；跳转或快速滑动时据此限幅。
 * 速度达到 `hold` 时，被带动的亮片完全停止逐拍翻转
 */
const PULL = { share: 0.4, glide: 0.7, attack: 0.14, step: 0.12, speed: 0.4, hold: 0.04 };

/** 换曲后列表自行移到新的位置，这段时间内的滚动不带动液体，秒 */
const REST = 1;

/** 带动液体的一栏：中心横坐标、宽度，与这一帧液体上移的距离，以画面高度为 1 */
export interface GlitterPull {
  readonly center: number;
  readonly width: number;
  readonly distance: number;
  /** 暂停逐拍翻转的程度，0 到 1。翻转使光斑很快熄灭，会盖住移动 */
  readonly hold: number;
}

/**
 * 拖动的行对附近液体的带动。行每移动一段距离，所在处的液体随之移动这段距离的 `share` 倍，以时间常数 `glide`（秒）滑行到位。
 * `wide`、`tall` 是影响范围的半径，分别相对行的半宽与行高。`step` 与 `hold` 同 `PULL`；滑行 `rest` 个时间常数后视为停止
 */
const WAKE = { share: 0.4, glide: 0.7, wide: 0.55, tall: 1.6, step: 0.12, hold: 0.04, rest: 7 };

/** 拖动的行推动液体，行离开后液体继续滑行，形成尾流 */
export interface GlitterWake {
  /** 影响范围的中心与半径，长度以画面高度为 1，原点在左下角 */
  readonly row: readonly [number, number, number, number];
  /** 这一帧传给液体的速度，向右、向上为正，每秒；第三项是暂停逐拍翻转的程度 */
  readonly shove: readonly [number, number, number];
  /** 先前的速度保留的比例，为 0 时清除 */
  readonly keep: number;
  /** 这一帧的位移相当于速度持续的时长，秒 */
  readonly span: number;
}

type Rect = readonly [x: number, y: number, width: number, height: number];
interface Slot {
  readonly rect: Rect;
  readonly image?: BackdropBox;
  readonly light: number;
  readonly both: number;
  amount: number;
}

export interface GlitterRegions {
  set(regions: readonly BackdropRegion[]): void;
  /** 推进 `dt` 秒，为 `null` 时直接到位。`height` 为画面高度，CSS 像素 */
  step(dt: number | null, height: number): void;
  /** 换曲时调用，随后 `REST` 秒内的滚动不带动液体 */
  rest(): void;
  /** 这一帧的带动，没有时为 `null` */
  readonly pull: GlitterPull | null;
  /** 这一帧的尾流，没有时为 `null` */
  readonly wake: GlitterWake | null;
  /** 换算到宽 `width`、高 `height`（CSS 像素）的画面 */
  read(width: number, height: number): readonly GlitterRegion[];
}

/** 记录各区域的当前位置与浓度：位置逐帧跟随界面，浓度在出现与消失时逐渐变化 */
export function createGlitterRegions(): GlitterRegions {
  const slots = new Map<BackdropRole, Slot>();
  let goals: readonly BackdropRegion[] = [];
  let scrolling: BackdropRegion | null = null;
  /** 尚未传给液体的距离、液体的速度与这一帧的位移，以画面高度为 1 */
  let owed = 0;
  let speed = 0;
  let resting = 0;
  let pull: GlitterPull | null = null;
  let sorting: BackdropRegion | null = null;
  /** 上一帧拖动的行，与最近一次推动至今的秒数 */
  let held: BackdropBox | null = null;
  let since = Infinity;
  let kept = 0;
  let wake: GlitterWake | null = null;

  function drag(dt: number | null, height: number): void {
    const moved = (scrolling?.moved?.() ?? 0) / height;
    if (dt === null) {
      owed = 0;
      speed = 0;
      pull = null;
      return;
    }
    const { glide } = PULL;
    resting = Math.max(0, resting - dt);
    if (resting === 0) owed += Math.max(-PULL.step, Math.min(PULL.step, moved)) * PULL.share;
    const given = owed * (1 - Math.exp(-dt / PULL.attack));
    owed -= given;
    // 速度按 `glide` 衰减，因此总位移等于滚动距离乘 `PULL.share`，不受帧率与滑行时长影响
    speed = Math.max(-PULL.speed, Math.min(PULL.speed, speed + given / glide));
    const distance = speed * glide * (1 - Math.exp(-dt / glide));
    speed *= Math.exp(-dt / glide);
    const rect = (slots.get('lyrics') ?? slots.get('list'))?.rect;
    pull =
      rect && Math.abs(distance) > 1e-6
        ? {
            center: (rect[0] + rect[2] / 2) / height,
            width: rect[2] / height,
            distance,
            hold: Math.min(1, Math.abs(speed) / PULL.hold),
          }
        : null;
  }
  function trail(dt: number | null, height: number): void {
    const { share, glide, wide, tall } = WAKE;
    const from = held;
    held = sorting?.dragged?.() ?? null;
    if (dt === null) {
      since = Infinity;
      kept = 0;
      wake = null;
      return;
    }
    const cap = (distance: number): number =>
      Math.max(-WAKE.step, Math.min(WAKE.step, distance / height));
    const x = held && from ? cap(held.x - from.x) : 0;
    const y = held && from ? cap(from.y - held.y) : 0;
    since = x === 0 && y === 0 ? since + dt : 0;
    if (since > WAKE.rest * glide) {
      kept = 0;
      wake = null;
      return;
    }
    // 速度按 `glide` 衰减，一处液体的总位移因此只取决于 `share` 与影响范围，与拖动快慢和帧率无关
    const push = share / glide;
    wake = {
      row: held
        ? [
            (held.x + held.width / 2) / height,
            1 - (held.y + held.height / 2) / height,
            (wide * held.width) / 2 / height,
            (tall * held.height) / height,
          ]
        : [0, 0, 1, 1],
      shove: [x * push, y * push, (Math.hypot(x, y) * push) / WAKE.hold],
      keep: kept,
      span: glide * (1 - Math.exp(-dt / glide)),
    };
    kept = Math.exp(-dt / glide);
  }
  return {
    get wake() {
      return wake;
    },
    rest() {
      resting = REST;
    },
    get pull() {
      return pull;
    },
    set(regions) {
      goals = regions;
      scrolling = regions.find((one) => one.moved) ?? null;
      sorting = regions.find((one) => one.dragged) ?? null;
    },
    step(dt, height) {
      const show = dt === null ? 1 : 1 - Math.exp(-dt / SHOW_EASE);
      for (const goal of goals) {
        const { x, y, width, height: tall } = goal.live?.() ?? goal;
        const lit = goal.veiled ? VEILED : 1;
        const sides = goal.both ? 1 : 0;
        const { amount, light, both } = slots.get(goal.role) ?? {
          amount: 0,
          light: lit,
          both: sides,
        };
        slots.set(goal.role, {
          rect: [x, y, width, tall],
          image: goal.image,
          light: light + (lit - light) * show,
          both: both + (sides - both) * show,
          amount: amount + (1 - amount) * show,
        });
      }
      for (const [role, slot] of slots) {
        if (goals.some((goal) => goal.role === role)) continue;
        slot.amount *= 1 - show;
        if (slot.amount < 0.004) slots.delete(role);
      }
      drag(dt, height);
      trail(dt, height);
    },
    read(width, height) {
      if (width <= 0 || height <= 0) return [];
      const centered = ([x, y, w, h]: Rect): Rect => [
        (x + w / 2) / height,
        1 - (y + h / 2) / height,
        w / 2 / height,
        h / 2 / height,
      ];
      return [...slots].map(([role, { rect, image, light, both, amount }]) => {
        const { quiet, shadow, feather, melt = 0 } = LOOKS[role];
        const [x, y, w, h] = rect;
        const whole: Rect = image
          ? [x + image.x * w, y + image.y * h, image.width * w, image.height * h]
          : rect;
        return {
          role,
          box: centered(rect),
          image: centered(whole),
          melt: melt * amount,
          light,
          both,
          quiet: quiet * amount,
          shadow: shadow * amount,
          feather,
        };
      });
    },
  };
}
