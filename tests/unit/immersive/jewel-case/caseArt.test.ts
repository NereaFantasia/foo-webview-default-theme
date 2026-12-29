import { Texture } from 'three';
import { describe, expect, it } from 'vitest';
import { createArtGate } from '../../../../src/immersive/jewel-case/caseArt.ts';
import { createTexturePool, spineKey } from '../../../../src/immersive/jewel-case/caseTextures.ts';
import { NEUTRAL_PRINT } from '../../../../src/immersive/jewel-case/print/printColors.ts';
import { createChoreography } from '../../../../src/immersive/jewel-case/choreography.ts';
import { FLAT } from '../../../../src/immersive/jewel-case/flat.ts';
import { boxWindows, type Formation } from '../../../../src/immersive/jewel-case/formation.ts';
import { BOOKSHELF } from '../../../../src/immersive/jewel-case/shelf.ts';
import { STAIRCASE } from '../../../../src/immersive/jewel-case/stairs.ts';

function setup(formation: Formation) {
  const motion = createChoreography(formation);
  motion.setCount(100);
  motion.goTo(50);
  const gate = createArtGate(() => {});
  const frame = (now: number) => gate.beginFrame(motion, now);
  return { motion, gate, frame };
}

describe('CD 盒飞入期间的印刷与预取', () => {
  it.each([
    { name: '阶梯', formation: STAIRCASE },
    { name: '书架', formation: BOOKSHELF },
  ])('$name 首帧备齐入画的盒子，编译再久也不会把外围一起放进首帧', ({ formation }) => {
    const { motion, frame } = setup(formation);
    const range = (now: number) => boxWindows(formation, 50, 50, 100, frame(now));
    const first = [{ first: 50 - formation.view.past, last: 50 + formation.view.ahead }];
    expect(range(0)).toEqual(first);
    motion.enter();
    expect(range(2000)).toEqual(first);
    expect(range(2300)).toEqual(first);
    const midway = range(2620);
    expect(midway[0]?.first).toBeLessThan(50 - formation.view.past);
    expect(midway[0]?.first).toBeGreaterThan(50 - formation.view.past - formation.margin);
    expect(range(3200)).toEqual(boxWindows(formation, 50, 50, 100));
  });

  it('预绘前能排版，飞入时错开书脊上传、排版与封底绘制', () => {
    const { motion, gate, frame } = setup(BOOKSHELF);
    frame(0);
    expect(gate.takeSpine('upload')).toBe(false);
    expect(gate.takeSpine('layout')).toBe(true);
    motion.enter();
    frame(200);
    expect(gate.takeSpine('upload')).toBe(true);
    expect(gate.takeSpine('layout')).toBe(false);
    expect(gate.canPrintBack).toBe(false);
    frame(217);
    expect(gate.canPrintBack).toBe(true);
    expect(gate.takeSpine('layout')).toBe(true);
    expect(gate.takeSpine('upload')).toBe(false);
  });

  it('飞入中浏览或开盒，立即恢复整个预取范围', () => {
    for (const action of ['browse', 'open']) {
      const { motion, frame } = setup(STAIRCASE);
      motion.enter();
      expect(frame(0)).toBe(0);
      if (action === 'browse') motion.goTo(70);
      else motion.setOpen(true);
      expect(frame(20)).toBe(STAIRCASE.margin);
      motion.goTo(50);
      motion.setOpen(false);
      expect(frame(40)).toBe(STAIRCASE.margin);
    }
  });

  it('之前的曲目补到队首时，仍按原来的飞入进度预取', () => {
    const { motion, gate, frame } = setup(BOOKSHELF);
    motion.enter();
    frame(0);
    motion.shift(8, 108);
    gate.shift(8);
    expect(frame(100)).toBe(0);
    expect(frame(620)).toBe(2);
  });

  it('平面封面与减弱动效不等飞入结束就能读图', () => {
    const flat = setup(FLAT);
    flat.motion.enter();
    expect(flat.frame(0)).toBe(FLAT.margin);
    const { motion, gate, frame } = setup(BOOKSHELF);
    gate.reduced = true;
    motion.setReduced(true);
    motion.enter();
    expect(frame(0)).toBe(BOOKSHELF.margin);
    expect(gate.limited).toBe(false);
    gate.reduced = false;
    motion.setReduced(false);
    expect(frame(50)).toBe(BOOKSHELF.margin);
  });

  it('退场后重新飞入，从新落点重新安排外围盒子', () => {
    const { motion, frame } = setup(STAIRCASE);
    motion.enter();
    frame(0);
    expect(frame(1200)).toBe(STAIRCASE.margin);
    const duration = motion.leave();
    motion.begin(duration / 1000 + 0.01, new Map());
    motion.goTo(25);
    expect(frame(2000)).toBe(0);
    motion.enter();
    expect(frame(2500)).toBe(0);
    expect(frame(3700)).toBe(STAIRCASE.margin);
  });
});

describe('同一舞台上的静态贴图', () => {
  it('同名专辑换图或改尺寸时不能沿用原书脊，读到真实封面后也要替换素色纸', () => {
    const album = { title: '同一张专辑', artist: '同一位艺人' };
    const cover = { url: 'blob:front', side: 512, colors: NEUTRAL_PRINT };
    const key = spineKey(album, cover);
    expect(spineKey({ ...album }, { ...cover })).toBe(key);
    expect(spineKey(album, null)).not.toBe(key);
    expect(spineKey(album, { ...cover, url: 'blob:other' })).not.toBe(key);
    expect(spineKey(album, { ...cover, side: 256 })).not.toBe(key);
    expect(spineKey(album, { ...cover, colors: { ...NEUTRAL_PRINT, accent: 1 } })).not.toBe(key);
    expect(spineKey({ ...album, artist: '另一位艺人' }, cover)).not.toBe(key);
  });

  it('同图的盒子共用贴图，印刷尚未完成时即使盒子都已离场也保留原图', () => {
    const take = createTexturePool<Texture>();
    const original = new Texture();
    let disposed = false;
    original.addEventListener('dispose', () => {
      disposed = true;
    });
    const playing = take('A', () => original);
    const other = take('A', () => null);
    const printing = playing?.retain();
    expect(other?.value).toBe(original);
    playing?.release();
    playing?.release();
    expect(disposed).toBe(false);
    other?.release();
    expect(disposed).toBe(false);
    expect(printing?.value).toBe(original);
    printing?.release();
    expect(disposed).toBe(true);
    expect(take('A', () => null)).toBeNull();
  });

  it('首帧名额不足时下一帧可以申请，新舞台不会借到上一个上下文里的贴图', () => {
    const first = createTexturePool<Texture>();
    const next = createTexturePool<Texture>();
    expect(first('A', () => null)).toBeNull();
    const prior = first('A', () => new Texture());
    const current = next('A', () => new Texture());
    expect(prior?.value).toBeInstanceOf(Texture);
    expect(current?.value).not.toBe(prior?.value);
    prior?.release();
    const reused = next('A', () => null);
    expect(reused?.value).toBe(current?.value);
    reused?.release();
    current?.release();
  });
});
