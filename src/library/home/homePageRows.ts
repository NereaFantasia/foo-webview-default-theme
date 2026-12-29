import { useStore } from 'jotai/react';
import { atom, type Atom } from 'jotai/vanilla';
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { homeSectionOf, type HomeSection, type HomeSlot } from './homeSections.ts';

/** 首页此刻画出来的内容，供编辑面板标出哪些行有内容、画缩略图 */
export interface HomePageRows {
  /** 每一项在页面上的元素；平台分组一项有几行。没有内容的行不在页面上，也不在这里 */
  readonly elements: ReadonlyMap<HomeSection, readonly HTMLElement[]>;
  /** 每一项前几条内容的封面地址。关闭的行保留关闭前的 */
  readonly covers: ReadonlyMap<HomeSection, readonly string[]>;
}

/** 每一项最多取几张封面 */
const COVER_COUNT = 4;
/** 更小的图是平台标识，不是封面，CSS 像素 */
const COVER_MIN_WIDTH = 32;
/** 页面内容变化后隔多久重读，毫秒 */
const READ_DELAY_MS = 200;

const rowsAtom = atom<HomePageRows | null>(null);
/** 编辑面板关着时为 null */
export const homePageRowsAtom: Atom<HomePageRows | null> = rowsAtom;

function coverIn(scope: Element): string | undefined {
  const cover = [...scope.querySelectorAll('img')].find(
    (image) => image.offsetWidth >= COVER_MIN_WIDTH,
  );
  return cover?.currentSrc || cover?.src || undefined;
}

function coversOf(row: HTMLElement): string[] {
  const covers: string[] = [];
  for (const item of row.querySelectorAll('[data-home-rail] > *, [data-home-item]')) {
    const cover = coverIn(item);
    if (cover && !covers.includes(cover)) covers.push(cover);
    if (covers.length === COVER_COUNT) break;
  }
  return covers;
}

/** 编辑面板开着时（`editing`）持续读取首页各行。`layout` 变化后当场重读，其余内容变化合并后重读 */
export function useHomePageRows(
  root: RefObject<HTMLElement | null>,
  editing: boolean,
  layout: readonly HomeSlot[],
): void {
  const store = useStore();
  const covers = useRef<ReadonlyMap<HomeSection, readonly string[]>>(new Map());
  useLayoutEffect(() => {
    const page = root.current;
    if (!editing || !page) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = () => {
      timer = undefined;
      const elements = new Map<HomeSection, HTMLElement[]>();
      const next = new Map(covers.current);
      for (const row of page.querySelectorAll<HTMLElement>('[data-home-section]')) {
        const section = homeSectionOf(row.dataset.homeSection ?? '');
        if (!section) continue;
        const known = elements.get(section);
        if (known) {
          known.push(row);
          continue;
        }
        elements.set(section, [row]);
        const found = coversOf(row);
        if (found.length) next.set(section, found);
      }
      covers.current = next;
      store.set(rowsAtom, { elements, covers: next });
    };
    read();
    const observer = new MutationObserver(() => {
      timer ??= setTimeout(read, READ_DELAY_MS);
    });
    observer.observe(page, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src'],
    });
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, [root, editing, layout, store]);
  useLayoutEffect(() => {
    if (editing) return () => store.set(rowsAtom, null);
  }, [editing, store]);
}
