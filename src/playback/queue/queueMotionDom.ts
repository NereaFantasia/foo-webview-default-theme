export interface QueueMotionItem {
  readonly key: string;
  readonly handle: string;
  readonly node: HTMLElement;
  readonly copy: HTMLElement;
  readonly rect: DOMRect;
  /** 在滚动区的可见范围里；按曲目认行时视口外已画出的行也量，只供补位 */
  readonly visible: boolean;
}

/** 行用队列的行键；节头卡（`data-queue-head`）加前缀，与行键分开 */
function motionKey(node: HTMLElement): string {
  if (node.dataset.queueHead) return `head:${node.dataset.queueHead}`;
  return node.dataset.queueRow ?? '';
}

/**
 * 只量实际可见节点；虚拟列表的预渲染缓冲不生成退场副本
 *
 * `byTrack` 为真时按曲目认行：键是句柄加它在这一批里自上而下第几次出现，不用带行号的行键。挪动、在前面插入或
 * 删掉行之后，同一首仍认得出，补位动画才接得上。视口外已画出的行也量（`visible` 为假），挪进挪出视口的行也有起止位置
 */
export function queueMotionItems(
  root: HTMLElement,
  selector: string,
  byTrack = false,
): Map<string, QueueMotionItem> {
  const found: QueueMotionItem[] = [];
  for (const node of root.querySelectorAll<HTMLElement>(selector)) {
    const rect = node.getBoundingClientRect();
    if (!rect.height || !rect.width || node.closest('[inert]')) continue;
    let top = 0;
    let bottom = window.innerHeight;
    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
      if (/auto|scroll|hidden/.test(getComputedStyle(parent).overflowY)) {
        const box = parent.getBoundingClientRect();
        top = Math.max(top, box.top);
        bottom = Math.min(bottom, box.bottom);
      }
    }
    const visible = rect.bottom > top && rect.top < bottom;
    if (!visible && !byTrack) continue;
    const key = motionKey(node);
    const copy = node.cloneNode(true);
    if (!(copy instanceof HTMLElement)) continue;
    const handle = node.dataset.trackHandle ?? '';
    found.push({ key, handle, node, copy, rect, visible });
  }
  if (!byTrack) return new Map(found.map((item) => [item.key, item]));
  const seen = new Map<string, number>();
  const items = new Map<string, QueueMotionItem>();
  for (const item of found.sort((a, b) => a.rect.top - b.rect.top)) {
    const nth = seen.get(item.handle) ?? 0;
    seen.set(item.handle, nth + 1);
    const key = `${item.handle}#${nth}`;
    items.set(key, { ...item, key });
  }
  return items;
}

/**
 * 副本只用于退场，去掉身份与可访问语义，不占焦点或响应命令。组首末行的圆角标记（`data-edge-*`）不是身份，
 * 留着：否则末行一开始退场，大圆角就掉回行的圆角
 */
export function queueMotionGhost(root: HTMLElement, item: QueueMotionItem): HTMLElement {
  const copy = item.copy;
  for (const element of [copy, ...copy.querySelectorAll('*')]) {
    for (const attr of [...element.attributes]) {
      if (
        attr.name === 'id' ||
        attr.name === 'role' ||
        (attr.name.startsWith('data-') && !attr.name.startsWith('data-edge-')) ||
        attr.name.startsWith('aria-')
      )
        element.removeAttribute(attr.name);
    }
  }
  copy.inert = true;
  copy.setAttribute('aria-hidden', 'true');
  copy.dataset.queueExit = '';
  const origin = root.getBoundingClientRect();
  Object.assign(copy.style, {
    position: 'absolute',
    top: `${item.rect.top - origin.top}px`,
    left: `${item.rect.left - origin.left}px`,
    width: `${item.rect.width}px`,
    height: `${item.rect.height}px`,
    margin: '0',
    pointerEvents: 'none',
    zIndex: '1',
  });
  const layer = document.createElement('div');
  layer.dataset.queueMotionLayer = '';
  Object.assign(layer.style, {
    position: 'absolute',
    inset: '0',
    overflow: 'clip',
    contain: 'strict',
    pointerEvents: 'none',
    zIndex: '1',
  });
  layer.append(copy);
  root.append(layer);
  return copy;
}

/** 裁切容器和副本一起释放，退场变换不进入主列表的滚动尺寸计算 */
export function removeQueueMotionGhost(node: HTMLElement) {
  if (node.parentElement?.hasAttribute('data-queue-motion-layer')) node.parentElement.remove();
  else node.remove();
}

/**
 * 拖动排序的空位写在那一段的列表上：`data-drop-gap` 是 `open`（拖动中）或 `held`（松手后等数据读回），`--drop-at`
 * 是落点前那一行的序号，这一行及之后的行下移一行（队列列表的样式）
 */
export function openDropGap(list: HTMLElement, at: number): void {
  list.dataset.dropGap = 'open';
  list.style.setProperty('--drop-at', String(at));
}

/** 空位在末行之后时在空位里画线：后面没有行让开，单看空位认不出落点 */
export function markDropEnd(list: HTMLElement, end: boolean): void {
  list.toggleAttribute('data-drop-end', end);
}

export function holdDropGap(list: HTMLElement): void {
  list.dataset.dropGap = 'held';
}

/** 撤掉空位，行按过渡回原位。给了 `only` 时只在空位还是这个状态时撤：数据已读回、又开始了新的拖动时不动 */
export function closeDropGap(list: HTMLElement, only?: 'held'): void {
  if (only && list.dataset.dropGap !== only) return;
  delete list.dataset.dropGap;
  list.removeAttribute('data-drop-end');
  list.style.removeProperty('--drop-at');
}

/** 数据读回时撤掉这一段留着的空位，不播过渡：行当场回到布局位置，补位从留着空位时量下的位置接着走 */
export function settleDropGap(root: HTMLElement, section: string): void {
  const list = root.querySelector<HTMLElement>(
    `[data-queue-section="${section}"] [data-drop-gap="held"]`,
  );
  if (!list) return;
  list.dataset.dropGap = 'settle';
  list.style.removeProperty('--drop-at');
  list.getBoundingClientRect();
  delete list.dataset.dropGap;
}
