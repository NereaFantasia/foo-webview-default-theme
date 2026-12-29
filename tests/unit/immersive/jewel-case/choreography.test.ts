import { Euler, Group, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  createChoreography,
  newBoxMotion,
  type BoxFrame,
  type BoxMotion,
  type Choreography,
} from '../../../../src/immersive/jewel-case/choreography.ts';
import {
  boxWindows,
  CASE_WIDTH,
  DISTANCE,
  MM,
  mirrorFormation,
  type Formation,
} from '../../../../src/immersive/jewel-case/formation.ts';
import { FLAT } from '../../../../src/immersive/jewel-case/flat.ts';
import { FLAT_MM } from '../../../../src/immersive/jewel-case/flatCard.ts';
import type { BeatFeed } from '../../../../src/immersive/scene/beatFeed.ts';
import { BOOKSHELF } from '../../../../src/immersive/jewel-case/shelf.ts';
import { STAIRCASE } from '../../../../src/immersive/jewel-case/stairs.ts';
import { coverflowLayout } from '../../../../src/immersive/scene/coverflowSlots.ts';

const STAGE = { width: 1600, height: 1000 };
const FRAME = 1 / 60;

/** 创建十只盒子，选中第 5 只，并等待入场完成。省略队形时为螺旋阶梯。`sway` 为 false 时处于未播放状态，盒子不摆动 */
function setup(formation?: Formation, sway = true) {
  const motion = createChoreography(formation);
  if (!sway) motion.setSway(false);
  const motions = new Map<number, BoxMotion>();
  const groups = new Map<number, { group: Group; hinge: Group }>();
  for (let index = 0; index < 10; index++) {
    motions.set(index, newBoxMotion());
    groups.set(index, { group: new Group(), hinge: new Group() });
  }
  motion.setCount(10);
  motion.goTo(5);
  motion.enter();
  run(motion, motions, groups, 3000);
  return { motion, motions, groups };
}

function run(
  motion: Choreography,
  motions: ReadonlyMap<number, BoxMotion>,
  groups: ReadonlyMap<number, { group: Group; hinge: Group }>,
  ms: number,
) {
  const shown = new Map<number, boolean>();
  for (let t = 0; t < ms; t += FRAME * 1000) {
    motion.begin(FRAME, motions);
    for (const [index, box] of motions) {
      const parts = groups.get(index);
      if (parts)
        shown.set(index, motion.place(index, box, parts.group, parts.hinge, STAGE, FRAME).shown);
    }
  }
  return shown;
}

describe('createChoreography：开合与换专辑', () => {
  it('打开后选中的那只上前并开盖', () => {
    const { motion, motions, groups } = setup();
    motion.setOpen(true);
    run(motion, motions, groups, 1500);
    expect(motions.get(5)?.pose.x).toBeCloseTo(1, 2);
    expect(motions.get(5)?.lid.x).toBeGreaterThan(0.95);
  });

  it('展开着换到下一只：落点那只展开，原来那只合上退回', () => {
    const { motion, motions, groups } = setup();
    motion.setOpen(true);
    run(motion, motions, groups, 1500);
    motion.goTo(6);
    run(motion, motions, groups, 1500);
    expect(motions.get(6)?.lid.x).toBeGreaterThan(0.95);
    expect(motions.get(5)?.lid.x).toBeLessThan(0.05);
    expect(motions.get(5)?.pose.x).toBeLessThan(0.05);
  });

  it('连着滚过去时途经的盒子不展开', () => {
    const { motion, motions, groups } = setup();
    motion.setOpen(true);
    run(motion, motions, groups, 1500);
    let peak = 0;
    for (const target of [6, 7, 8]) {
      motion.goTo(target);
      for (let t = 0; t < 60; t += FRAME * 1000) {
        run(motion, motions, groups, FRAME * 1000);
        peak = Math.max(peak, motions.get(6)?.lid.x ?? 0, motions.get(7)?.lid.x ?? 0);
      }
    }
    run(motion, motions, groups, 1500);
    expect(peak).toBeLessThan(0.05);
    expect(motions.get(8)?.lid.x).toBeGreaterThan(0.95);
  });

  it('展开着一下滚过好几只：整串到了跟前落点那只才展开，一路走到正中，途中不停下等整串', () => {
    const { motion, motions, groups } = setup();
    motion.setOpen(true);
    run(motion, motions, groups, 1500);
    motion.goTo(9);
    const path: { x: number; y: number }[] = [];
    let openedFar = 0;
    for (let t = 0; t < 2000; t += FRAME * 1000) {
      run(motion, motions, groups, FRAME * 1000);
      const pose = motions.get(9)?.pose.x ?? 0;
      if (Math.abs(motion.position - 9) >= 1) openedFar = Math.max(openedFar, pose);
      const at = groups.get(9)?.group.position;
      if (pose > 0 && at) path.push({ x: at.x, y: at.y });
    }
    expect(openedFar).toBe(0);
    expect(motions.get(9)?.lid.x).toBeGreaterThan(0.95);
    // 横向与竖向都应朝终点移动，不在途中停顿后折回。展开的位置随整串盒子的剩余距离移动，接近中间时允许数像素的回摆
    const end = path.at(-1) ?? { x: 0, y: 0 };
    for (const axis of ['x', 'y'] as const) {
      let nearest = Infinity;
      let backward = 0;
      for (const at of path) {
        const gap = Math.abs(at[axis] - end[axis]);
        nearest = Math.min(nearest, gap);
        backward = Math.max(backward, gap - nearest);
      }
      expect(backward).toBeLessThan(5);
    }
  });
});

describe('createChoreography：拖动换盒子', () => {
  /** 在 x = 0 处按下后横移到 `x`，推进一帧。时间戳单位为毫秒 */
  function panned(x: number, formation?: Formation) {
    const stage = setup(formation);
    stage.motion.press(0, 0, 0, true);
    stage.motion.move(x, 0, 16, stage.motions.get(5));
    run(stage.motion, stage.motions, stage.groups, FRAME * 1000);
    return stage;
  }

  it('整串当帧跟着指针走：往左拖滚向靠后的，镜像时相反', () => {
    expect(panned(-40).motion.position).toBeCloseTo(5.25);
    expect(panned(320).motion.position).toBeCloseTo(3);
    expect(panned(320, mirrorFormation(BOOKSHELF)).motion.position).toBeCloseTo(7);
  });

  it('落点随位置换到最近的那只，不进入查看状态', () => {
    const { motion } = panned(-320);
    expect(motion.rest).toBe(7);
    expect(motion.engaged).toBe(false);
  });

  it('拖动中外部指定的落点不改变位置', () => {
    const { motion, motions, groups } = panned(-40);
    motion.goTo(0);
    run(motion, motions, groups, 500);
    expect(motion.position).toBeCloseTo(5.25);
  });

  it('拖过尽头有阻力，最多多出半只，松手回到最后一只', () => {
    const { motion, motions, groups } = panned(-2000);
    expect(motion.position).toBeGreaterThan(9);
    expect(motion.position).toBeLessThan(9.5);
    motion.release(motions.get(9), 500);
    run(motion, motions, groups, 3000);
    expect(motion.position).toBeCloseTo(9);
  });

  it('快速划出后松手再滑几只；停住后松手停在最近的那只', () => {
    const flung = panned(-40);
    flung.motion.release(flung.motions.get(5), 20);
    expect(flung.motion.rest).toBeGreaterThan(5);
    const held = panned(-40);
    held.motion.release(held.motions.get(5), 500);
    expect(held.motion.rest).toBe(5);
    run(held.motion, held.motions, held.groups, 3000);
    expect(held.motion.position).toBeCloseTo(5);
  });
});

describe('createChoreography：远跳', () => {
  it.each([
    { name: '阶梯', formation: STAIRCASE },
    { name: '书架', formation: BOOKSHELF },
  ])('$name 往返时保留画面和落点，跳过中间尚未入画的盒子', ({ formation }) => {
    for (const [position, target] of [
      [20.5, 80],
      [80.5, 20],
    ] as const) {
      const windows = boxWindows(formation, position, target, 100);
      const ready = (index: number) =>
        windows.some(({ first, last }) => first <= index && index <= last);
      expect(ready(Math.floor(position) - formation.view.past)).toBe(true);
      expect(ready(Math.ceil(position) + formation.view.ahead)).toBe(true);
      expect(ready(target - formation.view.past)).toBe(true);
      expect(ready(target + formation.view.ahead)).toBe(true);
      expect(ready(50)).toBe(false);
    }
  });

  it('快拖时筛选到不足一屏，位置还在旧表中也只准备新表的条目', () => {
    expect(boxWindows(STAIRCASE, 3960, 0, 4)).toEqual([{ first: 0, last: 3 }]);
    expect(boxWindows(BOOKSHELF, 20, 0, 0)).toEqual([]);
  });

  it('落点在几千只之外：下一帧整串已在落点跟前，不经过沿途的盒子，随后停在落点', () => {
    const { motion, motions, groups } = setup();
    motion.setCount(5000);
    motion.goTo(4000);
    run(motion, motions, groups, FRAME * 1000);
    expect(motion.position).toBeLessThan(4000);
    expect(motion.position).toBeGreaterThan(3900);
    run(motion, motions, groups, 3000);
    expect(motion.position).toBe(4000);
  });

  it('落点在十只之外：照常从原地滑过去', () => {
    const { motion, motions, groups } = setup();
    motion.setCount(5000);
    motion.goTo(15);
    run(motion, motions, groups, FRAME * 1000);
    expect(motion.position).toBeLessThan(6);
    run(motion, motions, groups, 3000);
    expect(motion.position).toBe(15);
  });
});

describe('createChoreography：平面封面展开曲目表', () => {
  const screenX = (group: Group) => group.position.x * (DISTANCE / (DISTANCE - group.position.z));

  it('两页以舞台中线为中，一页与合着时的封面一样大，两侧的封面往外让开', () => {
    const { motion, motions, groups } = setup(FLAT, false);
    const { cover } = coverflowLayout(STAGE);
    const neighbor = groups.get(6)?.group ?? new Group();
    const before = screenX(neighbor);
    motion.setOpen(true);
    run(motion, motions, groups, 2000);
    const card = groups.get(5)?.group ?? new Group();
    const depth = DISTANCE / (DISTANCE - card.position.z);
    // 画面中一页的宽度。展开的页面位于 `OPEN.z`，比合着时离镜头更近，因此按深度换算后再比较
    const page = FLAT_MM * card.scale.x * depth;
    expect(page / depth).toBeCloseTo(cover, 0);
    // 封面为右页，两页的中线在其左侧半页处
    expect(screenX(card) - page / 2).toBeCloseTo(0, 0);
    expect(screenX(neighbor) - before).toBeGreaterThan(cover / 2);
  });
});

describe('createChoreography：替身入场', () => {
  it('选中的那只不飞，入场第一帧就在自己的位置上；其余照常从远处飞进来', () => {
    const settled = setup(STAIRCASE, false);
    const at = (parts: ReadonlyMap<number, { group: Group }>, index: number) =>
      parts.get(index)?.group.position.clone() ?? new Vector3();
    const motion = createChoreography();
    motion.setSway(false);
    const motions = new Map([...settled.motions.keys()].map((index) => [index, newBoxMotion()]));
    const groups = new Map(
      [...motions.keys()].map((index) => [index, { group: new Group(), hinge: new Group() }]),
    );
    motion.setCount(10);
    motion.goTo(5);
    motion.enter(true);
    run(motion, motions, groups, 50);
    expect(at(groups, 5).distanceTo(at(settled.groups, 5))).toBeLessThan(1);
    expect(at(groups, 6).distanceTo(at(settled.groups, 6))).toBeGreaterThan(50);
  });
});

describe('createChoreography：退场与翻面', () => {
  it.each([false, true])('退场结束当帧换表入场，旧位置不再出现（减弱动效 %s）', (reduced) => {
    const { motion, motions } = setup(BOOKSHELF, false);
    const previous = motion.rest;
    motion.setReduced(reduced);
    const duration = motion.leave();
    motion.begin(duration / 1000 + FRAME, motions);
    motion.setCount(61);
    motion.goTo(40);
    // 新位置的封面已就绪，舞台无需等下一帧就可以开始飞入
    motion.enter();
    const old = motion.place(previous, newBoxMotion(), new Group(), new Group(), STAGE, FRAME);
    expect(old.shown).toBe(false);
    expect(motion.position).toBe(40);
  });

  it('退场走完后整串都不再画', () => {
    const { motion, motions, groups } = setup();
    const ms = motion.leave();
    expect(ms).toBeGreaterThan(0);
    const shown = run(motion, motions, groups, ms + 100);
    expect(motion.phase).toBe('off');
    expect([...shown.values()].some(Boolean)).toBe(false);
  });

  it('展开着翻到背面时盒盖保持开着', () => {
    const { motion, motions, groups } = setup();
    motion.setOpen(true);
    run(motion, motions, groups, 1500);
    motion.toggleFlip(motions.get(5));
    run(motion, motions, groups, 1000);
    expect(motions.get(5)?.flip.x).toBeCloseTo(1, 2);
    expect(motions.get(5)?.lid.x).toBeGreaterThan(0.95);
  });

  it('合着翻到背面后打开，先翻回正面再开盖', () => {
    const { motion, motions, groups } = setup();
    motion.toggleFlip(motions.get(5));
    run(motion, motions, groups, 1000);
    expect(motions.get(5)?.flip.x).toBeCloseTo(1, 2);
    motion.setOpen(true);
    run(motion, motions, groups, 2000);
    expect(motions.get(5)?.flip.x).toBeLessThan(0.05);
    expect(motions.get(5)?.lid.x).toBeGreaterThan(0.95);
  });

  it('不能翻面时按键、横着拖过头与甩都不翻，放开限制后照常能翻', () => {
    const { motion, motions, groups } = setup();
    const box = motions.get(5);
    motion.setFlippable(false);
    motion.toggleFlip(box);
    motion.press(0, 0, 0);
    motion.move(2000, 0, 50, box);
    motion.release(box, 60);
    run(motion, motions, groups, 1000);
    expect(box?.flip.x).toBeCloseTo(0, 2);
    motion.setFlippable(true);
    motion.toggleFlip(box);
    run(motion, motions, groups, 1000);
    expect(box?.flip.x).toBeCloseTo(1, 2);
  });
});

describe('createChoreography：横排书架', () => {
  const yawOf = (group: Group | undefined) =>
    new Euler().setFromQuaternion(group?.quaternion ?? new Group().quaternion, 'YXZ').y;

  it('两侧的盒子左右对称地排开，书脊对着镜头再各朝镜头偏一点：左边露出封面，右边露出封底', () => {
    const { motion, motions, groups } = setup(BOOKSHELF);
    motion.setSway(false);
    run(motion, motions, groups, 1000);
    const left = groups.get(3)?.group;
    const right = groups.get(7)?.group;
    expect(left?.position.x).toBeLessThan(0);
    expect(left?.position.x).toBeCloseTo(-(right?.position.x ?? 0), 3);
    expect(left?.position.z).toBeCloseTo(right?.position.z ?? 0, 3);
    // 以书脊正对镜头的 90° 为基准对称：左侧转角较小，露出封面；右侧转角较大，露出封底
    const square = Math.PI / 2;
    expect(yawOf(left) + yawOf(right)).toBeCloseTo(2 * square, 3);
    expect(yawOf(left)).toBeLessThan(square - (5 * Math.PI) / 180);
    expect(yawOf(left)).toBeGreaterThan(square - (30 * Math.PI) / 180);
    expect(Math.abs(yawOf(groups.get(5)?.group))).toBeLessThan((10 * Math.PI) / 180);
  });

  it('滚到下一只：那只走过中间时横向位置连续，没有跳变', () => {
    const { motion, motions, groups } = setup(BOOKSHELF);
    motion.goTo(6);
    const path: number[] = [];
    for (let t = 0; t < 1500; t += FRAME * 1000) {
      run(motion, motions, groups, FRAME * 1000);
      path.push(groups.get(6)?.group.position.x ?? 0);
    }
    const jumps = path.slice(1).map((x, i) => Math.abs(x - (path[i] ?? x)));
    expect(Math.max(...jumps)).toBeLessThan(0.1 * CASE_WIDTH * MM);
    expect(path.at(-1)).toBeCloseTo(0, 1);
  });
});

describe('createChoreography：给侧栏让位', () => {
  type Parts = ReadonlyMap<number, { group: Group; hinge: Group }>;
  /** 盒心在画面上到中线的距离（CSS 像素） */
  const screenX = (group: Group) => group.position.x * (DISTANCE / (DISTANCE - group.position.z));
  const xs = (groups: Parts) =>
    new Map([...groups].map(([index, parts]) => [index, screenX(parts.group)]));
  /** 推进一帧，返回各盒子的绘制参数 */
  function frames(motion: Choreography, motions: ReadonlyMap<number, BoxMotion>, groups: Parts) {
    motion.begin(FRAME, motions);
    const out = new Map<number, BoxFrame>();
    for (const [index, box] of motions) {
      const parts = groups.get(index);
      if (parts) out.set(index, motion.place(index, box, parts.group, parts.hinge, STAGE, FRAME));
    }
    return out;
  }
  const moved = (before: ReadonlyMap<number, number>, groups: Parts, index: number) =>
    (before.get(index) ?? 0) - screenX(groups.get(index)?.group ?? new Group());

  it('打开侧栏：盒子左移让出宽度的一半，离侧栏近的先走、远的后走', () => {
    const { motion, motions, groups } = setup();
    const before = xs(groups);
    motion.setSide(true, 512);
    run(motion, motions, groups, 120);
    expect(moved(before, groups, 8)).toBeGreaterThan(20);
    expect(moved(before, groups, 2)).toBeCloseTo(0, 3);
    run(motion, motions, groups, 2000);
    for (const index of [2, 5, 8]) expect(moved(before, groups, index)).toBeCloseTo(256, 0);
  });

  it('书架让位时像镜头跟着平移：两侧各只对着视线的朝向与侧栏收起时相同', () => {
    /** 盒子的转角加上视线偏离正前方的角度。此值相同时，盒子在画面上露出的面相同 */
    const facing = ({ position, quaternion }: Group) =>
      new Euler().setFromQuaternion(quaternion, 'YXZ').y +
      Math.atan(position.x / (DISTANCE - position.z));
    const settled = (open: boolean) => {
      const { motion, motions, groups } = setup(BOOKSHELF);
      motion.setSway(false);
      motion.setSide(open, 512);
      run(motion, motions, groups, 2000);
      return [3, 5, 7].map((index) => facing(groups.get(index)?.group ?? new Group()));
    };
    const closed = settled(false);
    settled(true).forEach((angle, i) => expect(angle).toBeCloseTo(closed[i] ?? 0, 3));
  });

  it('收起侧栏后回到原位；还没入场时打开，入场后直接在让位后的位置，减弱动效时也不补走', () => {
    const { motion, motions, groups } = setup();
    const before = xs(groups);
    motion.setSide(true, 512);
    run(motion, motions, groups, 2000);
    motion.setSide(false, 512);
    run(motion, motions, groups, 2000);
    // 侧栏收到零才会卸载歌词和队列
    expect(motion.end().side).toBe(0);
    for (const index of [2, 5, 8]) expect(moved(before, groups, index)).toBeCloseTo(0, 0);

    const late = createChoreography();
    const fresh = new Map([...motions.keys()].map((index) => [index, newBoxMotion()]));
    // 减弱动态效果时没有飞入动画，盒子在当前帧即出现在画面中
    late.setReduced(true);
    late.setSide(true, 512);
    late.setCount(10);
    late.goTo(5);
    late.enter();
    // 让位状态创建后，盒子应始终位于目标位置，不再补播移动过程
    let drift = 0;
    for (let t = 0; t < 3000; t += FRAME * 1000) {
      run(late, fresh, groups, FRAME * 1000);
      for (const box of fresh.values())
        if (box.shift) drift = Math.max(drift, Math.abs(box.shift.x - 256));
    }
    expect(drift).toBe(0);
    expect(moved(before, groups, 5)).toBeCloseTo(256, 0);
  });

  it('展开着打开侧栏：两页缩到放得进剩余区域，不伸到侧栏后面', () => {
    const { motion, motions, groups } = setup();
    motion.setOpen(true);
    run(motion, motions, groups, 1500);
    const box = groups.get(5)?.group ?? new Group();
    const full = box.scale.x;
    motion.setSide(true, 700);
    run(motion, motions, groups, 2000);
    expect(box.scale.x).toBeLessThan(full);
    const depth = DISTANCE / (DISTANCE - box.position.z);
    const right = screenX(box) + (CASE_WIDTH / 2) * box.scale.x * depth;
    const left = screenX(box) - (CASE_WIDTH / 2) * 3 * box.scale.x * depth;
    expect(right).toBeLessThanOrEqual(STAGE.width / 2 - 700);
    expect(left).toBeGreaterThanOrEqual(-STAGE.width / 2);
  });

  it('伸到侧栏后面的盒子画到下层、完全淡出，没伸进去的与展开着的不受影响', () => {
    const { motion, motions, groups } = setup();
    motion.setSide(true, 700);
    run(motion, motions, groups, 2000);
    const shown = frames(motion, motions, groups);
    const edge = STAGE.width / 2 - 700;
    const behind = [...shown].filter(([index, frame]) => {
      const group = groups.get(index)?.group;
      if (!frame.shown || !group) return false;
      const half = (CASE_WIDTH / 2) * group.scale.x * (DISTANCE / (DISTANCE - group.position.z));
      return screenX(group) - half > edge;
    });
    expect(behind.length).toBeGreaterThan(0);
    for (const [, frame] of behind) {
      expect(frame.sharp).toBeCloseTo(0, 3);
      expect(frame.whole).toBeCloseTo(0, 3);
    }
    expect(shown.get(5)?.sharp).toBeCloseTo(1, 3);
    expect(shown.get(5)?.whole).toBeCloseTo(1, 3);
  });

  it('侧栏开合途中，让位后仍在画面里的盒子始终看得见', () => {
    const { motion, motions, groups } = setup(BOOKSHELF, false);
    motion.setSide(true, 700);
    run(motion, motions, groups, 2000);
    const staying = [...frames(motion, motions, groups)]
      .filter(([, frame]) => frame.shown && frame.whole > 0.99)
      .map(([index]) => index);
    expect(staying.length).toBeGreaterThan(1);
    const dimmest = () => {
      let least = 1;
      for (let t = 0; t < 2000; t += FRAME * 1000) {
        const now = frames(motion, motions, groups);
        for (const index of staying) least = Math.min(least, now.get(index)?.whole ?? 0);
      }
      return least;
    };
    motion.setSide(false, 700);
    expect(dimmest()).toBeGreaterThan(0.9);
    motion.setSide(true, 700);
    expect(dimmest()).toBeGreaterThan(0.9);
  });

  it('镜像：位置左右对调、朝向照镜子翻过来，侧栏开在左边时盒子往右让', () => {
    const plain = setup();
    const mirrored = setup(mirrorFormation(STAIRCASE));
    for (const index of [3, 5, 7]) {
      const a = plain.groups.get(index)?.group ?? new Group();
      const b = mirrored.groups.get(index)?.group ?? new Group();
      expect(b.position.x).toBeCloseTo(-a.position.x, 3);
      expect(b.position.y).toBeCloseTo(a.position.y, 3);
      expect(b.quaternion.y).toBeCloseTo(-a.quaternion.y, 5);
      expect(b.quaternion.z).toBeCloseTo(-a.quaternion.z, 5);
    }
    const { motion, motions, groups } = mirrored;
    const before = xs(groups);
    motion.setSide(true, 512, true);
    run(motion, motions, groups, 2000);
    for (const index of [2, 5, 8]) expect(moved(before, groups, index)).toBeCloseTo(-256, 0);
    expect(motion.end().side).toBeCloseTo(-1, 3);
  });

  it('侧栏换边：先在原来那边收起，收完才从另一边滑出', () => {
    const { motion, motions, groups } = setup();
    motion.setSide(true, 512);
    run(motion, motions, groups, 2000);
    motion.setSide(true, 512, true);
    const trace: number[] = [];
    for (let t = 0; t < 3000; t += FRAME * 1000) {
      run(motion, motions, groups, FRAME * 1000);
      trace.push(motion.end().side);
    }
    const turn = trace.findIndex((shown) => shown < 0);
    expect(turn).toBeGreaterThan(0);
    expect(trace.slice(0, turn).every((shown) => shown >= 0)).toBe(true);
    expect(trace[turn - 1]).toBeLessThan(1e-3);
    expect(trace.at(-1)).toBeCloseTo(-1, 3);
  });
});

/**
 * 选中第 5 只盒子并播放，节拍为 120 BPM。拍数由 `beat.at` 控制，播放位置（秒）为拍数的一半。
 * `drums` 是鼓点的时刻（秒），力度均为 1。省略时没有鼓点数据
 */
function grooving(formation?: Formation, drums: readonly number[] = []) {
  const context = setup(formation);
  const beat = { at: 0 };
  const feed: BeatFeed = {
    bpm: 120,
    count: () => beat.at,
    energy: () => 1,
    seconds: () => beat.at / 2,
    drums: drums.length ? { times: Float64Array.from(drums), strengths: drums.map(() => 1) } : null,
  };
  context.motion.setTempo(feed);
  return { ...context, beat, rest: setup(formation, false).groups };
}

/** 推进 `beats` 拍的时间（120 BPM 时每拍半秒）。`moving` 为 false 时拍数保持不变，用于模拟暂停 */
function play(context: ReturnType<typeof grooving>, beats: number, moving = true) {
  const frames = Math.round((beats * 0.5) / FRAME);
  for (let frame = 0; frame < frames; frame++) {
    if (moving) context.beat.at += FRAME * 2;
    run(context.motion, context.motions, context.groups, FRAME * 1000);
  }
}

function groupOf(groups: ReadonlyMap<number, { group: Group }>, index: number): Group {
  const parts = groups.get(index);
  if (!parts) throw new Error(`没有第 ${index} 只`);
  return parts.group;
}

/** 第 `index` 只盒子相对静止姿态绕自身视线转动的角度（度），左侧向下为正 */
function rollOf(context: ReturnType<typeof grooving>, index: number): number {
  const now = groupOf(context.groups, index);
  const still = groupOf(context.rest, index);
  const delta = now.quaternion.clone().multiply(still.quaternion.clone().invert());
  const angle = 2 * Math.acos(Math.min(1, Math.abs(delta.w))) * Math.sign(delta.w || 1);
  const axis = new Vector3(delta.x, delta.y, delta.z).normalize();
  const sight = new Vector3(0, 0, DISTANCE).sub(still.position).normalize();
  return (axis.dot(sight) * angle * 180) / Math.PI;
}

/** 第 `index` 只盒子在画面上高于静止位置的距离（CSS 像素）。沿视线的前后移动不计入 */
function riseOf(context: ReturnType<typeof grooving>, index: number): number {
  const shown = ({ position }: Group) => (position.y * DISTANCE) / (DISTANCE - position.z);
  return shown(groupOf(context.groups, index)) - shown(groupOf(context.rest, index));
}

describe('createChoreography：随拍倾侧', () => {
  it('选中项双数拍倒到左下、单数拍倒到右下，倒到一端停住', () => {
    const context = grooving();
    play(context, 8.1);
    expect(rollOf(context, 5)).toBeGreaterThan(1.5);
    play(context, 1);
    const held = rollOf(context, 5);
    expect(held).toBeLessThan(-1.5);
    play(context, 0.2);
    expect(Math.abs(rollOf(context, 5) - held)).toBeLessThan(0.3);
  });

  it('倒向另一端是加速撞上去的：后半程走的比前半程多', () => {
    const context = grooving();
    play(context, 9.4);
    const start = rollOf(context, 5);
    play(context, 0.25);
    const middle = rollOf(context, 5);
    play(context, 0.25);
    const end = rollOf(context, 5);
    expect(end).toBeGreaterThan(1.2);
    expect(end - middle).toBeGreaterThan(1.5 * (middle - start));
  });

  it('两侧相向：选中项倒向左下时都朝它倾、倒向右下时都朝外倾，比选中项小，越远的越晚倾到最远', () => {
    const context = grooving();
    play(context, 8.03);
    const farther = rollOf(context, 7);
    play(context, 0.09);
    expect(rollOf(context, 7)).toBeGreaterThan(farther);
    const hero = rollOf(context, 5);
    expect(rollOf(context, 6)).toBeGreaterThan(0.3);
    expect(rollOf(context, 4)).toBeLessThan(-0.3);
    expect(Math.abs(rollOf(context, 4))).toBeLessThan(hero);
    play(context, 1);
    expect(rollOf(context, 6)).toBeLessThan(-0.3);
    expect(rollOf(context, 4)).toBeGreaterThan(0.3);
  });

  it('左右镜像时相向仍按画面左右算', () => {
    const context = grooving(mirrorFormation(STAIRCASE));
    play(context, 8.12);
    expect(rollOf(context, 4)).toBeGreaterThan(0.3);
    expect(rollOf(context, 6)).toBeLessThan(-0.3);
  });

  it('暂停时接着摆完、一拍半内收回正中；再起播从正中起势，到下一个拍点倒满', () => {
    const context = grooving();
    play(context, 8);
    context.motion.setSway(false);
    play(context, 0.2, false);
    expect(rollOf(context, 5)).toBeGreaterThan(0.8);
    play(context, 2, false);
    expect(Math.abs(rollOf(context, 5))).toBeLessThan(0.1);
    context.motion.setSway(true);
    play(context, 0.05);
    expect(Math.abs(rollOf(context, 5))).toBeLessThan(0.3);
    play(context, 0.95);
    expect(rollOf(context, 5)).toBeLessThan(-1.2);
  });
});

describe('createChoreography：光盘旋转', () => {
  it('播放时光盘匀速转；关掉开关后照起停的快慢停下，停在当时的角度', () => {
    const { motion, motions, groups } = setup();
    const before = motion.discTurn;
    run(motion, motions, groups, 1000);
    // 每分钟 5 圈，即每秒约 0.52 弧度
    expect(motion.discTurn - before).toBeCloseTo((5 * 2 * Math.PI) / 60, 1);
    motion.setSpin(false);
    run(motion, motions, groups, 4000);
    expect(motion.discSpinning).toBe(false);
    const stopped = motion.discTurn;
    run(motion, motions, groups, 1000);
    expect(motion.discTurn - stopped).toBeLessThan(0.001);
    expect(stopped).toBeGreaterThan(before);
  });
});

describe('createChoreography：鼓点顶起', () => {
  it('鼓点上选中项与两侧各级一起顶起，越远的越低；拍上没有鼓点就不顶', () => {
    const context = grooving(undefined, [4.25]);
    const indexes = [5, 6, 7, 8];
    play(context, 8.08);
    // 各盒子此时在弧线的低端
    for (const index of indexes) expect(riseOf(context, index)).toBeLessThan(0);
    play(context, 0.48);
    const rises = indexes.map((index) => riseOf(context, index));
    expect(rises.every((rise, i) => i === 0 || rise < (rises[i - 1] ?? 0))).toBe(true);
    for (const rise of [...rises, riseOf(context, 4)]) expect(rise).toBeGreaterThan(1);
  });

  it('暂停时正在顶的那一下照常落回，暂停之后的鼓点不再顶', () => {
    const context = grooving(undefined, [4.25, 4.4]);
    play(context, 8.54);
    context.motion.setSway(false);
    play(context, 1 / 30, false);
    expect(riseOf(context, 5)).toBeGreaterThan(3);
    play(context, 0.3, false);
    let highest = -Infinity;
    for (let step = 0; step < 10; step++) {
      play(context, 0.05, false);
      highest = Math.max(highest, riseOf(context, 5));
    }
    expect(highest).toBeLessThan(0.5);
  });

  it('播放位置往回拨几十毫秒时，刚顶起的那一下不会再顶一次', () => {
    const context = grooving(undefined, [4.25]);
    play(context, 8.64);
    const before = riseOf(context, 5);
    context.beat.at -= 0.1;
    let highest = -Infinity;
    for (let step = 0; step < 6; step++) {
      play(context, 1 / 30);
      highest = Math.max(highest, riseOf(context, 5));
    }
    expect(highest).toBeLessThanOrEqual(before);
  });
});

describe('createChoreography：景深与淡出', () => {
  it('阶梯左下排在前面的几只不虚化，滚出画面范围的途中也不淡出；右上排在后面的照常虚化', () => {
    const { motion, motions, groups } = setup(STAIRCASE, false);
    const frame = (index: number) => {
      const box = motions.get(index);
      const parts = groups.get(index);
      if (!box || !parts) throw new Error(`没有第 ${index} 只`);
      return motion.place(index, box, parts.group, parts.hinge, STAGE, FRAME);
    };
    motion.begin(FRAME, motions);
    expect(frame(3).sharp).toBeCloseTo(1, 3);
    expect(frame(7).sharp).toBeLessThan(0.5);
    // 选中项后移一只，使左下方第 3 级的盒子滚出画面范围
    motion.goTo(6);
    let faintest = 1;
    for (let t = 0; t < 1000; t += FRAME * 1000) {
      motion.begin(FRAME, motions);
      for (const index of motions.keys()) {
        const placed = frame(index);
        if (index === 2 && placed.shown) faintest = Math.min(faintest, placed.whole);
      }
    }
    expect(faintest).toBeCloseTo(1, 3);
  });
});
