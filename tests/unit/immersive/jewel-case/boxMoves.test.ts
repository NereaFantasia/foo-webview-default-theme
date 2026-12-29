import { Group } from 'three';
import { describe, expect, it } from 'vitest';
import { planMoves, type BoxLookup } from '../../../../src/immersive/jewel-case/boxMoves.ts';
import {
  createChoreography,
  newBoxMotion,
  type BoxFrame,
  type BoxMotion,
} from '../../../../src/immersive/jewel-case/choreography.ts';
import { mirrorFormation } from '../../../../src/immersive/jewel-case/formation.ts';
import { FLAT } from '../../../../src/immersive/jewel-case/flat.ts';
import { BOOKSHELF } from '../../../../src/immersive/jewel-case/shelf.ts';
import { STAIRCASE } from '../../../../src/immersive/jewel-case/stairs.ts';

const lookup = (names: string): BoxLookup => ({
  count: names.length,
  at: (key) => (names.includes(key) ? names.indexOf(key) : undefined),
  atId: () => undefined,
});

/** 两张表的条目各以一个字母表示。`rest` 是更换前选中的序号，前后各 3 只在画面内，再向外 6 只已创建 */
function plan(before: string, after: string, rest: number, shift = 0) {
  const built = [...before]
    .map((key, index) => ({ index, key, id: `${key}#0` }))
    .filter(({ index }) => Math.abs(index - rest) <= 9);
  const at = rest + shift;
  const result = planMoves(
    built,
    before.length,
    lookup(after),
    shift,
    rest,
    { first: at - 9, last: at + 9 },
    { first: at - 3, last: at + 3 },
  );
  return {
    slips: Object.fromEntries(
      result.moves.filter(({ slip }) => slip !== 0).map(({ from, slip }) => [before[from], slip]),
    ),
    crossings: Object.fromEntries([...result.crossings].map(([at, pulled]) => [after[at], pulled])),
    leaves: Object.fromEntries([...result.leaves].map(([at, pulled]) => [before[at], pulled])),
    arrivals: Object.fromEntries([...result.arrivals].map(([at, pulled]) => [after[at], pulled])),
  };
}

describe('planMoves：更换条目后逐只对位', () => {
  it('插入一首：后面的各退一级，新的那只落入', () => {
    expect(plan('abcdefgh', 'abcdeXfgh', 4)).toEqual({
      slips: { f: -1, g: -1, h: -1 },
      crossings: {},
      leaves: {},
      arrivals: { X: true },
    });
  });

  it('移除一首：它抽出，后面的补上', () => {
    expect(plan('abcdefgh', 'abcdegh', 4)).toEqual({
      slips: { g: 1, h: 1 },
      crossings: {},
      leaves: { f: true },
      arrivals: {},
    });
  });

  it('正在播放的那只不抽出：次序对调时由另一只让开', () => {
    expect(plan('abcdefgh', 'abcedfgh', 4, -1).crossings).toEqual({ d: true });
    expect(plan('abcdefgh', 'abcdfegh', 4, 1).crossings).toEqual({ f: true });
  });

  it('整表换序时次序改变的很多，只淡出再淡入', () => {
    const { crossings } = plan('abcdefgh', 'hgfedcba', 4, -1);
    expect(Object.keys(crossings)).toHaveLength(7);
    expect(Object.values(crossings)).not.toContain(true);
  });

  it('拖动换序：只有被挪的那只抽出再落入', () => {
    expect(plan('abcdefgh', 'abcdehfg', 4)).toEqual({
      slips: { h: 2, f: -1, g: -1 },
      crossings: { h: true },
      leaves: {},
      arrivals: {},
    });
  });

  it('已播的挪到下一首：整串按正在播放的那只平移，左侧的补上', () => {
    expect(plan('abcdefgh', 'acdebfgh', 4, -1)).toEqual({
      slips: { a: -1, b: -4, f: -1, g: -1, h: -1 },
      crossings: { b: true },
      leaves: {},
      arrivals: {},
    });
  });

  it('跳过前面几首起播：被跳过的抽出，目标滑过来', () => {
    expect(plan('abcdeXYZfgh', 'abcdeZfgh', 4)).toEqual({
      slips: { Z: 2, f: 2, g: 2, h: 2 },
      crossings: {},
      leaves: { X: true, Y: true },
      arrivals: {},
    });
  });

  it('换成另一张列表：旧的都离开，新的都进场，只淡入淡出', () => {
    const { leaves, arrivals, slips } = plan('abcdefgh', 'PQRSTUV', 4, -2);
    expect(slips).toEqual({});
    expect(Object.values(leaves)).toEqual(Array(8).fill(false));
    expect(arrivals).toEqual({ P: false, Q: false, R: false, S: false, T: false, U: false });
  });

  it('补读到左侧的曲目时只淡入：没有明确的插入点', () => {
    expect(plan('def', 'abcdef', 0, 3).arrivals).toEqual({ a: false, b: false, c: false });
  });

  it('一次插入很多首时只淡入', () => {
    expect(plan('abcdefgh', 'abcdeKLMNOPfgh', 4).arrivals).toEqual({
      K: false,
      L: false,
      M: false,
    });
  });

  it('键变了按身份对位；两只盒子对上同一项时只留键相同的那只', () => {
    const next: BoxLookup = {
      count: 2,
      at: (key) => (key === 'new' ? 0 : undefined),
      atId: (id) => ({ a: 0, b: 1 })[id],
    };
    const built = [
      { index: 0, key: 'old-a', id: 'a' },
      { index: 1, key: 'new', id: 'x' },
      { index: 2, key: 'old-b', id: 'b' },
    ];
    const range = { first: 0, last: 1 };
    const { moves, leaves } = planMoves(built, 3, next, 0, 1, range, range);
    expect(moves.map(({ from, to }) => [from, to])).toEqual([
      [1, 0],
      [2, 1],
    ]);
    expect([...leaves.keys()]).toEqual([0]);
  });
});

const STAGE = { width: 1600, height: 1000 };
const FRAME = 1 / 60;

interface Placed {
  readonly motion: BoxMotion;
  readonly group: Group;
  frame?: BoxFrame;
}
const box = (): Placed => ({ motion: newBoxMotion(), group: new Group() });

/** 十只盒子，选中第 5 只，入场已完成，不摆动 */
function setup(formation = STAIRCASE) {
  const stage = createChoreography(formation);
  stage.setGroove(false);
  const boxes = new Map(Array.from({ length: 10 }, (_, index) => [index, box()]));
  const step = (ms: number) => {
    for (let t = 0; t < ms; t += FRAME * 1000) {
      stage.begin(FRAME, new Map([...boxes].map(([index, { motion }]) => [index, motion])));
      for (const [index, placed] of boxes)
        placed.frame = stage.place(index, placed.motion, placed.group, new Group(), STAGE, FRAME);
    }
  };
  stage.setCount(10);
  stage.goTo(5);
  stage.enter();
  step(4000);
  return { stage, boxes, step };
}

const FORMATIONS = {
  阶梯: STAIRCASE,
  镜像阶梯: mirrorFormation(STAIRCASE),
  书架: BOOKSHELF,
  平面: FLAT,
};

describe('createChoreography：更换条目时的动作', () => {
  it.each(Object.entries(FORMATIONS))('%s：换到新序号后从原位置滑过去，不跳变', (_, formation) => {
    const { boxes, step } = setup(formation);
    const moving = boxes.get(6)!;
    const landing = boxes.get(7)!.group.position.clone();
    const from = moving.group.position.clone();
    boxes.delete(7);
    boxes.delete(6);
    boxes.set(7, moving);
    moving.motion.move.slip.x = -1;
    step(1);
    expect(moving.group.position.distanceTo(from)).toBeLessThan(10);
    step(2500);
    expect(moving.group.position.distanceTo(landing)).toBeLessThan(1);
  });

  // 逐帧记下画面位置：可见时只在新旧两处附近，不出现在两处之间
  it.each(Object.entries(FORMATIONS))('%s：换序的盒子不横穿其他盒子', (_, formation) => {
    const { stage, boxes, step } = setup(formation);
    const moving = boxes.get(8)!;
    boxes.delete(8);
    boxes.set(6, moving);
    moving.motion.move.slip.x = 2;
    stage.relocate(moving.motion, 0, true);
    let hidden = false;
    for (let t = 0; t < 2000; t += FRAME * 1000) {
      const { slip } = moving.motion.move;
      const before = slip.x;
      step(1);
      if (moving.frame?.shown) expect([0, 2]).toContain(slip.x);
      else hidden = true;
      if (slip.x !== before) expect(moving.frame?.shown).toBe(false);
    }
    expect(hidden).toBe(true);
    expect(moving.motion.move.state).toBe('in');
    expect(moving.frame?.whole).toBeGreaterThan(0.9);
  });

  it('离开的盒子抽出后不再显示，展开着的合上', () => {
    const { stage, boxes, step } = setup();
    stage.setOpen(true);
    step(1500);
    const gone = boxes.get(5)!;
    gone.motion.move.state = 'gone';
    gone.motion.move.pulled = true;
    const place = (ms: number) => {
      for (let t = 0; t < ms; t += FRAME * 1000) {
        stage.begin(FRAME, new Map());
        gone.frame = stage.place(5, gone.motion, gone.group, new Group(), STAGE, FRAME);
      }
    };
    place(100);
    expect(gone.frame?.shown).toBe(true);
    place(900);
    expect(gone.frame?.shown).toBe(false);
    expect(gone.motion.lid.x).toBeLessThan(0.2);
    expect(stage.open).toBe(true);
  });

  // 空位还没让出就显出来时，落入的盒子会盖住旁边那只
  it.each(['新盒子', '换序的盒子'])('%s等空位让出之后才显出来', (kind) => {
    const { stage, boxes, step } = setup();
    const falling = kind === '新盒子' ? box() : boxes.get(8)!;
    boxes.delete(8);
    const beside = boxes.get(6)!;
    boxes.set(7, beside);
    boxes.set(6, falling);
    beside.motion.move.slip.x = -1;
    falling.motion.move.printed = true;
    if (kind === '新盒子') stage.arrive(falling.motion, 0, true);
    else {
      falling.motion.move.slip.x = 2;
      stage.relocate(falling.motion, 0, true);
      while (falling.motion.move.state === 'moving') step(1);
    }
    let left = 1;
    for (let t = 0; t < 2000 && (falling.frame?.whole ?? 0) < 0.3; t += FRAME * 1000) {
      step(1);
      left = Math.abs(beside.motion.move.slip.x);
    }
    expect(falling.frame?.whole).toBeGreaterThanOrEqual(0.3);
    expect(left).toBeLessThan(0.15);
  });

  it('新盒子等封面印好才进场，迟迟印不好时照样进场', () => {
    const { stage, boxes, step } = setup();
    const [ready, late] = [box(), box()];
    boxes.set(6, ready);
    boxes.set(7, late);
    stage.arrive(ready.motion, 0, true);
    stage.arrive(late.motion, 0, true);
    ready.motion.move.printed = true;
    step(300);
    expect(ready.frame?.shown).toBe(false);
    step(200);
    expect(ready.frame?.shown).toBe(true);
    expect(late.frame?.shown).toBe(false);
    step(1500);
    expect(late.frame?.whole).toBeCloseTo(1, 2);
  });

  it('减弱动态效果时直接到位', () => {
    const { stage, boxes, step } = setup();
    stage.setReduced(true);
    const { motion } = boxes.get(6)!;
    motion.move.slip.x = -2;
    stage.arrive(motion, 0, true);
    step(1);
    expect(motion.move.slip.x).toBe(0);
    expect(boxes.get(6)!.frame?.whole).toBe(1);
  });

  it('拖动查看时前面增减条目，仍转动按住的那只', () => {
    const { stage, boxes, step } = setup();
    const held = boxes.get(5)!;
    stage.press(0, 0, 0);
    stage.move(100, 0, 100, held.motion);
    step(20);
    const turned = held.group.quaternion.clone();
    stage.shift(1, 11);
    for (const index of [...boxes.keys()].sort((a, b) => b - a)) {
      boxes.set(index + 1, boxes.get(index)!);
      boxes.delete(index);
    }
    step(20);
    expect(held.group.quaternion.angleTo(turned)).toBeLessThan(0.01);
  });
});
