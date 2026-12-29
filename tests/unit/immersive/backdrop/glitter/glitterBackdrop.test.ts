// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COVER_EDGE,
  type GlitterFrame,
  type GlitterRenderer,
} from '../../../../../src/immersive/backdrop/glitter/glitterRenderer.ts';
import { profileFromPixels, type CoverProfile } from '../../../../../src/theme/coverPalette.ts';
import { defer } from '../../../../fixtures/coverArt.ts';
import { fakeFrames, flush } from '../../../../fixtures/fakeFrames.ts';

// 沉浸视图的「流动亮片」：什么时候画、换封面与侧栏开合后画什么、静态时画几帧、显卡跟不上时降到多大。
// 渲染器、取色与帧时钟是替身，不看 GPU 画出来什么

let resizeBox: (width: number, height: number) => void = () => {};
class FakeResizeObserver implements ResizeObserver {
  constructor(callback: ResizeObserverCallback) {
    resizeBox = (width, height) => {
      const contentRect = new DOMRect(0, 0, width, height);
      const entry = { contentRect, target: document.body };
      callback(
        [{ ...entry, borderBoxSize: [], contentBoxSize: [], devicePixelContentBoxSize: [] }],
        this,
      );
    };
  }
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {
    resizeBox = () => {};
  }
}
class FakeRect {
  constructor(
    readonly x: number,
    readonly y: number,
    readonly width: number,
    readonly height: number,
  ) {}
}

const solid = (r: number, g: number, b: number): CoverProfile =>
  profileFromPixels(new Uint8ClampedArray(Array.from({ length: 64 }, () => [r, g, b, 255]).flat()));
const PROFILES: Readonly<Record<string, CoverProfile>> = {
  red: solid(200, 30, 30),
  blue: solid(30, 60, 200),
};

/** 降到的档位在模块里记着，每条用例各载入一份 */
async function start(
  options: {
    cost?: (width: number) => number;
    entryStart?: number;
    linked?: Promise<void>;
    read?: (url: string) => Promise<CoverProfile | null>;
    edge?: Uint8ClampedArray;
  } = {},
) {
  const { createGlitterBackdrop } =
    await import('../../../../../src/immersive/backdrop/glitter/glitterBackdrop.ts');
  const open = () => {
    const frames = fakeFrames();
    const drawn: GlitterFrame[] = [];
    const sizes: string[] = [];
    let wide = 0;
    let disposed = 0;
    const renderer: GlitterRenderer = {
      ready: options.linked ?? Promise.resolve(),
      resize: (width, height) => {
        wide = width;
        const size = `${width}×${height}`;
        if (sizes.at(-1) !== size) sizes.push(size);
      },
      draw: (frame) => void drawn.push(frame),
      takeCost: () => options.cost?.(wide) ?? null,
      dispose: () => void (disposed += 1),
    };
    const backdrop = createGlitterBackdrop({
      clock: frames.clock,
      entryStart: options.entryStart,
      createRenderer: () => renderer,
      readProfile: async (url) => {
        if (options.read) return options.read(url);
        const profile = PROFILES[url];
        if (!profile) throw new Error('读不到');
        return profile;
      },
      readEdge: async () => options.edge ?? null,
    });
    resizeBox(1000, 500);
    const step = async (count: number) => {
      for (let index = 0; index < count; index += 1) await frames.step();
    };
    return { backdrop, frames, step, drawn, sizes, disposed: () => disposed };
  };
  return { open };
}
/** 入场结束所需的拍数，留有余量 */
const SETTLED = 200;
/** 右侧一列文字的位置，与它此刻的让位程度 */
const LIST = [{ role: 'list' as const, x: 600, y: 50, width: 300, height: 400 }];
const quiet = (frame: GlitterFrame | undefined) => frame?.regions[0]?.quiet ?? 0;
/** 画面偏红还是偏蓝：四种颜料的红、蓝之差 */
const redness = (frame: GlitterFrame | undefined) =>
  (frame?.paints.pigments ?? []).reduce((sum, [r, , b]) => sum + r - b, 0);

// 首次加载模块耗时较长，不计入第一条用例的时限
beforeAll(async () => {
  await import('../../../../../src/immersive/backdrop/glitter/glitterBackdrop.ts');
}, 30_000);
beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.stubGlobal('DOMRect', FakeRect);
  vi.stubGlobal('devicePixelRatio', 1);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('封面缩略图取平均：黑白相间的噪点得到均匀的灰，不抽到其中某一种', async () => {
  const side = COVER_EDGE * 8;
  const edge = new Uint8ClampedArray(side * side * 4).fill(255);
  for (let index = 0; index < side * side; index += 1)
    if ((index + Math.floor(index / side)) % 2) edge.fill(0, index * 4, index * 4 + 3);
  const { backdrop, step, drawn } = (await start({ edge })).open();
  void backdrop.setAlbum('red');
  await step(SETTLED);
  const seen = drawn.at(-1)!.edge.filter((_, index) => index % 4 < 3);
  expect(seen).toHaveLength(COVER_EDGE ** 2 * 3);
  expect(Math.min(...seen)).toBeCloseTo(0.5, 2);
  expect(Math.max(...seen)).toBeCloseTo(0.5, 2);
});

describe('绘制的时机', () => {
  it('着色器就绪且封面读到后才画，画出第一帧画布才显出', async () => {
    const linked = defer<void>();
    const { backdrop, step, drawn } = (await start({ linked: linked.promise })).open();
    const canvas = backdrop.getElement();
    void backdrop.setAlbum('red');
    await step(3);
    expect(drawn).toHaveLength(0);
    expect(canvas.style.opacity).toBe('0');
    linked.resolve();
    await flush();
    await step(1);
    expect(drawn).toHaveLength(1);
    expect(canvas.style.opacity).toBe('1');
  });

  it('着色器编译失败时不画，画布保持透明', async () => {
    const { backdrop, step, drawn } = (
      await start({ linked: Promise.reject(new Error('链接')) })
    ).open();
    await backdrop.setAlbum('red');
    await step(3);
    expect(drawn).toHaveLength(0);
    expect(backdrop.getElement().style.opacity).toBe('0');
  });

  it('按帧率上限画：上限 30 时，60 拍里画约一半', async () => {
    const { backdrop, step, drawn } = (await start()).open();
    backdrop.setFPS(30);
    await backdrop.setAlbum('red');
    await step(60);
    expect(drawn.length).toBeGreaterThanOrEqual(28);
    expect(drawn.length).toBeLessThanOrEqual(32);
  });

  it('刷新间隔不是上限帧距的整数倍时，平均仍达到上限：90 Hz 上限 60，一秒画约 60 帧', async () => {
    const { backdrop, frames, drawn } = (await start()).open();
    await backdrop.setAlbum('red');
    for (let index = 0; index < 90; index += 1) await frames.step(1000 / 90);
    expect(drawn.length).toBeGreaterThanOrEqual(57);
    expect(drawn.length).toBeLessThanOrEqual(62);
  });

  it('静态时只画一帧，文字出现、换封面后各补一帧，直接是最终的样子', async () => {
    const { backdrop, step, drawn } = (await start()).open();
    backdrop.setStaticMode(true);
    await backdrop.setAlbum('red');
    await step(5);
    expect(drawn).toHaveLength(1);
    backdrop.setRegions?.(LIST);
    await step(5);
    expect(drawn).toHaveLength(2);
    expect(quiet(drawn[1])).toBe(1);
    await backdrop.setAlbum('blue');
    await step(5);
    expect(drawn).toHaveLength(3);
    expect(redness(drawn[2])).toBeLessThan(0);
    expect(drawn[2]?.flow).toBe(drawn[0]?.flow);
  });

  it('释放后不再画，渲染器只释放一次', async () => {
    const { backdrop, frames, step, drawn, disposed } = (await start()).open();
    await backdrop.setAlbum('red');
    await step(3);
    const count = drawn.length;
    backdrop.dispose();
    backdrop.dispose();
    await step(3);
    expect(drawn).toHaveLength(count);
    expect(frames.pending()).toBe(0);
    expect(disposed()).toBe(1);
  });
});

describe('封面与侧栏', () => {
  it('读取失败时保留上一首的颜色；第一张就读不到、或没有封面时用无彩色', async () => {
    const { open } = await start();
    const { backdrop, step, drawn } = open();
    await backdrop.setAlbum('missing');
    await step(2);
    expect(Math.abs(redness(drawn.at(-1)))).toBeLessThan(0.05);
    await backdrop.setAlbum('red');
    await step(240);
    const red = redness(drawn.at(-1));
    await backdrop.setAlbum('missing');
    await step(240);
    expect(redness(drawn.at(-1))).toBeCloseTo(red, 2);
    await backdrop.setAlbum('');
    await step(400);
    expect(Math.abs(redness(drawn.at(-1)))).toBeLessThan(0.05);
  });

  it('封面读取失败后会重试，读到后换上它的颜色', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let broken = true;
    const read = async (url: string) => {
      if (url === 'blue' && broken) throw new Error('读不到');
      return PROFILES[url] ?? null;
    };
    const { backdrop, step, drawn } = (await start({ read })).open();
    await vi.advanceTimersByTimeAsync(1000);
    await backdrop.setAlbum('red');
    await step(2);
    await backdrop.setAlbum('blue');
    await step(240);
    expect(redness(drawn.at(-1))).toBeGreaterThan(0);
    broken = false;
    await vi.advanceTimersByTimeAsync(2000);
    await step(240);
    expect(redness(drawn.at(-1))).toBeLessThan(0);
  });

  it('等待重试时换了封面，旧封面不再出现', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let broken = true;
    const read = async (url: string) => {
      if (url === 'blue' && broken) throw new Error('读不到');
      return PROFILES[url] ?? null;
    };
    const { backdrop, step, drawn } = (await start({ read })).open();
    await vi.advanceTimersByTimeAsync(1000);
    await backdrop.setAlbum('blue');
    await backdrop.setAlbum('red');
    broken = false;
    await vi.advanceTimersByTimeAsync(60_000);
    await step(240);
    expect(redness(drawn.at(-1))).toBeGreaterThan(0);
  });

  it('文字出现时逐渐让位，消失时逐渐恢复', async () => {
    const { backdrop, step, drawn } = (await start()).open();
    await backdrop.setAlbum('red');
    await step(2);
    backdrop.setRegions?.(LIST);
    await step(6);
    const half = quiet(drawn.at(-1));
    expect(half).toBeGreaterThan(0);
    expect(half).toBeLessThan(0.6);
    await step(120);
    expect(quiet(drawn.at(-1))).toBeGreaterThan(0.99);
    backdrop.setRegions?.([]);
    await step(120);
    expect(quiet(drawn.at(-1))).toBeLessThan(0.01);
  });
});

describe('入场', () => {
  const brightness = (frame: GlitterFrame | undefined) =>
    (frame?.paints.pigments ?? []).flat().reduce((sum, one) => sum + one, 0);

  it('首帧接续整窗入场时的翻亮进度，之后换曲仍从头翻转', async () => {
    const linked = defer<void>();
    const { backdrop, frames, drawn, step } = (
      await start({ entryStart: 0, linked: linked.promise })
    ).open();
    const album = backdrop.setAlbum('red');
    await frames.step(600);
    linked.resolve();
    await album;
    await frames.step(0);
    // 入场翻转速度为换曲的 1.5 倍，600 毫秒对应 0.9 秒的翻转进度
    expect(drawn[0]?.flip?.age).toBeCloseTo(0.9);
    await step(SETTLED);
    backdrop.setSwap?.('next');
    await backdrop.setAlbum('blue');
    await step(1);
    expect(drawn.at(-1)?.flip?.way).toBe(1);
    expect(drawn.at(-1)?.flip?.age).toBeLessThan(0.1);
    backdrop.dispose();
  });

  it('首帧晚于整段入场动画时仍保留翻转，最后呈现封面色', async () => {
    const { backdrop, frames, drawn, step } = (await start({ entryStart: 0 })).open();
    await backdrop.setAlbum('red');
    await frames.step(10_000);
    expect(drawn[0]?.flip?.age).toBeGreaterThan(0);
    await step(30);
    expect(drawn.at(-1)?.flip?.way).toBe(0);
    await step(SETTLED);
    expect(drawn.at(-1)?.flip).toBeNull();
    expect(redness(drawn.at(-1))).toBeGreaterThan(0);
    backdrop.dispose();
  });

  it('首张封面由暗调翻到它的颜色，水流先快后慢', async () => {
    const { backdrop, step, drawn } = (await start()).open();
    await backdrop.setAlbum('red');
    await step(30);
    const early = drawn.at(-1);
    expect(early?.flip?.way).toBe(0);
    expect(brightness(early)).toBeLessThan(0.5 * brightness(early && { ...early, ...early.flip }));
    const pace = () => (drawn.at(-1)?.stream ?? 0) - (drawn.at(-2)?.stream ?? 0);
    const fast = pace();
    await step(900);
    expect(drawn.at(-1)?.flip).toBeNull();
    expect(redness(drawn.at(-1))).toBeGreaterThan(0);
    expect(fast).toBeGreaterThan(2 * pace());
  });

  it('静态时没有入场，直接是封面的颜色', async () => {
    const { backdrop, step, drawn } = (await start()).open();
    backdrop.setStaticMode(true);
    await backdrop.setAlbum('red');
    await step(5);
    expect(drawn).toHaveLength(1);
    expect(drawn[0]?.flip).toBeNull();
    expect(redness(drawn[0])).toBeGreaterThan(0);
  });
});

describe('换曲', () => {
  it('连续换曲期间切到静态显示最后一张封面，恢复后只翻到下一张', async () => {
    const { backdrop, step, drawn } = (await start()).open();
    await backdrop.setAlbum('red');
    await step(SETTLED);
    await backdrop.setAlbum('blue');
    await step(120);
    await backdrop.setAlbum('red');
    backdrop.setStaticMode(true);
    await step(2);
    expect(drawn.at(-1)?.flip).toBeNull();
    expect(redness(drawn.at(-1))).toBeGreaterThan(0);
    backdrop.setStaticMode(false);
    await step(8);
    expect(drawn.at(-1)?.flip).toBeNull();
    backdrop.setSwap?.('previous');
    await backdrop.setAlbum('blue');
    await step(5);
    expect(drawn.at(-1)?.flip?.way).toBe(-1);
    await step(SETTLED);
    expect(drawn.at(-1)?.flip).toBeNull();
    expect(redness(drawn.at(-1))).toBeLessThan(0);
    backdrop.dispose();
  });

  it.each([
    ['next', 1],
    ['previous', -1],
    ['none', 0],
  ] as const)('%s：正面是旧色、背面是新色，按方向翻完后只剩新色', async (direction, way) => {
    const { backdrop, step, drawn } = (await start()).open();
    await backdrop.setAlbum('red');
    await step(SETTLED);
    backdrop.setSwap?.(direction);
    await backdrop.setAlbum('blue');
    await step(5);
    const frame = drawn.at(-1);
    expect(frame?.flip?.way).toBe(way);
    expect(redness(frame)).toBeGreaterThan(0);
    expect(redness(frame && { ...frame, paints: frame.flip!.paints })).toBeLessThan(0);
    await step(240);
    expect(drawn.at(-1)?.flip).toBeNull();
    expect(redness(drawn.at(-1))).toBeLessThan(0);
  });

  it('封面颜色相同时不翻', async () => {
    const { backdrop, step, drawn } = (await start()).open();
    await backdrop.setAlbum('red');
    await step(SETTLED);
    const entered = drawn.length;
    backdrop.setSwap?.('next');
    await backdrop.setAlbum('red');
    await step(60);
    expect(drawn.slice(entered).every((frame) => frame.flip === null)).toBe(true);
  });

  it('封面晚于换曲一秒以上才到，照样翻到新色，但不带方向', async () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    const { backdrop, step, drawn } = (await start()).open();
    await backdrop.setAlbum('red');
    await step(SETTLED);
    backdrop.setSwap?.('next');
    vi.advanceTimersByTime(1500);
    await backdrop.setAlbum('blue');
    await step(5);
    expect(drawn.at(-1)?.flip?.way).toBe(0);
  });

  /** 每次翻转的起点：时间从头计起的帧 */
  const starts = (drawn: readonly GlitterFrame[]) =>
    drawn.filter(({ flip }, index) => flip && flip.age < (drawn[index - 1]?.flip?.age ?? Infinity))
      .length;

  it('翻转未过半又换曲时，只翻一次，停在最后一首的颜色', async () => {
    const { backdrop, step, drawn } = (await start()).open();
    await backdrop.setAlbum('blue');
    await step(SETTLED);
    const entered = drawn.length;
    await backdrop.setAlbum('red');
    await step(20);
    await backdrop.setAlbum('blue');
    await step(10);
    await backdrop.setAlbum('red');
    await step(400);
    expect(starts(drawn.slice(entered))).toBe(1);
    expect(redness(drawn.at(-1))).toBeGreaterThan(0);
  });

  it('翻转过半后又换曲时，翻完再翻一次', async () => {
    const { backdrop, step, drawn } = (await start()).open();
    await backdrop.setAlbum('red');
    await step(SETTLED);
    const entered = drawn.length;
    await backdrop.setAlbum('blue');
    await step(120);
    await backdrop.setAlbum('red');
    await step(400);
    expect(starts(drawn.slice(entered))).toBe(2);
    expect(redness(drawn.at(-1))).toBeGreaterThan(0);
  });

  it('换曲使水流加快，换颜色不改变流速', async () => {
    const { backdrop, step, drawn } = (await start()).open();
    await backdrop.setAlbum('red');
    await step(900);
    const pace = () => (drawn.at(-1)?.stream ?? 0) - (drawn.at(-2)?.stream ?? 0);
    const calm = pace();
    await backdrop.setAlbum('blue');
    await step(24);
    expect(pace()).toBeCloseTo(calm, 5);
    backdrop.setSwap?.('next');
    await step(24);
    expect(pace()).toBeGreaterThan(3 * calm);
  });
});

describe('随音乐供能', () => {
  it('低频持续时液体里的能量攒高，停了慢慢散；不接音频时低频为 0', async () => {
    const { backdrop, step, drawn } = (await start()).open();
    expect(backdrop.restVolume).toBe(0);
    await backdrop.setAlbum('red');
    await step(10);
    const rest = drawn.at(-1)?.small ?? 0;
    backdrop.setLowFreqVolume(1);
    await step(240);
    const full = drawn.at(-1)?.small ?? 0;
    expect(full).toBeGreaterThan(rest + 0.2);
    backdrop.setLowFreqVolume(0);
    await step(30);
    expect(drawn.at(-1)?.small).toBeGreaterThan(rest + 0.5 * (full - rest));
    await step(1200);
    expect(drawn.at(-1)?.small).toBeCloseTo(rest, 2);
  });
});

describe('渲染分辨率', () => {
  it('由最低档起步，显卡跟得上时一秒内到物理像素；与分辨率无关的开销不使它停在低档', async () => {
    vi.stubGlobal('devicePixelRatio', 1.5);
    // 满分辨率时 7 ms，其中 5 ms 与分辨率无关；只按像素数折算时，0.55 倍以上都会被判为跟不上
    const cost = (width: number) => 5 + 2 * (width / 1500) ** 2;
    const { backdrop, step, sizes } = (await start({ cost })).open();
    await backdrop.setAlbum('red');
    await step(1);
    expect(sizes).toEqual(['600×300']);
    await step(59);
    expect(sizes.at(-1)).toBe('1500×750');
    await step(600);
    expect(sizes).toHaveLength(3);
  });

  it('测不到显卡耗时的环境，稍后改用满分辨率', async () => {
    const { backdrop, step, sizes } = (await start()).open();
    await backdrop.setAlbum('red');
    await step(60);
    expect(sizes).toEqual(['400×200', '1000×500']);
  });

  it('静态时只画一帧，花纹一次铺完，直接用满分辨率', async () => {
    const { backdrop, step, sizes, drawn } = (await start()).open();
    backdrop.setStaticMode(true);
    await backdrop.setAlbum('red');
    await step(5);
    expect(sizes).toEqual(['1000×500']);
    expect(drawn.map(({ whole }) => whole)).toEqual([true]);
  });

  /** 满分辨率时每帧 `full` 毫秒的显卡：耗时与像素数成正比 */
  const gpu = (full: () => number) => (width: number) => full() * (width / 1000) ** 2;

  it('跟不上满分辨率时停在够用的一档，重建后从这一档开始', async () => {
    const { open } = await start({ cost: gpu(() => 15) });
    const first = open();
    await first.backdrop.setAlbum('red');
    await first.step(240);
    // 15 ms 按像素数折算，0.75 倍约 8.4 ms，在 60 帧/秒的预算之内
    expect(first.sizes).toEqual(['400×200', '750×375']);
    first.backdrop.dispose();
    const second = open();
    await second.backdrop.setAlbum('red');
    await second.step(1);
    expect(second.sizes).toEqual(['750×375']);
  });

  it('远远跟不上时停在最低一档', async () => {
    const { backdrop, step, sizes } = (await start({ cost: () => 200 })).open();
    await backdrop.setAlbum('red');
    await step(1500);
    expect(sizes).toEqual(['400×200']);
  });

  it.each([
    [35, 15],
    [50, 12],
  ] as const)(
    '最低画幅每帧耗时 %i 毫秒，入场和重建后都能按每秒 %i 帧持续流动',
    async (cost, fps) => {
      const { open } = await start({ cost: () => cost });
      for (let index = 0; index < 2; index += 1) {
        const { backdrop, step, drawn, sizes } = open();
        await backdrop.setAlbum('red');
        await step(30);
        const before = drawn.length;
        const orbit = drawn.at(-1)?.orbit ?? Infinity;
        await step(60);
        expect(drawn.length - before).toBe(fps);
        expect(drawn.at(-1)?.orbit).toBeGreaterThan(orbit);
        expect(sizes.at(-1)).toBe('400×200');
        backdrop.dispose();
      }
    },
  );

  it('负载回落后先恢复帧率，临界值附近不来回跳，用户上限仍然有效', async () => {
    let cost = 42;
    const { backdrop, step, drawn, sizes } = (await start({ cost: () => cost })).open();
    await backdrop.setAlbum('red');
    await step(SETTLED);
    const cadence = async (ms: number) => {
      cost = ms;
      await step(180);
      const before = drawn.length;
      await step(60);
      return drawn.length - before;
    };
    expect(await cadence(36)).toBe(12);
    expect(await cadence(30)).toBe(15);
    expect(await cadence(18)).toBe(15);
    expect(await cadence(14)).toBe(30);
    expect(await cadence(9)).toBe(30);
    expect(await cadence(7)).toBe(60);
    expect(sizes.at(-1)).toBe('400×200');
    backdrop.setFPS(30);
    expect(await cadence(4)).toBe(30);
    backdrop.dispose();
  });

  it('长时间重载后突然变轻，先按原画幅连续出帧再提高分辨率', async () => {
    let cost = 50;
    const { backdrop, step, drawn, sizes } = (await start({ cost: () => cost })).open();
    await backdrop.setAlbum('red');
    await step(18 * 60);
    cost = 4;
    let consecutive = 0;
    for (let frame = 0; frame < 5 * 60 && consecutive < 30; frame++) {
      const before = drawn.length;
      await step(1);
      consecutive = drawn.length === before ? 0 : consecutive + 1;
    }
    expect(consecutive).toBe(30);
    expect(sizes).toEqual(['400×200']);
    await step(120);
    expect(sizes.at(-1)).toBe('550×275');
    backdrop.dispose();
  });

  it('不到一秒的占用不降档', async () => {
    let busy = false;
    const { backdrop, step, sizes } = (await start({ cost: gpu(() => (busy ? 60 : 4)) })).open();
    await backdrop.setAlbum('red');
    for (let index = 0; index < 5; index += 1) {
      await step(90);
      busy = true;
      await step(20);
      busy = false;
    }
    expect(sizes).toEqual(['400×200', '1000×500']);
  });

  it('占用过去后逐档升回满分辨率', async () => {
    let busy = true;
    const { backdrop, step, sizes } = (await start({ cost: gpu(() => (busy ? 60 : 4)) })).open();
    await backdrop.setAlbum('red');
    await step(120);
    expect(sizes.at(-1)).toBe('400×200');
    busy = false;
    await step(600);
    expect(sizes.at(-1)).toBe('400×200');
    await step(3600);
    expect(sizes.slice(-4)).toEqual(['400×200', '550×275', '750×375', '1000×500']);
  });

  it('升上去又撑不住时，下一次隔得更久再试', async () => {
    // 高分辨率的实际耗时比折算的多，每次升档都会退回来
    const cost = (width: number) => (width >= 1000 ? 15 : 5);
    const { backdrop, step, sizes } = (await start({ cost })).open();
    await backdrop.setAlbum('red');
    const tries = async (seconds: number) => {
      const before = sizes.filter((size) => size === '1000×500').length;
      await step(seconds * 60);
      return sizes.filter((size) => size === '1000×500').length - before;
    };
    expect(await tries(60)).toBe(3);
    expect(await tries(60)).toBeLessThanOrEqual(1);
  });

  it('连续改变窗口大小时不重建，停下后按最后的大小重建一次', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { backdrop, step, sizes } = (await start()).open();
    await backdrop.setAlbum('red');
    await step(60);
    const before = sizes.length;
    for (const width of [1010, 1050, 1100]) {
      resizeBox(width, 500);
      vi.advanceTimersByTime(50);
      await step(1);
    }
    expect(sizes).toHaveLength(before);
    vi.advanceTimersByTime(200);
    await step(1);
    expect(sizes.slice(before)).toEqual(['1100×500']);
  });
});
