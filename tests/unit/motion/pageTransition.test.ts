import { describe, expect, it } from 'vitest';
import {
  DRILL_BEHIND,
  DRILL_NEAR,
  ENTER_LAG_MS,
  pageTransition,
  REFRESH_DISTANCE_PX,
  VIEW_DISTANCE_PX,
  viewSwitch,
  type LayerMotion,
} from '../../../src/motion/pageTransition.ts';
import { REDUCED_MOTION_MS } from '../../../src/motion/timing.ts';

/** 一组动画里改 `property` 的那一段。 */
function track(motions: readonly LayerMotion[], property: 'opacity' | 'transform'): LayerMotion {
  const found = motions.find((item) => property in (item.keyframes[0] ?? {}));
  if (!found) throw new Error(`没有改 ${property} 的动画`);
  return found;
}

function edges(motion: LayerMotion): [unknown, unknown] {
  const first = motion.keyframes[0];
  const last = motion.keyframes[motion.keyframes.length - 1];
  const property = Object.keys(first ?? {})[0] ?? '';
  return [first?.[property], last?.[property]];
}

describe('pageTransition', () => {
  it('切侧边栏项：两页朝同一个方向移动，后退时反过来', () => {
    const forward = pageTransition('refresh', 'forward', false);
    const up = [`translateY(${REFRESH_DISTANCE_PX}px)`, 'none'];
    expect(edges(track(forward.enter, 'transform'))).toEqual(up);
    const above = ['none', `translateY(${-REFRESH_DISTANCE_PX / 2}px)`];
    expect(edges(track(forward.exit, 'transform'))).toEqual(above);

    const back = pageTransition('refresh', 'back', false);
    const down = [`translateY(${-REFRESH_DISTANCE_PX}px)`, 'none'];
    expect(edges(track(back.enter, 'transform'))).toEqual(down);
    const below = ['none', `translateY(${REFRESH_DISTANCE_PX / 2}px)`];
    expect(edges(track(back.exit, 'transform'))).toEqual(below);
    expect(track(back.enter, 'transform').options.duration).toBeLessThan(
      track(forward.enter, 'transform').options.duration,
    );
  });

  it('深入：新内容从近处落到原位，旧内容退到后面；后退两者对调', () => {
    const near = `scale(${DRILL_NEAR})`;
    const behind = `scale(${DRILL_BEHIND})`;
    const forward = pageTransition('drill', 'forward', false);
    expect(edges(track(forward.enter, 'transform'))).toEqual([near, 'none']);
    expect(edges(track(forward.exit, 'transform'))).toEqual(['none', behind]);

    const back = pageTransition('drill', 'back', false);
    expect(edges(track(back.enter, 'transform'))).toEqual([behind, 'none']);
    expect(edges(track(back.exit, 'transform'))).toEqual(['none', near]);
  });

  it('只有前进深入的新内容从比原大还大的样子缩回来，期间按键不建图层；别的切换不拆图层，免得停稳时跳一格', () => {
    const enlarged = (['refresh', 'drill'] as const).flatMap((kind) =>
      (['forward', 'back'] as const).map(
        (direction) => pageTransition(kind, direction, false).enlarged,
      ),
    );
    expect(enlarged).toEqual([false, false, true, false]);
  });

  it('新内容在旧内容淡完之前起步：晚于它，中间会露出一段空白', () => {
    for (const kind of ['refresh', 'drill'] as const) {
      const { enter, exit } = pageTransition(kind, 'forward', false);
      for (const item of enter) expect(item.options.delay).toBe(ENTER_LAG_MS);
      expect(ENTER_LAG_MS).toBeLessThan(track(exit, 'opacity').options.duration);
    }
  });

  it('页内换视图：新内容上移并淡入，不等待', () => {
    const legs = viewSwitch(false);
    expect(edges(track(legs, 'transform'))).toEqual([`translateY(${VIEW_DISTANCE_PX}px)`, 'none']);
    expect(edges(track(legs, 'opacity'))).toEqual([0, 1]);
    for (const item of legs) expect(item.options.delay).toBe(0);
  });

  it('进场的在等待期间停在起点、结束后回到样式本身，离场的停在终态等移走', () => {
    for (const kind of ['refresh', 'drill'] as const) {
      const { enter, exit } = pageTransition(kind, 'forward', false);
      expect(enter.every((item) => item.options.fill === 'backwards')).toBe(true);
      expect(exit.every((item) => item.options.fill === 'forwards')).toBe(true);
    }
  });

  it('只有前进深入时页头错开淡入：后退、切侧边栏项与减弱动效时整页一起出现', () => {
    expect(pageTransition('drill', 'forward', false).staged).toBe(true);
    expect(pageTransition('drill', 'back', false).staged).toBe(false);
    expect(pageTransition('refresh', 'forward', false).staged).toBe(false);
    expect(pageTransition('drill', 'forward', true).staged).toBe(false);
  });

  it('减弱动效时每一段都缩到 1 ms', () => {
    for (const kind of ['refresh', 'drill'] as const) {
      for (const direction of ['forward', 'back'] as const) {
        const { enter, exit } = pageTransition(kind, direction, true);
        for (const item of [...enter, ...exit]) {
          expect(item.options.duration).toBe(REDUCED_MOTION_MS);
          expect(item.options.delay ?? 0).toBe(0);
        }
      }
    }
  });
});
