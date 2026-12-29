import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { focusLost } from '../../kit/focusLost.ts';
import { finite } from '../../kit/jsonRead.ts';
import { recordOf } from '../../kit/localPref.ts';
import { createSnapshotSlot, type SnapshotSlot } from '../../nav/navHistory.ts';
import { usePageSnapshot } from '../../nav/usePageSnapshot.ts';
import { overviewColumns } from './HomeOverview.tsx';
import { quickColumns } from './HomeQuick.tsx';
import { railIndex, scrollRailTo } from './HomeRail.tsx';
import { trackColumns } from './HomeTrackRow.tsx';

// 首页与发现页共用：行宽，与后退、前进时恢复的滚动位置、各横排行的页数和焦点

export interface HomeSnapshot {
  /** 重听遗珠换到了第几首起的一批；发现页恒为 0 */
  readonly offset: number;
  readonly scroll: number;
  /** 各横排行翻到了第几张，按行的名字记 */
  readonly rails: Readonly<Record<string, number>>;
  readonly focus: {
    readonly section: string;
    readonly item?: string;
    readonly index: number;
  } | null;
}

function readFocus(value: unknown): HomeSnapshot['focus'] {
  if (value === null) return null;
  const { section, item, index } = recordOf(value);
  const at = finite(index);
  if (typeof section !== 'string' || at === undefined) return null;
  return { section, index: at, ...(typeof item === 'string' ? { item } : {}) };
}

/** `name` 是页面的名字，写进重启后要恢复的记录 */
export const createHomeSlot = (name: string) =>
  createSnapshotSlot<HomeSnapshot>({
    name,
    codec: {
      encode: (saved) => saved,
      decode(value) {
        const saved = recordOf(value);
        const offset = finite(saved.offset);
        const scroll = finite(saved.scroll);
        if (offset === undefined || scroll === undefined) return undefined;
        const rails = Object.entries(recordOf(saved.rails)).flatMap(
          ([rail, at]): [string, number][] => {
            const page = finite(at);
            return page === undefined ? [] : [[rail, page]];
          },
        );
        return { offset, scroll, rails: Object.fromEntries(rails), focus: readFocus(saved.focus) };
      },
    },
  });

const controlsIn = (element: HTMLElement | null | undefined) => [
  ...(element?.querySelectorAll<HTMLElement>('button, select') ?? []),
];
const railsIn = (element: HTMLElement | null) => [
  ...(element?.querySelectorAll<HTMLElement>('[data-home-rail]') ?? []),
];

/**
 * 各行同宽，只有快捷入口、概览或曲目列数变化时才需要重排整页。横排里的卡片由容器定宽
 * 挂载时要在恢复滚动位置之前排好各行，不能等观察器首次回调
 */
export function useRowWidth(target: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = target.current;
    if (!element) return;
    let current = element.getBoundingClientRect().width;
    setWidth(current);
    const observer = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (!entry) return;
      const next = entry.contentRect.width;
      if (
        Boolean(current) === Boolean(next) &&
        quickColumns(current) === quickColumns(next) &&
        overviewColumns(current) === overviewColumns(next) &&
        trackColumns(current) === trackColumns(next)
      )
        return;
      current = next;
      flushSync(() => setWidth(next));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [target]);
  return width;
}

/** 登记页面快照；`ready` 与 `rowWidth` 都有了才恢复，各行排好后滚动位置才落得准 */
export function useHomeView(
  slot: SnapshotSlot<HomeSnapshot>,
  root: RefObject<HTMLElement | null>,
  { ready, rowWidth }: { readonly ready: boolean; readonly rowWidth: number },
) {
  const waiting = useRef<HomeSnapshot | null>(null);
  const [view, setView] = useState({ offset: 0 });
  const captureFocus = (): HomeSnapshot['focus'] => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !root.current?.contains(active)) return null;
    const section = active.closest<HTMLElement>('[data-home-section]') ?? root.current;
    const item = active.closest<HTMLElement>('[data-home-item]');
    return {
      section: section.dataset.homeSection ?? '',
      item: item?.dataset.homeItem,
      index: controlsIn(item ?? section).indexOf(active),
    };
  };
  usePageSnapshot(
    slot,
    {
      capture: () =>
        waiting.current ?? {
          offset: view.offset,
          scroll: root.current?.scrollTop ?? 0,
          rails: Object.fromEntries(
            railsIn(root.current).map((rail) => [rail.dataset.homeRail ?? '', railIndex(rail)]),
          ),
          focus: captureFocus(),
        },
      restore(snapshot) {
        waiting.current = snapshot;
        setView({ offset: snapshot.offset });
      },
    },
    ready,
  );
  useLayoutEffect(() => {
    const saved = waiting.current;
    if (!saved || saved.offset !== view.offset || !root.current || rowWidth <= 0) return;
    waiting.current = null;
    for (const rail of railsIn(root.current))
      scrollRailTo(rail, saved.rails[rail.dataset.homeRail ?? ''] ?? 0);
    root.current.scrollTop = saved.scroll;
    if (focusLost() && saved.focus) {
      const { section, item, index } = saved.focus;
      const group = section
        ? [...root.current.querySelectorAll<HTMLElement>('[data-home-section]')].find(
            (node) => node.dataset.homeSection === section,
          )
        : root.current;
      const container = item
        ? [...(group?.querySelectorAll<HTMLElement>('[data-home-item]') ?? [])].find(
            (node) => node.dataset.homeItem === item,
          )
        : group;
      controlsIn(container)[index]?.focus({ preventScroll: true });
    }
  }, [root, view, rowWidth]);
  return [view, setView] as const;
}
