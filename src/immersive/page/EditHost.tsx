import { useAtomValueRawSync, useStore } from 'jotai/react';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { usePresence } from '../../kit/usePresence.ts';
import { reducedMotionAtom } from '../../motion/reducedMotion.ts';
import { DURATION_MS } from '../../motion/timing.ts';
import { useControlSlots } from '../scene/sceneContext.ts';
import { EditPanel, type EditPage } from './EditPanel.tsx';
import {
  cancelEdit,
  editOpenAtom,
  editPageAtom,
  finishEdit,
  type SwitchPreset,
} from './editSession.ts';

/** 画面上那一层（拦截、描框、能拖的线）要的东西 */
export interface EditLayerProps {
  readonly pages: readonly EditPage[];
  /** 停在哪个内页；首层时为 null */
  readonly current: EditPage | null;
  /** 拖线开始与结束时叫：拖动时面板整块让位 */
  readonly onDragging: (dragging: boolean) => void;
  /** 面板里正按住滑块：描框与能拖的线都藏起，画面上只剩那一行 */
  readonly quiet: boolean;
  readonly leaving: boolean;
}

/** 画面上那一层淡出的时长 */
const LEAVE_MS = DURATION_MS.fast;

/**
 * 一个场景的设置编辑：面板经控制层的 `edit` 挂载点放到最上层，画面上那一层由场景给（`layer`）
 *
 * 首层与内页由场景按自己的状态给出；停留的内页不在表里时（换了布局）回首层。「取消」经 `switchPreset`
 * 写回预设，场景给了就带场景过渡
 */
export function EditHost({
  home,
  pages,
  switchPreset,
  layer,
}: {
  readonly home: ReactNode;
  readonly pages: readonly EditPage[];
  readonly switchPreset?: SwitchPreset;
  readonly layer?: (props: EditLayerProps) => ReactNode;
}) {
  const store = useStore();
  const open = useAtomValueRawSync(editOpenAtom);
  const stored = useAtomValueRawSync(editPageAtom);
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const presence = usePresence(open, reduced ? 0 : LEAVE_MS);
  const slots = useControlSlots();
  const [dragging, setDragging] = useState(false);
  const [holding, setHolding] = useState(false);
  // 拖线、按住滑块的途中按 Esc 退出编辑，放手的那一下不会再来，两个标记没人放下：退出时清掉，下次进来照常
  if (!open && (dragging || holding)) {
    setDragging(false);
    setHolding(false);
  }
  useFocusHandoff(open);
  const current = pages.find((page) => page.id === stored) ?? null;
  const panel = (
    <EditPanel
      open={open}
      home={home}
      page={current}
      yielded={dragging}
      onHolding={setHolding}
      onCancel={() => cancelEdit(store, switchPreset)}
      onDone={() => finishEdit(store)}
    />
  );
  return (
    <>
      {presence.mounted &&
        layer?.({
          pages,
          current,
          onDragging: setDragging,
          quiet: holding,
          leaving: presence.phase === 'leave',
        })}
      {slots ? slots.edit && createPortal(panel, slots.edit) : panel}
    </>
  );
}

/**
 * 焦点交接：进入编辑时落到面板上（设置键随即藏起，焦点不能留在它上面），退出后回到视图的根元素，
 * 与刚进视图时一样：这时再按 Esc 就是离开视图，不会先被某颗键的提示收走
 *
 * 只在焦点此刻落在 body、视图根元素、设置键或面板里时才挪，用户已经把焦点放到别处（比如底下的页面）时不抢
 */
function useFocusHandoff(open: boolean) {
  const last = useRef(open);
  // 提交之后当场交接，不等下一帧：等一帧的空当里按下的 Esc 会落在已经藏起的设置键上
  useLayoutEffect(() => {
    if (last.current === open) return;
    last.current = open;
    const active = document.activeElement;
    const loose =
      active === null ||
      active === document.body ||
      active.matches('[data-immersive-view]') ||
      active.closest('[data-settings-key], [data-edit-panel]') !== null;
    if (!loose) return;
    document
      .querySelector<HTMLElement>(open ? '[data-edit-panel]' : '[data-immersive-view]')
      ?.focus({ preventScroll: true });
  }, [open]);
}
