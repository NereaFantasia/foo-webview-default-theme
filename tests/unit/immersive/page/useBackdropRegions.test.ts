// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readBackdropRegions } from '../../../../src/immersive/page/useBackdropRegions.ts';
import type { BackdropRole } from '../../../../src/immersive/scene/backdropRegion.ts';

// 背景读到的区域：哪些元素算、同类的合并，以及歌词与列表的滚动量

let scene: HTMLElement;

function place(
  name: string,
  [x, y, width, height]: readonly [number, number, number, number],
  options: { readonly data?: Record<string, string>; readonly parent?: HTMLElement } = {},
): HTMLElement {
  const element = document.createElement('div');
  Object.assign(element.dataset, { sceneElement: name, ...options.data });
  element.checkVisibility = () => true;
  element.getBoundingClientRect = () => new DOMRect(x, y, width, height);
  Object.defineProperty(element, 'clientHeight', { value: height });
  (options.parent ?? scene).append(element);
  return element;
}
const region = (role: BackdropRole) => readBackdropRegions(scene).find((one) => one.role === role);

beforeEach(() => {
  vi.useFakeTimers();
  scene = document.createElement('div');
  scene.getBoundingClientRect = () => new DOMRect(10, 20, 1440, 810);
  document.body.replaceChildren(scene);
});

afterEach(() => void vi.useRealTimers());

describe('哪些元素算', () => {
  it('位置相对场景，几处按键合并为一块', () => {
    place('info', [110, 520, 400, 40]);
    place('transport', [150, 600, 300, 50]);
    expect(region('keys')).toMatchObject({ x: 100, y: 500, width: 400, height: 130 });
  });

  it('封面带投影时才算；满幅封面羽化时另算一种，带图的位置、羽化的边与暂停状态', () => {
    const cover = place('cover', [100, 100, 300, 300]);
    expect(region('cover')).toBeUndefined();
    cover.dataset['shadow'] = 'true';
    expect(region('cover')).toBeDefined();
    delete cover.dataset['shadow'];
    Object.assign(cover.dataset, { bleed: '-0.2 0 1.4 1', feather: 'right' });
    expect(region('cover')).toBeUndefined();
    expect(region('bleed')).toMatchObject({
      image: { x: -0.2, y: 0, width: 1.4, height: 1 },
      both: false,
      veiled: false,
    });
    Object.assign(cover.dataset, { feather: 'both', veil: 'enter' });
    expect(region('bleed')).toMatchObject({ both: true, veiled: true });
    cover.dataset['veil'] = 'leave';
    expect(region('bleed')?.veiled).toBe(false);
  });

  it('一次只显示一句的歌词：区域是这一句的外框，居中；没有显示时没有', () => {
    const element = place('focus-lyrics', [10, 20, 1440, 810]);
    const stage = document.createElement('div');
    element.append(stage);
    expect(region('line')).toBeUndefined();
    stage.dataset['focusBox'] = '800 200';
    expect(region('line')).toMatchObject({ x: 320, y: 305, width: 800, height: 200 });
    expect(region('lyrics')).toBeUndefined();
  });

  it('舞台上只有侧栏里的歌词与队列算', () => {
    const stage = document.createElement('div');
    stage.dataset['stage'] = 'coverflow';
    const side = document.createElement('div');
    side.dataset['jewelSide'] = 'true';
    stage.append(side);
    scene.append(stage);
    place('info', [110, 520, 400, 40], { parent: stage });
    place('queue', [700, 100, 400, 600], { parent: side });
    expect(readBackdropRegions(scene).map(({ role }) => role)).toEqual(['list']);
  });

  it('不可见、没有尺寸、位于舞台面板上的元素不算', () => {
    const stage = document.createElement('div');
    stage.dataset['stage'] = '';
    scene.append(stage);
    place('queue', [700, 100, 400, 600], { parent: stage });
    place('history', [700, 100, 0, 0]);
    place('lyrics', [700, 100, 600, 600]).checkVisibility = () => false;
    expect(readBackdropRegions(scene)).toEqual([]);
  });

  it('歌词载入后才有当前行', () => {
    const column = place('lyrics', [700, 100, 600, 600], { data: { lyricsStatus: 'loading' } });
    expect(region('lyrics')).toBeDefined();
    expect(region('line')).toBeUndefined();
    column.dataset['lyricsStatus'] = 'ready';
    expect(region('line')).toBeDefined();
  });
});

describe('跟随画面上的位置', () => {
  it('随元素移动，元素移除后为空', () => {
    const list = place('queue', [700, 100, 400, 600]);
    const live = region('list')?.live;
    list.getBoundingClientRect = () => new DOMRect(650, 100, 400, 600);
    expect(live?.()?.x).toBe(640);
    list.remove();
    expect(live?.()).toBeNull();
  });

  it('视图过渡期间元素已在终点，按快照的动画由原位置过去；动画尚未开始时留在原位置，取消后在终点', () => {
    const animations: { effect: { pseudoElement: string }; currentTime: number | null }[] = [];
    Reflect.set(document, 'getAnimations', () => animations);
    const keys = place('transport', [110, 600, 300, 50]);
    const live = region('keys')?.live;
    const at = () => live?.()?.x ?? 0;
    expect(at()).toBe(100);
    document.documentElement.dataset['sceneTransition'] = '';
    keys.getBoundingClientRect = () => new DOMRect(510, 600, 300, 50);
    expect(at()).toBe(100);
    const carrier = {
      effect: { pseudoElement: '::view-transition-group(scene-info)' },
      currentTime: 0 as number | null,
    };
    animations.push(carrier);
    expect(at()).toBe(100);
    const seen = [100, 250, 400, 500].map((time) => {
      carrier.currentTime = time;
      return at();
    });
    expect(seen[0]).toBeGreaterThan(110);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(seen[3]).toBe(500);
    carrier.currentTime = null;
    expect(at()).toBe(500);
    delete document.documentElement.dataset['sceneTransition'];
    expect(at()).toBe(500);
  });

  it('没有视图过渡时直接到位', () => {
    const keys = place('transport', [110, 600, 300, 50]);
    const live = region('keys')?.live;
    keys.getBoundingClientRect = () => new DOMRect(510, 600, 300, 50);
    expect(live?.()?.x).toBe(500);
  });
});

describe('按内容的长短', () => {
  /** 一列里的内容：`top` 是内容上沿，`rows` 是行数，每行 50 像素 */
  function fill(column: HTMLElement): (top: number, rows: number) => void {
    const cards = document.createElement('div');
    cards.dataset['queueCards'] = '';
    const list = document.createElement('div');
    list.setAttribute('role', 'listbox');
    cards.append(list);
    column.append(cards);
    return (top, rows) => {
      list.getBoundingClientRect = () => new DOMRect(700, top, 400, rows * 50);
      Object.defineProperty(list, 'offsetHeight', { configurable: true, value: rows * 50 });
    };
  }

  it('列表的下沿到最后一行，超出这一列时到列底，没有行时不算', () => {
    const show = fill(place('queue', [700, 100, 400, 600]));
    show(100, 3);
    expect(region('list')).toMatchObject({ y: 80, height: 150 });
    vi.advanceTimersByTime(5000);
    show(100, 40);
    region('list');
    vi.advanceTimersByTime(5000);
    expect(region('list')?.height).toBeCloseTo(600);
    show(100, 0);
    expect(region('list')).toBeUndefined();
  });

  it('增减行时逐渐过渡，滚动时直接跟随', () => {
    const show = fill(place('queue', [700, 100, 400, 600]));
    show(100, 10);
    const height = () => region('list')?.height ?? 0;
    expect(height()).toBe(500);
    show(100, 4);
    expect(height()).toBeCloseTo(500);
    vi.advanceTimersByTime(100);
    expect(height()).toBeGreaterThan(210);
    expect(height()).toBeLessThan(450);
    vi.advanceTimersByTime(3000);
    expect(height()).toBeCloseTo(200);
    show(60, 4);
    expect(height()).toBeCloseTo(160);
  });

  it('没有歌词持续一段时间后缩到提示文字，换曲时短暂没有歌词不缩小', () => {
    const column = place('lyrics', [700, 100, 600, 600], { data: { lyricsStatus: 'ready' } });
    const full = region('lyrics')?.height;
    expect(full).toBe(600);
    const empty = document.createElement('div');
    empty.dataset['lyricsEmpty'] = '';
    const message = document.createElement('p');
    message.getBoundingClientRect = () => new DOMRect(900, 390, 200, 20);
    empty.append(message);
    column.append(empty);
    column.dataset['lyricsStatus'] = 'loading';
    region('lyrics');
    vi.advanceTimersByTime(300);
    expect(region('lyrics')?.height).toBe(full);
    column.dataset['lyricsStatus'] = 'ready';
    expect(region('lyrics')?.height).toBe(full);
    column.dataset['lyricsStatus'] = 'missing';
    region('lyrics');
    vi.advanceTimersByTime(1000);
    region('lyrics');
    vi.advanceTimersByTime(3000);
    expect(region('lyrics')?.x).toBeCloseTo(890);
    expect(region('lyrics')?.height).toBeCloseTo(20);
  });
});

describe('滚动量', () => {
  function line(column: HTMLElement): (y: number) => void {
    const element = document.createElement('div');
    element.className = '_lyricLineWrapper_1';
    column.append(element);
    return (y) => {
      element.style.transform = `translateY(${y}px)`;
    };
  }

  it('歌词取栏内各行移动的平均，上移为正；栏外的行与换了内容的行不计', () => {
    const column = place('lyrics', [700, 100, 600, 600]);
    const [near, next, outside, reused] = [line(column), line(column), line(column), line(column)];
    near(300);
    next(380);
    outside(900);
    reused(590);
    const moved = region('lyrics')?.moved;
    expect(moved?.()).toBe(0);
    vi.advanceTimersByTime(2000);
    near(220);
    next(320);
    outside(700);
    reused(10);
    expect(moved?.()).toBe(70);
    expect(moved?.()).toBe(0);
  });

  it('整栏歌词换掉时，新歌词滑入到位的这段移动不计，之后照常', () => {
    const column = place('lyrics', [700, 100, 600, 600]);
    line(column)(300);
    const moved = region('lyrics')?.moved;
    moved?.();
    vi.advanceTimersByTime(2000);
    column.replaceChildren();
    const entering = line(column);
    entering(580);
    expect(moved?.()).toBe(0);
    vi.advanceTimersByTime(500);
    entering(400);
    expect(moved?.()).toBe(0);
    vi.advanceTimersByTime(2000);
    entering(330);
    expect(moved?.()).toBe(70);
  });

  it('列表取滚动位置的变化，重新读取区域后接着计', () => {
    const column = place('queue', [700, 100, 600, 600]);
    const scroller = document.createElement('div');
    column.append(scroller);
    const moved = region('list')?.moved;
    scroller.scrollTop = 120;
    expect(moved?.()).toBe(120);
    scroller.scrollTop = 100;
    expect(region('list')?.moved).toBe(moved);
    expect(moved?.()).toBe(-20);
  });
});

describe('正在拖动的行', () => {
  it('队列给出它相对场景的位置，没有拖动时为空；历史不能拖动排序，不提供', () => {
    const column = place('queue', [700, 100, 600, 600]);
    const dragged = region('list')?.dragged;
    expect(dragged?.()).toBeNull();
    const ghost = document.createElement('div');
    ghost.dataset['queueDragPreview'] = '';
    ghost.getBoundingClientRect = () => new DOMRect(710, 320, 580, 56);
    document.body.append(ghost);
    expect(dragged?.()).toEqual({ x: 700, y: 300, width: 580, height: 56 });
    ghost.remove();
    expect(dragged?.()).toBeNull();
    column.dataset['sceneElement'] = 'history';
    expect(region('list')?.dragged).toBeUndefined();
  });
});
