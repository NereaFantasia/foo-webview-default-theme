import { useAtomValueRawSync } from 'jotai/react';
import type { RefObject } from 'react';
import { useService } from '../../kit/useService.ts';
import { autoplaySplitAtom } from '../autoplayTail.ts';
import { useQueueRowHeight } from './queueRowHeight.ts';
import { queueKey } from './queueServices.ts';
import { upListAtom } from './upNext.ts';
import { sequenceRows, upNextEditable, type SequenceRow } from './upNextEdits.ts';
import { useQueueDrag } from './useQueueDrag.ts';
import type { QueueList } from './useQueueList.ts';

/**
 * 「接下来」的编辑：Delete 移除、上移下移、拖动调顺序，改的是播放序列，撤销与插播队列那一段共用。作用于「接下来」里
 * 选中的几行（含还没读到的），动手时现读。「接下来」不来自播放序列时不可改：行拖不动，按下松开按单击处理
 */
export function useUpNextEdit(
  list: QueueList,
  element: RefObject<HTMLElement | null>,
  perform: (command: () => Promise<boolean>) => void,
) {
  const { actions, deps } = useService(queueKey);
  const rowHeight = useQueueRowHeight();
  const upNext = useAtomValueRawSync(upListAtom);
  const editable = upNextEditable(upNext, deps.libraryList);
  const guid = upNext.list?.guid ?? '';
  // 「接下来」第一行的行号：这一段只列这一轮还剩的曲目，每一行的行号减偏移都是它
  const first = upNext.rows[0];
  const floor = first ? first.row - first.offset : 0;
  const edit = (run: (rows: SequenceRow[]) => Promise<boolean>) => {
    const done = (async () => {
      const rows = await list.upNextTargets();
      if (rows === null) return false;
      return rows.length === 0 || run(sequenceRows(rows));
    })();
    perform(() => done);
    return done;
  };
  const { drag, onPointerDown } = useQueueDrag({
    list: element,
    rows: list.upNext,
    count: upNext.total,
    rowHeight,
    splitAt: useAtomValueRawSync(autoplaySplitAtom),
    indexOf: (key) => {
      const row = list.rowOf(key);
      return row ? row.number - list.queued.length - 1 : -1;
    },
    lift: (key) => {
      const row = editable ? list.rowOf(key) : undefined;
      if (!row) return null;
      if (!list.isSelected(row)) {
        list.activate(key, { ctrl: false, shift: false });
        return [row];
      }
      // 选中里还没读到的行松手时一并现读挪走；副本与原位变淡只画读到的这几行
      return list.upNext.filter((item) => list.isSelected(item));
    },
    drop: (_, at) =>
      edit((rows) => actions.moveUpNext(guid, rows, at >= upNext.total ? null : floor + at)),
    click: (key, event) =>
      list.activate(key, { ctrl: event.ctrlKey || event.metaKey, shift: event.shiftKey }),
  });
  return {
    editable,
    drag,
    onPointerDown,
    keys: editable
      ? {
          remove: () => void edit((rows) => actions.removeUpNext(guid, rows)),
          shift: (delta: -1 | 1) =>
            void edit((rows) => actions.shiftUpNext(guid, rows, delta, floor)),
        }
      : undefined,
  };
}
