import type { DragEvent } from 'react';
import { flushSync } from 'react-dom';
import type { DropsService } from './drops.ts';
import { DRAG_CARD_ATTR, DRAG_COVER_SIZE } from './TrackDragCard.tsx';
import type { TrackBatch } from './trackDrop.ts';

/** 拖动数据里总要有一种类型，宿主窗口才会把这次拖动派回页面。落点不读它，曲目由 `DropsService.begin` 登记 */
const TRACKS_TYPE = 'application/x-theme-tracks';

/** 小卡左上角相对指针的偏移，CSS 像素：落在右下方，不挡住指针所指的位置 */
const CARD_OFFSET = -12;

/** 从起拖元素里已经载入的图取封面，居中裁成正方形画到小卡上 */
function drawCover(card: Element, source: Element): void {
  const canvas = card.querySelector('canvas');
  const image = [...source.querySelectorAll('img')].find(
    (item) => item.complete && item.naturalWidth > 0,
  );
  const context = image && canvas?.getContext('2d');
  if (!canvas || !context) {
    if (canvas) canvas.hidden = true;
    return;
  }
  const side = Math.min(image.naturalWidth, image.naturalHeight);
  const size = Math.round(DRAG_COVER_SIZE * window.devicePixelRatio);
  canvas.width = size;
  canvas.height = size;
  context.imageSmoothingQuality = 'high';
  context.drawImage(
    image,
    (image.naturalWidth - side) / 2,
    (image.naturalHeight - side) / 2,
    side,
    side,
    0,
    0,
    size,
    size,
  );
}

/** 在 `dragstart` 里同步调用：拖起这批曲目，小卡跟着指针。`batch` 为 null 时取消这次拖动 */
export function beginTrackDrag(
  drops: Pick<DropsService, 'begin'>,
  event: DragEvent,
  batch: TrackBatch | null,
): void {
  if (!batch) {
    event.preventDefault();
    return;
  }
  const { dataTransfer, currentTarget } = event;
  dataTransfer.setData(TRACKS_TYPE, '1');
  // 宿主只认复制
  dataTransfer.effectAllowed = 'copy';
  // 小卡要在这个事件里就排好版，浏览器随后截图
  flushSync(() => drops.begin(batch));
  const card = document.querySelector(`[${DRAG_CARD_ATTR}]`);
  if (!card) return;
  drawCover(card, currentTarget);
  dataTransfer.setDragImage(card, CARD_OFFSET, CARD_OFFSET);
}
