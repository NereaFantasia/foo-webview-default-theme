import { Button, mergeClasses } from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { ArrowLeft20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import type { MessageKey } from '../../i18n/en.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { SurfacePresence } from '../../motion/SurfacePresence.tsx';
import { useIgnoreSecondClick } from '../../motion/Surfaces.tsx';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { PageSwap } from '../scene/PageSwap.tsx';
import { useRootRadius } from '../scene/useRootRadius.ts';
import styles from './EditPanel.module.css';
import { openEditPage } from './editSession.ts';

/** 编辑面板的一个内页，由首层里带箭头的一行进入 */
export interface EditPage {
  readonly id: string;
  readonly label: MessageKey;
  /** 元素根上 `data-edit-target` 的值，点画面上的那个元素进入这一页；没有对应的元素时不给 */
  readonly target?: string;
  readonly content: ReactNode;
  /** 标题行右端的「恢复默认」；没有可恢复的项时不给 */
  readonly reset?: ReactNode;
}

export interface EditPanelProps {
  readonly open: boolean;
  /** 首层的内容 */
  readonly home: ReactNode;
  /** 停在哪个内页；首层时为 null */
  readonly page: EditPage | null;
  /** 正在画面上拖线：整块让位 */
  readonly yielded?: boolean;
  /** 按住滑块、只留那一行的状态变了 */
  readonly onHolding?: (holding: boolean) => void;
  onCancel(): void;
  onDone(): void;
}

/** 按下滑块后挪动超过这么远（像素）才算拖动，点一下不让位 */
const DRAG_SLOP = 3;
/** 按住滑块这么久（毫秒）不动也算拖动 */
const HOLD_MS = 250;

/** 留下的那一行在面板里的位置，给它单独垫一块底 */
interface Held {
  readonly row: HTMLElement;
  readonly top: number;
  readonly height: number;
}

/**
 * 按住滑块拖动时只留那一行：指针在面板里的滑块上按下，挪动超过阈值或按住 250 ms 后开始，松开或取消时恢复
 *
 * 键盘调滑块、点开关与缩略图都不触发。行由 `data-setting-row` 标出，留下的那一行加上 `data-held`
 */
function useHeldRow(panel: RefObject<HTMLElement | null>) {
  const [held, setHeld] = useState<Held | null>(null);
  const cleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanup.current?.(), []);
  useEffect(() => {
    if (!held) return;
    held.row.toggleAttribute('data-held', true);
    return () => held.row.removeAttribute('data-held');
  }, [held]);
  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || !(event.target instanceof Element)) return;
    const row = event.target.closest<HTMLElement>('[data-setting-row]');
    if (!row || !event.target.closest('.fui-Slider')) return;
    cleanup.current?.();
    const { clientX: x, clientY: y, pointerId } = event;
    const doc = event.currentTarget.ownerDocument;
    const hold = () => {
      const box = panel.current?.getBoundingClientRect();
      const rect = row.getBoundingClientRect();
      if (box) setHeld({ row, top: rect.top - box.top, height: rect.height });
    };
    const timer = setTimeout(hold, HOLD_MS);
    const move = (next: globalThis.PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      if (Math.abs(next.clientX - x) > DRAG_SLOP || Math.abs(next.clientY - y) > DRAG_SLOP) {
        clearTimeout(timer);
        hold();
      }
    };
    const end = (next: globalThis.PointerEvent) => {
      if (next.pointerId === pointerId) cleanup.current?.();
    };
    doc.addEventListener('pointermove', move);
    doc.addEventListener('pointerup', end);
    doc.addEventListener('pointercancel', end);
    cleanup.current = () => {
      clearTimeout(timer);
      doc.removeEventListener('pointermove', move);
      doc.removeEventListener('pointerup', end);
      doc.removeEventListener('pointercancel', end);
      cleanup.current = null;
      setHeld(null);
    };
  };
  return { held, onPointerDown };
}

/**
 * 换页后焦点落到哪里：键盘换的页，进内页落到返回键，回首层落到刚才那一行；指针换的页落到面板自己，
 * 免得随后的空格去按返回键。焦点本来就在面板外面时不动它
 */
function usePageFocus(panel: RefObject<HTMLElement | null>, id: string | null) {
  const last = useRef(id);
  const keyboard = useRef(false);
  useLayoutEffect(() => {
    const from = last.current;
    if (from === id) return;
    last.current = id;
    const box = panel.current;
    const active = document.activeElement;
    if (!box || (active && active !== document.body && !box.contains(active))) return;
    const target = keyboard.current
      ? box.querySelector<HTMLElement>(id ? '[data-edit-back]' : `[data-edit-page="${from}"]`)
      : null;
    keyboard.current = false;
    (target ?? box).focus({ preventScroll: true });
  }, [panel, id]);
  return keyboard;
}

/**
 * 设置编辑的面板：停在右上，由设置键展开，关闭时缩回去。首层是布局与各项设置，带箭头的一行进入内页；
 * 「取消」「完成」固定在底部
 *
 * 底板、裁剪层与正文按菜单展开的约定标出（`motion/menuGrowth.ts`）。按住滑块拖动时，底板与其余各行让位，
 * 只留当前这一行，它换上同材质的一小块底；在画面上拖线时整块让位
 */
export function EditPanel({
  open,
  home,
  page,
  yielded = false,
  onHolding,
  onCancel,
  onDone,
}: EditPanelProps) {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const controls = useViewControlStyles();
  const panel = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const plate = useRootRadius('--scene-panel-radius');
  const { held, onPointerDown } = useHeldRow(panel);
  const holding = held !== null;
  useEffect(() => {
    onHolding?.(holding);
  }, [onHolding, holding]);
  useIgnoreSecondClick(open);
  const id = page?.id ?? null;
  const keyboard = usePageFocus(panel, id);
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [id]);
  return (
    <SurfacePresence
      kind="growth"
      source={() =>
        document.querySelector<HTMLElement>('[data-immersive-view] [data-settings-key]')
      }
      visible={open}
      unmountOnExit
    >
      <section
        ref={panel}
        className={styles.panel}
        tabIndex={-1}
        aria-label={t('immersive.settings')}
        data-edit-panel
        data-holding={holding || undefined}
        data-yielded={yielded || undefined}
        onPointerDownCapture={onPointerDown}
        onClickCapture={(event) => {
          keyboard.current = event.detail === 0;
        }}
      >
        <div
          ref={plate}
          className={styles.plate}
          data-menu-backplate
          data-menu-dressed
          aria-hidden
        />
        {held && (
          <div
            className={mergeClasses(styles.plate, styles.rowPlate)}
            style={{ top: held.top, height: held.height }}
            aria-hidden
          />
        )}
        <div className={styles.viewport} data-menu-viewport>
          <div className={styles.content} data-menu-content>
            {page && (
              <div className={styles.head}>
                <Tooltip content={t('context.back')} relationship="label">
                  <Button
                    appearance="subtle"
                    className={controls.icon}
                    icon={<ArrowLeft20Regular />}
                    data-edit-back
                    onClick={() => openEditPage(store, null)}
                  />
                </Tooltip>
                <h2 className={styles.title}>{t(page.label)}</h2>
                {page.reset}
              </div>
            )}
            <div ref={body} className={styles.body}>
              <PageSwap id={id ?? 'home'}>{page ? page.content : home}</PageSwap>
            </div>
            <div className={styles.foot}>
              <Button className={controls.field} onClick={onCancel} data-edit-cancel>
                {t('common.cancel')}
              </Button>
              <Button appearance="primary" onClick={onDone} data-edit-done>
                {t('immersive.edit.done')}
              </Button>
            </div>
          </div>
        </div>
      </section>
    </SurfacePresence>
  );
}
