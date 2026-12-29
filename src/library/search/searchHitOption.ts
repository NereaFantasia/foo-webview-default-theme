import type { MouseEvent, PointerEvent } from 'react';
import type { Modifiers } from '../../kit/keyedSelection.ts';
import type { TablePoint } from '../../table/tableItems.ts';
import type { SearchHit } from './searchQuery.ts';

export interface SearchHitOptionActions {
  /** 下拉里的行只带它：单击就开，不选中 */
  onOpen?(): void;
  onActivate?(hit: SearchHit, play: boolean): void;
  onSelect?(hit: SearchHit, modifiers: Modifiers): void;
  onMenu?(hit: SearchHit, at: TablePoint): void;
}

/**
 * 结果列表框里一项（行或图块）的指针处理：单击选中，专辑与艺人同时打开，曲目双击播放；带修饰键时只改选择。
 * 按下不抢焦点，焦点留在列表框上，由它管键盘
 */
export function searchHitOptionHandlers(hit: SearchHit, actions: SearchHitOptionActions) {
  const { onOpen, onActivate, onSelect, onMenu } = actions;
  return {
    onPointerDown(event: PointerEvent) {
      if (event.button === 0) event.preventDefault();
    },
    onClick(event: MouseEvent) {
      const ctrl = event.ctrlKey || event.metaKey;
      if (event.detail < 2) onSelect?.(hit, { ctrl, shift: event.shiftKey });
      // 连点的后几下不再开，第一下已经开了；修饰键留给多选
      if (event.detail > 1 || ctrl || event.shiftKey) return;
      if (onOpen) onOpen();
      else if (hit.kind !== 'track') onActivate?.(hit, false);
    },
    onDoubleClick(event: MouseEvent) {
      if (hit.kind === 'track' && !event.ctrlKey && !event.metaKey && !event.shiftKey)
        onActivate?.(hit, true);
    },
    onContextMenu(event: MouseEvent) {
      if (!onMenu) return;
      event.preventDefault();
      onMenu(hit, { x: event.clientX, y: event.clientY });
    },
  };
}
