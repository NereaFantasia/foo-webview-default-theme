import { describe, expect, it } from 'vitest';
import type { PrefStorage } from '../../../src/kit/localPref.ts';
import {
  DEFAULT_TOOLBAR_PLACE,
  TOOLBAR_MARGIN,
  TOOLBAR_SNAP,
  handleAt,
  moveHandle,
  placeToPoint,
  toolbarEdge,
  toolbarPref,
  type ToolbarPlace,
} from '../../../src/video/toolbarPlacement.ts';

const AREA = { width: 1000, height: 600 };
/** 横排时的尺寸；竖排宽高对调 */
const BAR = { width: 300, height: 40 };
/** 手柄中心离工具条起头那一端的距离 */
const HANDLE = 20;

const memory = (raw: string | null): PrefStorage => ({
  getItem: () => raw,
  setItem: () => {},
});

describe('视频工具条的位置', () => {
  it('按比例放在可移动范围里，画面变大变小后吸在边上的仍贴着边', () => {
    expect(placeToPoint(DEFAULT_TOOLBAR_PLACE, AREA, BAR)).toEqual({
      left: AREA.width - TOOLBAR_MARGIN - BAR.width,
      top: AREA.height - TOOLBAR_MARGIN - BAR.height,
    });
    const right: ToolbarPlace = { x: 1, y: 0.5, vertical: true };
    for (const area of [AREA, { width: 700, height: 400 }]) {
      const corner = placeToPoint(right, area, BAR);
      expect(corner.left).toBe(area.width - TOOLBAR_MARGIN - BAR.height);
      expect(corner.top).toBe(
        TOOLBAR_MARGIN + 0.5 * (area.height - BAR.width - 2 * TOOLBAR_MARGIN),
      );
    }
  });

  it('拖到中间不吸边、仍横排，手柄停在指针处；再换回比例不变', () => {
    const anchor = { left: 400, top: 300 };
    const moved = moveHandle(DEFAULT_TOOLBAR_PLACE, anchor, AREA, BAR, HANDLE);
    expect(moved.vertical).toBe(false);
    expect(handleAt(moved, AREA, BAR, HANDLE)).toEqual(anchor);
    expect(moveHandle(moved, anchor, AREA, BAR, HANDLE)).toEqual(moved);
  });

  it('离边不到吸附距离时吸到边上；拖出画面的夹回画面里', () => {
    const near = TOOLBAR_MARGIN + TOOLBAR_SNAP - 1;
    const top = moveHandle(
      DEFAULT_TOOLBAR_PLACE,
      { left: 400, top: near + BAR.height / 2 },
      AREA,
      BAR,
      HANDLE,
    );
    expect(top).toMatchObject({ y: 0, vertical: false });
    const outside = moveHandle(DEFAULT_TOOLBAR_PLACE, { left: 5000, top: 5000 }, AREA, BAR, HANDLE);
    expect(outside).toEqual({ x: 1, y: 1, vertical: false });
  });

  it('吸到左右两侧时改竖排，以手柄为锚不跳；离开两侧改回横排；角上仍横排', () => {
    const anchor = { left: TOOLBAR_MARGIN + 10, top: 200 };
    const left = moveHandle(DEFAULT_TOOLBAR_PLACE, anchor, AREA, BAR, HANDLE);
    expect(left).toMatchObject({ x: 0, vertical: true });
    const handle = handleAt(left, AREA, BAR, HANDLE);
    expect(handle.top).toBeCloseTo(anchor.top);
    expect(Math.abs(handle.left - anchor.left)).toBeLessThan(TOOLBAR_SNAP);

    const back = moveHandle(left, { left: 500, top: 300 }, AREA, BAR, HANDLE);
    expect(back.vertical).toBe(false);
    expect(handleAt(back, AREA, BAR, HANDLE)).toEqual({ left: 500, top: 300 });

    const corner = moveHandle(left, { left: 0, top: AREA.height }, AREA, BAR, HANDLE);
    expect(corner).toEqual({ x: 0, y: 1, vertical: false });
  });

  it('竖排太长、靠侧边就会吸到上下边的那一带，保持现在的排法，来回拖不闪', () => {
    const anchor = { left: TOOLBAR_MARGIN + 10, top: 300 };
    const once = moveHandle(DEFAULT_TOOLBAR_PLACE, anchor, AREA, BAR, HANDLE);
    expect(once.vertical).toBe(false);
    expect(moveHandle(once, anchor, AREA, BAR, HANDLE)).toEqual(once);
  });

  it('横排贴着上下边时字幕避开那条边，竖排或不贴边时不避', () => {
    expect(toolbarEdge(DEFAULT_TOOLBAR_PLACE)).toBe('bottom');
    expect(toolbarEdge({ x: 0.3, y: 0, vertical: false })).toBe('top');
    expect(toolbarEdge({ x: 0, y: 0.4, vertical: true })).toBeNull();
    expect(toolbarEdge({ x: 0.3, y: 0.4, vertical: false })).toBeNull();
  });

  it('记住的位置读回原样，认不出的按缺省', () => {
    const place = { x: 0, y: 0.25, vertical: true };
    expect(toolbarPref.read(memory(JSON.stringify(place)))).toEqual(place);
    for (const raw of ['', '{', '{"x":2,"y":0,"vertical":false}', '{"x":0,"y":0}', '[1,1]'])
      expect(toolbarPref.read(memory(raw))).toEqual(DEFAULT_TOOLBAR_PLACE);
  });
});
