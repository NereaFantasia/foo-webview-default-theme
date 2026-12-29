import { defineLocalPref, storedRecord } from '../kit/localPref.ts';

/** 工具条离画面边缘的空隙，CSS 像素，与画面上其他控件的边距一致 */
export const TOOLBAR_MARGIN = 16;
/** 拖到离边缘不到这么远时吸到边上，CSS 像素 */
export const TOOLBAR_SNAP = 24;
/** 用方向键挪一下的距离，CSS 像素；比吸附距离大，吸在边上时按一下就能挪开 */
export const TOOLBAR_STEP = 32;

/**
 * 工具条在画面里放在哪、怎么排。`x`、`y` 是左上角在可移动范围里的比例：横向 0 靠左、1 靠右，纵向 0 靠上、1 靠下。
 * 按比例存，画面变大变小后仍落在对应的地方，吸在边上的仍在边上
 */
export interface ToolbarPlace {
  readonly x: number;
  readonly y: number;
  readonly vertical: boolean;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface Point {
  readonly left: number;
  readonly top: number;
}

/** 缺省横排在画面右下角 */
export const DEFAULT_TOOLBAR_PLACE: ToolbarPlace = { x: 1, y: 1, vertical: false };

const unit = (value: unknown): value is number =>
  typeof value === 'number' && value >= 0 && value <= 1;

export const toolbarPref = defineLocalPref<ToolbarPlace>({
  key: 'default-theme.video.toolbar.v1',
  fallback: DEFAULT_TOOLBAR_PLACE,
  parse(raw) {
    const { x, y, vertical } = storedRecord(raw);
    return unit(x) && unit(y) && typeof vertical === 'boolean' ? { x, y, vertical } : undefined;
  },
  format: (place) => JSON.stringify(place),
});

/** 竖排时宽高对调：键排成一列，内边距四周一样 */
export function barSize(horizontal: Size, vertical: boolean): Size {
  return vertical ? { width: horizontal.height, height: horizontal.width } : horizontal;
}

const span = (area: number, size: number) => Math.max(0, area - size - 2 * TOOLBAR_MARGIN);

/** 比例换成左上角在画面里的位置 */
export function placeToPoint(place: ToolbarPlace, area: Size, horizontal: Size): Point {
  const bar = barSize(horizontal, place.vertical);
  return {
    left: TOOLBAR_MARGIN + place.x * span(area.width, bar.width),
    top: TOOLBAR_MARGIN + place.y * span(area.height, bar.height),
  };
}

/** 一条轴上的位置换成比例：夹在范围里，离两头不到 `TOOLBAR_SNAP` 的吸到头上 */
function axis(at: number, room: number): number {
  const offset = at - TOOLBAR_MARGIN;
  if (room === 0 || offset < TOOLBAR_SNAP) return 0;
  if (room - offset < TOOLBAR_SNAP) return 1;
  return offset / room;
}

/** 吸在左边或右边、又没吸在上下两边时竖排 */
function verticalAt(x: number, y: number): boolean {
  return (x === 0 || x === 1) && y !== 0 && y !== 1;
}

/** 手柄中心在工具条里的位置：横排在左端，竖排在顶端，离那一端 `handle` */
function handleIn(bar: Size, vertical: boolean, handle: number): Point {
  return vertical ? { left: bar.width / 2, top: handle } : { left: handle, top: bar.height / 2 };
}

/** 手柄中心在画面里的位置 */
export function handleAt(place: ToolbarPlace, area: Size, horizontal: Size, handle: number): Point {
  const corner = placeToPoint(place, area, horizontal);
  const inside = handleIn(barSize(horizontal, place.vertical), place.vertical, handle);
  return { left: corner.left + inside.left, top: corner.top + inside.top };
}

/**
 * 手柄中心挪到 `anchor` 时工具条的位置与排法。吸在左右两侧（不在上下两边）时竖排，其余横排。
 * 先按现在的排法放，与位置对得上就不改；对不上时按另一种排法的尺寸、以手柄为锚再放一次，手柄不跳。
 * 两种都对不上（如竖排太长、一靠侧边就吸到上下边）时保持现在的排法，拖过这一带不来回切换
 */
export function moveHandle(
  current: ToolbarPlace,
  anchor: Point,
  area: Size,
  horizontal: Size,
  handle: number,
): ToolbarPlace {
  const at = (vertical: boolean) => {
    const bar = barSize(horizontal, vertical);
    const inside = handleIn(bar, vertical, handle);
    return {
      x: axis(anchor.left - inside.left, span(area.width, bar.width)),
      y: axis(anchor.top - inside.top, span(area.height, bar.height)),
    };
  };
  for (const vertical of [current.vertical, !current.vertical]) {
    const spot = at(vertical);
    if (verticalAt(spot.x, spot.y) === vertical) return { ...spot, vertical };
  }
  return { ...at(current.vertical), vertical: current.vertical };
}

/** 工具条贴着的那条边：横排吸在上边或下边时字幕要避开；竖排或不贴边时为 null */
export function toolbarEdge(place: ToolbarPlace): 'top' | 'bottom' | null {
  if (place.vertical) return null;
  return place.y === 1 ? 'bottom' : place.y === 0 ? 'top' : null;
}
