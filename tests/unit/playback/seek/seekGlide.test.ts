// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { createSeekGlide } from '../../../../src/playback/seek/seekGlide.ts';

/** 只记时间的动画：`tick` 推着在播的往前走，`cancel` 之后不再动 */
function setup(markup = '<i data-seek-fill></i><b data-seek-follow></b>') {
  const line = document.createElement('div');
  const playing = new Map<Element, { currentTime: number; cancel(): void }>();
  let started = 0;
  const show = (html: string) => {
    line.innerHTML = html;
    for (const part of line.children)
      Reflect.set(part, 'animate', () => {
        started += 1;
        const animation = { currentTime: 0, cancel: () => void playing.delete(part) };
        playing.set(part, animation);
        return animation;
      });
  };
  show(markup);
  return {
    glide: createSeekGlide(() => line),
    show,
    tick: (ms: number) => {
      for (const animation of playing.values()) animation.currentTime += ms;
    },
    times: () => [...playing.values()].map((animation) => animation.currentTime),
    started: () => started,
  };
}

describe('播放中匀速推进进度', () => {
  it('填充与标记从给定位置一起走，画面位置随动画时间变化', () => {
    const env = setup();
    expect(env.glide.shown()).toBeNull();
    expect(env.glide.run(200_000, 0.25)).toBe(true);
    expect(env.times()).toEqual([50_000, 50_000]);
    env.tick(10_000);
    expect(env.glide.shown()).toBeCloseTo(0.3);
  });

  it('几毫秒的抖动不对准，偏差过大才对准，且不重新起步', () => {
    const env = setup();
    env.glide.run(200_000, 0.25);
    env.tick(100);
    expect(env.glide.run(200_000, 50_120 / 200_000)).toBe(false);
    expect(env.times()).toEqual([50_100, 50_100]);
    expect(env.glide.run(200_000, 0.5)).toBe(true);
    expect(env.times()).toEqual([100_000, 100_000]);
    expect(env.started()).toBe(2);
  });

  it('时长变了从头起一段；停下后不留动画', () => {
    const env = setup();
    env.glide.run(200_000, 0.25);
    expect(env.glide.run(100_000, 0.5)).toBe(true);
    expect(env.times()).toEqual([50_000, 50_000]);
    env.glide.stop();
    expect(env.times()).toEqual([]);
    expect(env.glide.shown()).toBeNull();
  });

  it('推进途中标记出现或撤下，跟着加上或停掉', () => {
    const env = setup('<i data-seek-fill></i>');
    env.glide.run(200_000, 0.25);
    expect(env.times()).toHaveLength(1);
    env.show('<i data-seek-fill></i><b data-seek-follow></b>');
    expect(env.glide.run(200_000, 0.25)).toBe(true);
    expect(env.times()).toEqual([50_000, 50_000]);
  });
});
