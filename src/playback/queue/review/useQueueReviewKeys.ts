import { useEffect, useId, useLayoutEffect, useState, type RefObject } from 'react';
import type { Modifiers } from '../../../kit/keyedSelection.ts';
import type { KeyChord } from '../../../nav/commandRegistry.ts';
import { useCommand } from '../../../nav/useCommand.ts';
import type { RowPoint } from '../QueueRow.tsx';
import type { ReviewTrack } from './queueReviewModel.ts';

interface ReviewKeysOptions {
  readonly records: RefObject<HTMLElement | null>;
  readonly rows: readonly ReviewTrack[];
  /** 方向键落到这一行；修饰键的语义同单击 */
  activate(key: string, modifiers: Modifiers): void;
  selectAll(): void;
  scroll(index: number): void;
  play(key: string): void;
  menu(key: string, point: RowPoint): void;
  close(): void;
}

/** 播放历史只能浏览、选取与重播；移除、排序和队列撤销不会借用另一段的选择 */
export function useQueueReviewKeys(options: ReviewKeysOptions) {
  const scope = useId();
  const [requested, request] = useState<{ key: string; shift: boolean } | null>(null);
  const { records, rows } = options;
  useEffect(() => {
    const box = records.current;
    const cancel = () => request(null);
    box?.addEventListener('wheel', cancel, { passive: true });
    box?.addEventListener('pointerdown', cancel);
    return () => {
      box?.removeEventListener('wheel', cancel);
      box?.removeEventListener('pointerdown', cancel);
    };
  }, [records]);
  const inside = () => {
    const active = document.activeElement;
    return (
      active instanceof HTMLElement &&
      active.dataset.kind === 'review' &&
      (records.current?.contains(active) ?? false)
    );
  };
  const focused = () => {
    const element = document.activeElement?.closest<HTMLElement>('[data-queue-review-index]');
    const index = Number(element?.dataset.queueReviewIndex);
    const row = Number.isInteger(index) ? rows[index] : undefined;
    return row ? { row, index } : null;
  };
  useLayoutEffect(() => {
    if (requested === null) return;
    const { key, shift } = requested;
    const index = rows.findIndex((row) => row.key === key);
    if (index < 0 || records.current?.inert) {
      request(null);
      return;
    }
    options.scroll(index);
    const frame = requestAnimationFrame(() => {
      const element = records.current?.querySelector<HTMLElement>(
        `[data-queue-row="${CSS.escape(key)}"]`,
      );
      if (element) {
        options.activate(key, { ctrl: false, shift });
        element.focus({ preventScroll: true });
        request(null);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [requested, options, rows, records]);
  const step = (name: string, key: string, shift: boolean, pick: (index: number) => number) => ({
    id: `queue.review.${name}${shift ? '.extend' : ''}.${scope}`,
    layer: 'widget' as const,
    keys: [shift ? { key, shift } : { key }],
    enabled: inside,
    run: () => {
      const pending = rows.findIndex((row) => row.key === requested?.key);
      const from = pending >= 0 ? pending : (focused()?.index ?? 0);
      const row = rows[Math.max(0, Math.min(rows.length - 1, pick(from)))];
      request(row ? { key: row.key, shift } : null);
    },
  });
  const last = () => rows.length - 1;
  useCommand(step('up', 'ArrowUp', false, (index) => index - 1));
  useCommand(step('down', 'ArrowDown', false, (index) => index + 1));
  useCommand(step('first', 'Home', false, () => 0));
  useCommand(step('last', 'End', false, last));
  useCommand(step('up', 'ArrowUp', true, (index) => index - 1));
  useCommand(step('down', 'ArrowDown', true, (index) => index + 1));
  useCommand(step('first', 'Home', true, () => 0));
  useCommand(step('last', 'End', true, last));
  const command = (name: string, keys: readonly KeyChord[], run: () => void) => ({
    id: `queue.review.${name}.${scope}`,
    layer: 'widget' as const,
    keys,
    enabled: inside,
    run,
  });
  useCommand(command('all', [{ key: 'a', ctrl: true }], options.selectAll));
  useCommand(
    command('play', [{ key: 'Enter' }], () => {
      const item = focused();
      if (item) options.play(item.row.key);
    }),
  );
  useCommand(
    command('menu', [{ key: 'ContextMenu' }, { key: 'F10', shift: true }], () => {
      const item = focused();
      const box = document.activeElement?.getBoundingClientRect();
      if (item && box) options.menu(item.row.key, { x: box.left + box.width / 2, y: box.bottom });
    }),
  );
  useCommand(command('close', [{ key: 'ArrowLeft' }], options.close));
}
