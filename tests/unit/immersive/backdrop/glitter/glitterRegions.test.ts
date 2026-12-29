import { describe, expect, it } from 'vitest';
import { createGlitterRegions } from '../../../../../src/immersive/backdrop/glitter/glitterRegions.ts';
import type { BackdropRegion } from '../../../../../src/immersive/scene/backdropRegion.ts';

// 流动亮片的区域：出现、移动与消失的缓动，以及内容滚动与拖动排序对液体的带动

const HEIGHT = 1000;
const lyrics = (moved?: () => number, x = 600): BackdropRegion => ({
  role: 'lyrics',
  x,
  y: 100,
  width: 400,
  height: 800,
  moved,
});

/** 第一帧滚动 `scrolled` 像素，之后静止；返回 10 秒内液体的总位移，以画面高度为 1 */
function dragged(scrolled: number, fps: number): number {
  let left = scrolled;
  const regions = createGlitterRegions();
  regions.set([
    lyrics(() => {
      const step = left;
      left = 0;
      return step;
    }),
  ]);
  let total = 0;
  for (let frame = 0; frame < fps * 10; frame += 1) {
    regions.step(1 / fps, HEIGHT);
    total += regions.pull?.distance ?? 0;
  }
  return total;
}

describe('滚动带动', () => {
  it('总位移与滚动距离成比例，不受帧率影响', () => {
    const base = dragged(50, 60);
    expect(base).toBeGreaterThan(0);
    expect(dragged(100, 60)).toBeCloseTo(base * 2, 4);
    // 位移极小时不再交出，截去的尾段随帧率略有不同，不到画面高度的千分之一
    expect(dragged(50, 144)).toBeCloseTo(base, 3);
    expect(dragged(-50, 60)).toBeCloseTo(-base, 4);
  });

  it('跳转到远处时限幅，不按整段距离带动', () => {
    expect(dragged(50_000, 60)).toBeCloseTo(dragged(5_000, 60), 6);
    expect(dragged(50_000, 60)).toBeLessThan(0.1);
  });

  it('滚动停止后继续滑行，速度逐渐减小，方向不变', () => {
    let left = 80;
    const regions = createGlitterRegions();
    regions.set([
      lyrics(() => {
        const step = left;
        left = 0;
        return step;
      }),
    ]);
    const distances: number[] = [];
    for (let frame = 0; frame < 180; frame += 1) {
      regions.step(1 / 60, HEIGHT);
      distances.push(regions.pull?.distance ?? 0);
    }
    const late = distances.slice(60);
    expect(late.every((one, index) => one > 0 && one < (late[index - 1] ?? 1))).toBe(true);
  });

  it('换曲后的一秒内，列表自行移动不带动液体，之后照常', () => {
    const regions = createGlitterRegions();
    regions.set([lyrics(() => 5)]);
    regions.rest();
    for (let frame = 0; frame < 50; frame += 1) {
      regions.step(1 / 60, HEIGHT);
      expect(regions.pull).toBeNull();
    }
    for (let frame = 0; frame < 30; frame += 1) regions.step(1 / 60, HEIGHT);
    expect(regions.pull?.distance).toBeGreaterThan(0);
  });

  it('直接到位时丢弃尚未完成的带动', () => {
    let left = 80;
    const regions = createGlitterRegions();
    regions.set([
      lyrics(() => {
        const step = left;
        left = 0;
        return step;
      }),
    ]);
    regions.step(1 / 60, HEIGHT);
    expect(regions.pull).not.toBeNull();
    regions.step(null, HEIGHT);
    expect(regions.pull).toBeNull();
    regions.step(1 / 60, HEIGHT);
    expect(regions.pull).toBeNull();
  });
});

/** 一行在 `seconds` 秒内由 300 像素处拖到 700 像素处后松手；返回途经的 500 像素处液体的总位移，像素，向下为正 */
function trailed(seconds: number, fps: number): number {
  const regions = createGlitterRegions();
  let y: number | null = 300;
  const dragged = () => (y === null ? null : { x: 600, y, width: 400, height: 50 });
  regions.set([{ role: 'list', x: 600, y: 0, width: 400, height: 1000, dragged }]);
  let speed = 0;
  let total = 0;
  const frames = Math.round(seconds * fps);
  for (let frame = 0; frame < fps * 10; frame += 1) {
    y = frame > frames ? null : 300 + (400 * frame) / frames;
    regions.step(1 / fps, HEIGHT);
    const { wake } = regions;
    if (!wake) continue;
    const [, center, , tall] = wake.row;
    const away = (1 - 525 / HEIGHT - center) / tall;
    speed = speed * wake.keep + wake.shove[1] * Math.exp(-0.5 * away * away);
    total -= speed * wake.span * HEIGHT;
  }
  expect(regions.wake).toBeNull();
  return total;
}

describe('拖动排序的尾流', () => {
  it('液体随行移动，总位移不受拖动快慢与帧率影响，松手后停下', () => {
    const slow = trailed(2, 60);
    expect(slow).toBeGreaterThan(20);
    expect(trailed(0.5, 60) / slow).toBeCloseTo(1, 1);
    expect(trailed(2, 144) / slow).toBeCloseTo(1, 1);
  });

  it('松手后继续滑行，不再推动；直接到位时立即结束', () => {
    const regions = createGlitterRegions();
    let y: number | null = 300;
    const dragged = () => (y === null ? null : { x: 600, y, width: 400, height: 50 });
    regions.set([{ role: 'list', x: 600, y: 0, width: 400, height: 1000, dragged }]);
    regions.step(1 / 60, HEIGHT);
    expect(regions.wake).toBeNull();
    y = 320;
    regions.step(1 / 60, HEIGHT);
    expect(regions.wake?.shove[1]).toBeLessThan(0);
    y = null;
    regions.step(1 / 60, HEIGHT);
    expect(regions.wake?.shove.every((one) => one === 0)).toBe(true);
    expect(regions.wake?.keep).toBeGreaterThan(0.9);
    regions.step(null, HEIGHT);
    expect(regions.wake).toBeNull();
  });
});

describe('区域的位置与浓度', () => {
  it('新区域在原位逐渐显现，移动时逐帧跟随，消失后不再交出', () => {
    const regions = createGlitterRegions();
    const read = () => regions.read(1600, HEIGHT)[0];
    regions.set([lyrics()]);
    regions.step(1 / 60, HEIGHT);
    const first = read();
    expect(first?.box).toEqual([0.8, 0.5, 0.2, 0.4]);
    regions.step(null, HEIGHT);
    const full = read()?.quiet ?? 0;
    expect(first?.quiet).toBeLessThan(full);

    let x = 600;
    regions.set([{ ...lyrics(), live: () => ({ x, y: 100, width: 400, height: 800 }) }]);
    for (x of [500, 420, 200]) {
      regions.step(1 / 60, HEIGHT);
      expect(read()?.box[0]).toBeCloseTo((x + 200) / HEIGHT);
    }

    regions.set([]);
    regions.step(1 / 60, HEIGHT);
    expect(read()?.quiet).toBeLessThan(full);
    regions.step(null, HEIGHT);
    expect(regions.read(1600, HEIGHT)).toEqual([]);
  });

  it('只有满幅封面处的亮片取封面颜色，按整张图的位置取；暂停与居中时逐渐过渡', () => {
    const regions = createGlitterRegions();
    const read = () => regions.read(1600, HEIGHT)[0];
    const cover: BackdropRegion = {
      role: 'bleed',
      x: 0,
      y: 0,
      width: 800,
      height: 1000,
      image: { x: -0.25, y: 0, width: 1.5, height: 1 },
    };
    regions.set([cover]);
    regions.step(null, HEIGHT);
    expect(read()).toMatchObject({ melt: 1, light: 1, both: 0 });
    expect(read()?.box).toEqual([0.4, 0.5, 0.4, 0.5]);
    expect(read()?.image).toEqual([0.4, 0.5, 0.6, 0.5]);

    regions.set([{ ...cover, veiled: true, both: true }]);
    regions.step(1 / 60, HEIGHT);
    const { light = 0, both = 0 } = read() ?? {};
    regions.step(null, HEIGHT);
    expect(read()?.light).toBeLessThan(light);
    expect(light).toBeLessThan(1);
    expect(both).toBeGreaterThan(0);
    expect(both).toBeLessThan(1);
    expect(read()?.both).toBe(1);

    regions.set([lyrics()]);
    regions.step(null, HEIGHT);
    expect(read()?.melt).toBe(0);
  });
});
