import { createPresenceComponent } from '@fluentui/react-components';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useLightDismiss } from '../../nav/useLightDismiss.ts';
import { toDevicePixel } from '../../motion/steadyText.ts';
import { CURVE, PANE_DURATION_MS } from '../../motion/timing.ts';
import { usePresenceHold } from '../../motion/usePresenceHold.ts';
import { useViewSwitch } from '../../motion/useViewSwitch.ts';
import { SidePanel, SidePanelHost } from '../../kit/SidePanel.tsx';
import { useHoverPanel } from '../../kit/useHoverPanel.ts';
import {
  CONTENT_MIN,
  RIGHT_CARD_WIDTH,
  RIGHT_CARD_PAGES,
  type RightCardPage,
} from './rightCard.ts';
import { RightCard } from './RightCard.tsx';
import { RIGHT_CARD_KEY_ATTR, RightCardContext } from './rightCardContext.ts';
import styles from './RightCardDock.module.css';
import type { RightCardServices } from './rightCardServices.ts';
import { DROP_TARGET_ATTR, QUEUE_DROP } from '../../track/drop/dropTarget.ts';
import { useDragHover } from '../drag/useDragHover.ts';
import { GUTTER, RightCardSplitter } from './RightCardSplitter.tsx';

/**
 * 停靠时开合照 WinUI SplitView 的窗格（与内容并排）：版式第 0 帧就到终值，卡整张从窗口右边滑入滑出，与主视图的右缘
 * 同步（`usePaneShift`），收起播完才卸下。起点多移 16，让开卡两侧的间隔
 */
const DockMotion = createPresenceComponent(() => {
  const keyframes = [{ translate: 'calc(100% + 16px) 0' }, { translate: '0 0' }];
  const easing = CURVE.pointToPoint.timing;
  return {
    enter: { keyframes, duration: PANE_DURATION_MS.open, easing },
    exit: { keyframes: [...keyframes].reverse(), duration: PANE_DURATION_MS.close, easing },
  };
});

export interface RightCardDockProps {
  readonly services: RightCardServices;
  /** 内容卡顶部有导航行：浮层从它下面开始 */
  readonly navRow: boolean;
  /** 内容卡底部浮着胶囊：浮层的底边让出它 */
  readonly capsule: boolean;
  /** 窗口窄于 641：浮层铺满内容卡 */
  readonly compact: boolean;
  /** 窄窗左侧导航浮层，与右侧共用定位容器 */
  readonly startOverlay?: ReactNode;
  /** 内容卡 */
  readonly children: ReactNode;
}

/** 浮层用 Esc 收起时焦点回到开它的键上；键不在（窄窗收掉了）就交给内容卡 */
function returnFocus(page: string): void {
  const key = document.querySelector<HTMLElement>(`[${RIGHT_CARD_KEY_ATTR}="${page}"]`);
  key?.focus();
}

/**
 * 右侧卡与内容卡放在一起的那一层。宽窗里卡停靠在内容卡右边，中间是 8 的拖拽条；卡的宽度照存的，内容卡
 * 至少留 480，不够时卡让宽，最窄 280。窄窗里卡不占位，盖在内容卡右侧（≤ 640 时铺满），点外面、按 Esc 收起
 *
 * 停靠的卡收起时版式当场回到只有内容卡一列，卡还要播完收起：这期间它按收起前量下的宽度，从原位向右滑出，播完卸下
 */
export function RightCardDock({
  services,
  navRow,
  capsule,
  compact,
  startOverlay,
  children,
}: RightCardDockProps) {
  const { prefs, form, peeking, lent } = useAtomValueRawSync(services.card.view);
  // 收起那一程仍画收起前的内容，不闪出另一种
  const [drawnLent, setDrawnLent] = useState(lent);
  if (form !== 'none' && drawnLent !== lent) setDrawnLent(lent);
  const store = useStore();
  const dock = useRef<HTMLDivElement>(null);
  const docked = useRef<HTMLDivElement>(null);
  const hold = usePresenceHold(docked);
  useViewSwitch(docked, form === 'docked' ? (lent ? 'lent' : 'pages') : null);
  const panel = useRef<HTMLDivElement>(null);
  const hover = useHoverPanel({
    enabled: form === 'none' || peeking,
    open: peeking,
    trigger: `[${RIGHT_CARD_KEY_ATTR}]`,
    panel,
    onOpen: (trigger) => {
      const page = RIGHT_CARD_PAGES.find(
        (value) => value === trigger.getAttribute(RIGHT_CARD_KEY_ATTR),
      );
      if (page) services.card.peek(page);
    },
    onClose: () => services.card.close(),
  });
  // 拖着东西停在队列键上：卡关着时以浮层打开到队列页，停在别的页时先换到队列页，拖完换回来
  const pageBefore = useRef<RightCardPage | null>(null);
  useDragHover({
    isOpen: () => lent || (form !== 'none' && prefs.page === 'queue'),
    open() {
      if (form === 'none' || peeking) {
        services.card.peek('queue');
        return;
      }
      pageBefore.current = prefs.page;
      services.card.toggle('queue');
    },
    close() {
      const before = pageBefore.current;
      pageBefore.current = null;
      if (before) services.card.toggle(before);
      else services.card.close();
    },
    spotOf(target) {
      const element = target instanceof Element ? target : target.parentElement;
      if (element?.closest(`[${RIGHT_CARD_KEY_ATTR}][${DROP_TARGET_ATTR}="${QUEUE_DROP}"]`))
        return 'anchor';
      const inside = docked.current?.contains(target) || panel.current?.contains(target);
      return inside ? 'panel' : null;
    },
  });
  // 停靠时卡实际画出来的宽，收起那一程按它画
  const dockedWidth = useRef<number>(prefs.width);
  const markInside = useLightDismiss({
    id: 'rightCard.dismiss',
    open: form === 'overlay',
    panel,
    exempt: (target) => target.closest(`[${RIGHT_CARD_KEY_ATTR}]`) !== null,
    onDismiss: (escape) => {
      services.card.close();
      if (escape && !lent) returnFocus(prefs.page);
    },
  });
  useLayoutEffect(() => {
    if (form !== 'docked') return;
    // 只在离开停靠态时读一次。此时网格还没撤掉，能量到刚被窗口压窄、尚未通知尺寸的那一帧
    const { view } = services.card;
    return store.sub(view, () => {
      if (store.get(view).form !== 'docked' && docked.current) {
        dockedWidth.current = docked.current.getBoundingClientRect().width;
      }
    });
  }, [form, services.card, store]);
  const columns =
    form === 'docked'
      ? `minmax(0, 1fr) ${GUTTER}px clamp(${RIGHT_CARD_WIDTH.min}px, calc(100% - ${CONTENT_MIN + GUTTER}px), ${toDevicePixel(prefs.width)}px)`
      : undefined;
  const leaving = form !== 'docked';
  const style: CSSProperties & Record<'--device-pixel', string> = {
    '--device-pixel': `${1 / (window.devicePixelRatio || 1)}px`,
    gridTemplateColumns: columns,
  };
  return (
    <RightCardContext value={services}>
      <SidePanelHost ref={dock} compact={compact} className={styles.dock} style={style}>
        {children}
        {form === 'docked' && <RightCardSplitter dock={dock} />}
        <DockMotion visible={form === 'docked'} unmountOnExit {...hold}>
          <div
            ref={docked}
            className={styles.card}
            data-form="docked"
            data-card-page={drawnLent ? undefined : prefs.page}
            data-leaving={leaving || undefined}
            style={leaving ? { width: dockedWidth.current } : undefined}
          >
            <RightCard lent={drawnLent} />
          </div>
        </DockMotion>
        <SidePanel
          {...hover}
          ref={panel}
          side="end"
          open={form === 'overlay'}
          data-form="overlay"
          data-nav-row={navRow || undefined}
          data-capsule={capsule || undefined}
          data-compact={compact || undefined}
          onPointerDownCapture={markInside}
        >
          <RightCard lent={drawnLent} />
        </SidePanel>
        {startOverlay}
      </SidePanelHost>
    </RightCardContext>
  );
}
