import type { Scene, WebGLRenderer } from 'three';
import { planMoves } from './boxMoves.ts';
import { createCaseArt, type CaseArt, type createArtGate, type HostArtUrl } from './caseArt.ts';
import type { CasePiece } from './caseModel.ts';
import { caseShift, type CaseTable, type SceneBox } from './caseTable.ts';
import { newBoxMotion, type BoxMotion, type Choreography } from './choreography.ts';
import { createFlatCard } from './flatCard.ts';
import { boxWindows, reachOf } from './formation.ts';
import { createJewelCase, type JewelCase } from './jewelCase.ts';
import type { PaperShow } from './papers.ts';
import type { Weathering } from './weathering.ts';

/** 舞台上已创建的一只盒子，以及它上一帧的绘制参数 */
export interface Slot {
  readonly box: JewelCase;
  readonly motion: BoxMotion;
  readonly art: CaseArt;
  key: string;
  id: string;
  shown: boolean;
  whole: number;
  sharp: number;
  lifted: number;
  /** 碟片的累计转角（弧度）。只在盒子正在播放时增加，切歌后停在原角度 */
  spin: number;
}

export interface BoxRackDeps {
  readonly scene: Scene;
  readonly pieces: readonly CasePiece[];
  readonly renderer: WebGLRenderer;
  readonly motion: Choreography;
  readonly gate: ReturnType<typeof createArtGate>;
  readonly weathering: Weathering;
  readonly hostArt: HostArtUrl;
  /** 新建的盒子应显示的纸张 */
  readonly papers: () => PaperShow;
  /** 平面封面的解码边长（像素） */
  readonly coverSize: () => number;
  /** 盒子释放后，盒体能否转给其他专辑使用 */
  readonly reusable: (slot: Slot) => boolean;
}

/** 键或身份任一相同即视为同一只盒子，可继续使用 */
const same = (slot: Slot, box: SceneBox | undefined) =>
  box !== undefined && (slot.key === box.key || slot.id === box.id);

/** 盒子的创建、转用与释放，以及更换条目时的逐只对位。只为画面和落点附近的条目创建盒子 */
export function createBoxRack(deps: BoxRackDeps) {
  const { scene, pieces, renderer, motion, gate, weathering } = deps;
  const slots = new Map<number, Slot>();
  // 更换条目后正在离开的盒子，以及它们在当前条目表中对应的序号
  const parting = new Map<Slot, number>();
  // 更换条目后画面内新出现的序号，以及是否落入。创建这些盒子时播放进场
  const arrivals = new Map<number, boolean>();
  // 空出的盒体，由接下来创建的盒子转用
  const spare: JewelCase[] = [];

  function release(slot: Slot) {
    slot.art.dispose();
    if (slot.box.reuse && deps.reusable(slot)) spare.push(slot.box);
    else slot.box.dispose();
  }
  function disposeSpare() {
    for (const box of spare.splice(0)) box.dispose();
  }

  /** 只复用网格和材质，动效与异步印刷都归各自的专辑 */
  function addBox(index: number, entry: SceneBox) {
    const { flat, tray } = motion.formation;
    const reused = spare.pop();
    const box =
      reused ??
      (flat
        ? createFlatCard(entry.hue, renderer)
        : createJewelCase(pieces, entry.hue, tray, renderer));
    if (reused) {
      reused.reuse?.(entry.hue);
      reused.setTray(tray);
    } else scene.add(box.group);
    box.setPapers(deps.papers());
    box.group.visible = false;
    const moves = newBoxMotion();
    const pulled = arrivals.get(index);
    if (pulled !== undefined)
      motion.arrive(moves, pulled ? [...arrivals.keys()].indexOf(index) : 0, pulled);
    slots.set(index, {
      box,
      motion: moves,
      art: createCaseArt(
        box,
        renderer,
        gate,
        deps.hostArt,
        weathering,
        flat ? { coverSize: deps.coverSize } : null,
      ),
      key: entry.key,
      id: entry.id,
      shown: false,
      whole: 0,
      sharp: 1,
      lifted: 0,
      spin: 0,
    });
  }

  return {
    /** 当前条目表中已创建的盒子，按序号查找 */
    slots: slots as ReadonlyMap<number, Slot>,
    /** 需要摆放和绘制的盒子与它们的序号。正在离开的 `gone` 为 true，不对应当前条目表中的条目 */
    placed(): { readonly index: number; readonly slot: Slot; readonly gone: boolean }[] {
      return [
        ...[...slots].map(([index, slot]) => ({ index, slot, gone: false })),
        ...[...parting].map(([slot, index]) => ({ index, slot, gone: true })),
      ];
    },
    /** 释放已离开画面的盒子 */
    retire(slot: Slot) {
      if (parting.delete(slot)) release(slot);
    },
    /**
     * 更换条目后逐只对位，规则见 `planMoves`。继续使用的盒子滑到新位置，次序改变的先抽出再落入，其余的离开。两张表没有相同的盒子时，
     * 新选中的盒子从后一级滑到中间。未在场或减弱动态效果时直接到位。返回整串盒子平移的只数
     */
    realign(before: CaseTable, next: CaseTable, selected: number): number {
      const live = motion.phase === 'on' && !gate.reduced;
      const { rest, formation } = motion;
      const count = next.entries.length;
      const shift =
        caseShift(before, next, rest, selected) ?? (live && count ? selected - 1 - rest : 0);
      const at = (motion.phase === 'off' ? rest : motion.position) + shift;
      const reach = reachOf(formation);
      const { ahead, past } = formation.view;
      const plan = planMoves(
        [...slots].map(([index, { key, id }]) => ({ index, key, id })),
        before.entries.length,
        { count, at: next.at, atId: next.atId },
        shift,
        rest,
        { first: Math.min(at, selected) - reach, last: Math.max(at, selected) + reach },
        { first: Math.ceil(at - past), last: Math.floor(at + ahead) },
      );
      motion.shift(shift, count);
      gate.shift(shift);
      const built = new Map(slots);
      slots.clear();
      const crossed = [...plan.crossings.keys()];
      for (const { from, to, slip } of plan.moves) {
        const slot = built.get(from);
        if (!slot) continue;
        slots.set(to, slot);
        if (!live) continue;
        const { move } = slot.motion;
        const pulled = plan.crossings.get(to);
        if (pulled !== undefined && !slot.shown) {
          // 原位置不在画面内，直接从新位置进场
          Object.assign(move.slip, { x: 0, v: 0 });
          motion.arrive(slot.motion, crossed.indexOf(to), pulled);
          continue;
        }
        move.slip.x += slip;
        if (pulled !== undefined) motion.relocate(slot.motion, crossed.indexOf(to), pulled);
      }
      arrivals.clear();
      if (live && !motion.flying)
        for (const [index, pulled] of plan.arrivals) arrivals.set(index, pulled);
      // 离开途中又回到表中的盒子：原位置附近的直接返回，换了位置的继续离开，再从新位置进场
      for (const [slot, index] of [...parting]) {
        const to = next.at(slot.key) ?? next.atId(slot.id);
        if (to === undefined || slots.has(to) || Math.abs(to - at) > reach) {
          parting.set(slot, index + shift);
          continue;
        }
        parting.delete(slot);
        arrivals.delete(to);
        slots.set(to, slot);
        const { move } = slot.motion;
        move.slip.x += index + shift - to;
        if (Math.abs(move.slip.x) > 0.5) motion.relocate(slot.motion, 0, move.pulled);
        else move.state = 'in';
      }
      for (const [index, pulled] of plan.leaves) {
        const slot = built.get(index);
        if (!slot) continue;
        if (live && slot.shown) {
          slot.motion.move.state = 'gone';
          slot.motion.move.pulled = pulled;
          parting.set(slot, index + shift);
        } else release(slot);
      }
      return shift;
    },
    /** 按画面位置 `at` 创建与释放盒子。在边缘多保留一只，避免小幅折返时反复读图 */
    fit(entries: readonly SceneBox[], at: number, margin: number) {
      const windows = boxWindows(motion.formation, at, motion.rest, entries.length, margin);
      for (const [index, slot] of slots) {
        const keep = windows.some(({ first, last }) => index >= first - 1 && index <= last + 1);
        if (keep && same(slot, entries[index])) continue;
        slots.delete(index);
        release(slot);
      }
      for (const { first, last } of windows) {
        for (let index = first; index <= last; index++) {
          const entry = entries[index];
          if (!entry) continue;
          const slot = slots.get(index);
          if (slot) {
            slot.key = entry.key;
            slot.id = entry.id;
          } else addBox(index, entry);
        }
      }
      arrivals.clear();
      disposeSpare();
    },
    /** 释放全部盒子 */
    clear() {
      for (const slot of [...slots.values(), ...parting.keys()]) release(slot);
      slots.clear();
      parting.clear();
      disposeSpare();
    },
  };
}
