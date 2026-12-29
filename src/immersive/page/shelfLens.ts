/** 放大中心和长尾的半宽，单位为 CSS 像素 */
export const LENS_RADIUS = 64;
const TAIL_RADIUS = 240;
const GAIN = 0.65;

const bell = (x: number) => (1 + Math.cos(Math.PI * x)) / 2;
// 从指针到刻度对放大增量积分，指针正下方不动，范围外的刻度等距让开
const integral = (x: number) => (x + Math.sin(Math.PI * x) / Math.PI) / 2;

interface Mark {
  readonly style: CSSStyleDeclaration;
  readonly at: number;
  distance: number | null;
}

/**
 * 时间轴的鱼眼。刻度位置相对起始边，范围为 0 到 1。指针移动只改变各件自己的样式，
 * 避免在轴上写入所有后代都要继承的坐标。停在长尾以外同一侧的刻度无需重算
 */
export function createShelfLens() {
  const marks = new Set<Mark>();
  let width = 0;
  let flow = 1;
  let tail = 0.15;
  let pointer = 0;
  let open = false;
  let reduced = false;

  function paint(mark: Mark) {
    const { style, at } = mark;
    if (!open || reduced) {
      if (mark.distance === null) return;
      mark.distance = null;
      style.removeProperty('--shift');
      style.removeProperty('--zoom');
      style.removeProperty('--bell');
      return;
    }
    const distance = Math.max(-TAIL_RADIUS, Math.min(TAIL_RADIUS, at * width - pointer));
    const before = mark.distance;
    if (distance === before) return;
    mark.distance = distance;
    const core = Math.max(-1, Math.min(1, distance / LENS_RADIUS));
    const wide = distance / TAIL_RADIUS;
    const peak = bell(core);
    const shift = GAIN * LENS_RADIUS * integral(core) + tail * TAIL_RADIUS * integral(wide);
    style.setProperty('--shift', `${(flow * shift).toFixed(4)}px`);
    style.setProperty('--zoom', (1 + GAIN * peak + tail * bell(wide)).toFixed(6));
    // 长尾只改变间距与大小，短刻度在中心区域才提亮
    if (peak > 0) style.setProperty('--bell', peak.toFixed(6));
    else if (before === null || Math.abs(before) < LENS_RADIUS) style.removeProperty('--bell');
  }

  return {
    attach(element: HTMLElement, at: number) {
      const mark: Mark = { style: element.style, at, distance: null };
      marks.add(mark);
      paint(mark);
      return () => {
        marks.delete(mark);
      };
    },
    configure(size: number, mirror: boolean, narrow: boolean, reduce: boolean) {
      width = size;
      flow = mirror ? -1 : 1;
      // 窄窗两侧只剩 32 像素，将最大让位从 38.8 收到 28 像素
      tail = narrow ? 0.06 : 0.15;
      reduced = reduce;
      for (const mark of marks) {
        if (open && !reduced) mark.distance = null;
        paint(mark);
      }
    },
    point(along: number) {
      if (pointer === along) return;
      pointer = along;
      if (open && !reduced) marks.forEach(paint);
    },
    magnify(on: boolean) {
      if (open === on) return;
      open = on;
      marks.forEach(paint);
    },
  };
}
