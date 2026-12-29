import { makeStyles, tokens } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { useLayoutEffect, useRef } from 'react';
import { SidePanel } from '../../kit/SidePanel.tsx';
import { useHoverPanel } from '../../kit/useHoverPanel.ts';
import { Sidebar } from './Sidebar.tsx';
import { SIDEBAR_COMPANION_ATTR, SIDEBAR_KEY_ATTR } from '../../nav/sidebar/SidebarKey.tsx';
import { sidebarPrefsAtom } from '../../nav/sidebar/sidebarPrefs.ts';
import { sidebarViewAtom, sidebarViewKey } from '../../nav/sidebar/sidebarView.ts';
import { useLightDismiss } from '../../nav/useLightDismiss.ts';
import { useService } from '../../kit/useService.ts';
import { useDragHover } from '../drag/useDragHover.ts';

const useStyles = makeStyles({
  nav: { padding: tokens.spacingVerticalM },
});

function sidebarKey(): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[${SIDEBAR_KEY_ATTR}]`);
}

/**
 * 侧栏藏起来或窗口窄到不显示侧栏时，整张从左边滑入，与右侧浮层在同一内容区域定位，盖在内容上，不压暗
 * 极窄档占满两侧留白之间的空间，其余档用保存的展开宽度。点外面、按 Esc、去了别的地点都关；
 * 改名或新建进行中点外面不关，只让名字框失焦提交。点击打开时焦点进到浮层里，关掉时焦点还在浮层里就还给入口键
 *
 * 极窄档点击入口展开；其余档悬停入口预览，预览保持原焦点，点击入口后恢复停靠。拖着专辑或文件停在入口上时各档都预览
 */
export function SidebarOverlay() {
  const classes = useStyles();
  const { tier, overlay, peeking } = useAtomValueRawSync(sidebarViewAtom);
  const { width } = useAtomValueRawSync(sidebarPrefsAtom);
  const sidebarView = useService(sidebarViewKey);
  const panel = useRef<HTMLDivElement>(null);
  const editing = () =>
    (panel.current?.querySelector('[data-rename-input], [data-new-playlist-input]') ?? null) !==
    null;
  // 从侧边栏里弹出的下拉开着：指针与焦点都在它里面，预览不能收
  const companionOpen = () =>
    document.querySelector(`[${SIDEBAR_COMPANION_ATTR}]:not([inert])`) !== null;
  const hover = useHoverPanel({
    enabled: !overlay || peeking,
    open: peeking,
    trigger: `[${SIDEBAR_KEY_ATTR}]`,
    panel,
    held: () => editing() || companionOpen(),
    onOpen: () => sidebarView.peekOverlay(),
    onClose: () => sidebarView.closeOverlay(),
  });

  // 拖动期间没有指针事件，上面的悬停预览不会触发
  useDragHover({
    isOpen: () => overlay,
    open: () => sidebarView.peekOverlay(),
    close: () => sidebarView.closeOverlay(),
    spotOf(target) {
      const element = target instanceof Element ? target : target.parentElement;
      if (element?.closest(`[${SIDEBAR_KEY_ATTR}]`)) return 'anchor';
      return panel.current?.contains(target) ? 'panel' : null;
    },
  });

  const markInside = useLightDismiss({
    id: 'sidebar.overlay.dismiss',
    open: overlay,
    panel,
    exempt: (target) =>
      target.closest(`[${SIDEBAR_KEY_ATTR}], [${SIDEBAR_COMPANION_ATTR}]`) !== null,
    held: editing,
    onDismiss: () => sidebarView.closeOverlay(),
  });

  useLayoutEffect(() => {
    const element = panel.current;
    if (!element) return;
    if (overlay && !peeking) {
      const target =
        element.querySelector<HTMLElement>('[aria-current="page"]') ??
        element.querySelector<HTMLElement>('button:not([disabled]):not([aria-disabled="true"])');
      target?.focus();
    } else if (!overlay && element.contains(document.activeElement)) {
      sidebarKey()?.focus();
    }
  }, [overlay, peeking]);

  return (
    <SidePanel
      {...hover}
      ref={panel}
      side="start"
      open={overlay}
      style={tier === 'hidden' ? undefined : { width }}
      data-sidebar-overlay
      data-compact={tier === 'hidden' || undefined}
      onPointerDownCapture={markInside}
    >
      <Sidebar className={classes.nav} />
    </SidePanel>
  );
}
