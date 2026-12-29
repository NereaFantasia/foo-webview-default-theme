// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSidePose, type SidePose } from '../../../../src/immersive/page/jewelSidePose.ts';

// 侧栏面板的姿态：倾斜的方向、滑出时的显现、跟随指针与拖动时转正

let stage: HTMLElement;
let panel: HTMLElement;
let row: HTMLElement;
let pose: SidePose;
let stop: () => void;

/** 面板绕竖轴的转角，度 */
const yaw = (): number => Number(/rotateY\((-?[\d.e-]+)deg\)/.exec(panel.style.transform)?.[1]);
const content = (): HTMLElement => panel.lastElementChild as HTMLElement;

function point(target: Element, x: number, y: number): void {
  target.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: x, clientY: y }));
}

beforeEach(() => {
  vi.useFakeTimers();
  stage = document.createElement('div');
  panel = document.createElement('div');
  row = document.createElement('div');
  const haze = document.createElement('div');
  haze.append(document.createElement('div'));
  const body = document.createElement('div');
  body.append(row);
  panel.append(haze, body);
  stage.append(panel);
  document.body.replaceChildren(stage);
  pose = createSidePose();
  pose.attachHaze(haze);
  pose.attach(panel);
  pose.setShown(1);
  stop = pose.watch(stage);
});

afterEach(() => {
  stop();
  vi.useRealTimers();
});

describe('倾斜与滑出', () => {
  it('在右边时内侧退远，在左边时方向相反；不倾斜时正对屏幕', () => {
    expect(yaw()).toBeLessThan(0);
    const right = yaw();
    pose.setShown(-1);
    expect(yaw()).toBeCloseTo(-right, 5);
    pose.configure({ tilted: false, reduced: false });
    expect(yaw()).toBeCloseTo(0, 5);
  });

  it('滑出途中转角更大、内容半透明，到位后不留不透明度', () => {
    const rest = Math.abs(yaw());
    pose.setShown(0.3);
    expect(Math.abs(yaw())).toBeGreaterThan(rest);
    expect(Number(content().style.opacity)).toBeLessThan(1);
    // 面板自己半透明时，里面的背景模糊会失效
    expect(panel.style.opacity).toBe('');
    pose.setShown(1);
    expect(content().style.opacity).toBe('');
  });

  it('歌词本取出时淡出并且点不到，放回后复原', () => {
    pose.setVeil(1);
    expect(content().style.opacity).toBe('0');
    expect(panel.inert).toBe(true);
    pose.setVeil(0);
    expect(content().style.opacity).toBe('');
    expect(panel.inert).toBe(false);
  });
});

describe('指针与拖动', () => {
  it('随舞台上的指针转动，指针进入面板后停住', () => {
    const rest = yaw();
    point(stage, 0, 0);
    vi.advanceTimersByTime(3000);
    const followed = yaw();
    expect(followed).not.toBeCloseTo(rest, 1);
    point(row, window.innerWidth, window.innerHeight);
    vi.advanceTimersByTime(3000);
    expect(yaw()).toBeCloseTo(followed, 1);
  });

  it('减弱动态效果时不跟随指针', () => {
    pose.configure({ tilted: true, reduced: true });
    vi.advanceTimersByTime(100);
    const rest = yaw();
    point(stage, 0, 0);
    vi.advanceTimersByTime(3000);
    expect(yaw()).toBe(rest);
  });

  it('拖动排序时转正，松手后转回', () => {
    const rest = yaw();
    const preview = document.createElement('div');
    preview.dataset['queueDragPreview'] = '';
    document.body.append(preview);
    point(row, 10, 10);
    vi.advanceTimersByTime(2000);
    expect(yaw()).toBeCloseTo(0, 1);
    preview.remove();
    row.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
    vi.advanceTimersByTime(2000);
    expect(yaw()).toBeCloseTo(rest, 1);
  });

  it('从别处拖到面板上时转正，拖回舞台时转回', () => {
    const rest = yaw();
    row.dispatchEvent(new MouseEvent('dragover', { bubbles: true }));
    vi.advanceTimersByTime(2000);
    expect(yaw()).toBeCloseTo(0, 1);
    stage.dispatchEvent(new MouseEvent('dragover', { bubbles: true }));
    vi.advanceTimersByTime(2000);
    expect(yaw()).toBeCloseTo(rest, 1);
  });
});
