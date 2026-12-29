import { useAtomValueRawSync, useStore } from 'jotai/react';
import {
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { useCommand } from '../../../nav/useCommand.ts';
import { reducedMotionAtom } from '../../../motion/reducedMotion.ts';
import {
  dropdownPanelFor,
  dropdownPanelWidth,
  estimatedShapes,
  rowHolding,
  trackShapes,
} from '../albumDropdown.ts';
import { dropdownTracksAtom } from './albumDropdownTracks.ts';
import type { GridItem } from '../albumGridLayout.ts';
import { browserPrefsAtom, wallSortAtom } from '../../albums/browserPrefs.ts';
import { albumKeyOf } from '../../../host/libraryContract.ts';
import { pixelStep, type FoldRun, type FoldState } from './foldClock.ts';
import type { AlbumWallLayout } from '../useAlbumWallLayout.ts';
import { WallFold, type FoldSnapshot } from './wallFold.ts';
import { readTracks, type TracksMemory } from './useTracksMemory.ts';
import type { WallDropdownView } from '../useAlbumWallView.ts';
import { useService } from '../../../kit/useService.ts';
import { albumsKey } from '../../albumServices.ts';

/** 同时在动的下拉至多几条各自带一组平移量；再多的并进最后一组（连点几行才会出现，平移略有偏差） */
export const FOLD_GROUPS = 3;

/** 一条下拉里各个会动的元素，按这一段的各帧答出关键帧 */
export type FoldPainter = (
  states: readonly FoldState[],
) => readonly (readonly [HTMLElement | null, Keyframe[]])[];

/** 这几种输入是用户自己在滚或在动：自动滚动就此停下 */
const USER_INPUT = ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const;
const LISTEN: AddEventListenerOptions = { capture: true, passive: true };

export interface AlbumDropdownOptions {
  readonly scroller: RefObject<HTMLDivElement | null>;
  /** 不含下拉的几何与条目流 */
  readonly layout: AlbumWallLayout;
  /** 条目流排定了：这时专辑不在流里才算被过滤或折叠掉 */
  readonly settled: boolean;
}

export interface AlbumDropdownModel {
  readonly fold: WallFold;
  /** 结构不变时是同一个对象 */
  readonly snapshot: FoldSnapshot;
  /** 挂到图块行的容器上：里面的元素由开合的时钟平移 */
  readonly rows: RefObject<HTMLDivElement | null>;
  /** 此刻的样子，按下拉的身份；引用不变 */
  readonly stateOf: (id: number) => FoldState;
  /** 下拉登记自己的关键帧，答撤销的函数；引用不变 */
  readonly attach: (id: number, paint: FoldPainter) => () => void;
  /** 快照要的：开着哪一张、曲目区是什么样子，与直接开回去。引用不变 */
  readonly view: WallDropdownView;
  /** 交给下拉，曲目区经它登记与取回自己的样子；引用不变 */
  readonly tracks: TracksMemory;
  /** ✕：焦点交还网格再收起，收完卸掉时焦点不会掉到页面上。引用不变 */
  readonly close: () => void;
  /** 网格上的 Tab：有开着的下拉就把焦点送进它的曲目（曲目没到时送到播放键），答处理了没有 */
  readonly tabInto: (event: KeyboardEvent<HTMLElement>) => boolean;
}

/**
 * 条目流里每个条目跟哪一组平移：它上面有几条下拉，0 是不动。按条目流建一次，逐个图块查
 */
export function foldGroups(items: readonly GridItem[]): (index: number) => number {
  const dropdowns = items.flatMap((item, index) => (item.kind === 'dropdown' ? [index] : []));
  return (index) => Math.min(dropdowns.filter((at) => at < index).length, FOLD_GROUPS);
}

const NO_CHANGE = 0.01;

/** 逐帧的位移。全程不动的答空，不为它建动画 */
function shiftFrames(shifts: readonly number[]): Keyframe[] {
  if (shifts.every((shift) => Math.abs(shift) < NO_CHANGE)) return [];
  return shifts.map((shift) => ({ translate: `0 ${shift}px` }));
}

/**
 * 把算好的一段播出来：整面墙补滚动的差，下拉之后的元素按组平移，各条下拉动自己的部分。都是浏览器动画，由合成
 * 线程推进
 */
class FoldPlayer {
  private run: FoldRun = { frames: [], duration: 0 };
  private groups: readonly Keyframe[][] = [];
  private readonly live = new Map<Element, Animation>();
  /** 整面墙的那一条，总有；其余的跟它同起步 */
  private lead: Animation | null = null;

  played(): number {
    return Math.min(this.run.duration, Number(this.lead?.currentTime ?? 0));
  }

  play(rows: HTMLElement, painters: ReadonlyMap<number, FoldPainter>, run: FoldRun): void {
    const before = [...this.live.values(), ...(this.lead ? [this.lead] : [])];
    this.live.clear();
    this.lead = null;
    this.run = run;
    const { frames, duration } = run;
    if (duration > 0) {
      this.lead = rows.animate(
        frames.map(({ rest }) => ({ translate: `0 ${rest}px` })),
        { duration, fill: 'both' },
      );
      this.groups = Array.from({ length: FOLD_GROUPS }, (_, group) =>
        shiftFrames(
          frames.map(({ shifts }) => shifts[Math.min(group + 1, shifts.length) - 1] ?? 0),
        ),
      );
      this.adopt(rows);
      for (const id of frames[0]?.slots.keys() ?? []) {
        const states = frames.flatMap(({ slots }) => slots.get(id) ?? []);
        for (const [element, keyframes] of painters.get(id)?.(states) ?? [])
          if (element && keyframes.length > 0) this.add(element, keyframes);
      }
    }
    // 新的先接上再撤旧的，中间不露出静止时的位置
    for (const animation of before) animation.cancel();
  }

  /** 虚拟滚动途中新画出来的元素也要跟着动 */
  adopt(rows: HTMLElement): void {
    if (!this.lead) return;
    for (const element of rows.querySelectorAll<HTMLElement>('[data-fold]')) {
      const keyframes = this.groups[Number(element.dataset['fold']) - 1];
      if (keyframes?.length && !this.live.has(element)) this.add(element, keyframes);
    }
  }

  private add(element: HTMLElement, keyframes: Keyframe[]): void {
    const animation = element.animate(keyframes, { duration: this.run.duration, fill: 'both' });
    const start = this.lead?.startTime;
    if (start !== null && start !== undefined) animation.startTime = start;
    this.live.set(element, animation);
  }
}

/**
 * 封面墙下拉的开合（`WallFold`）接到 React：几何取最近一次渲染的，每次提交后让它按新结构接着播，
 * 结构一变就重画。这张被过滤或折叠掉、换了排序或分节依据时当场撤掉；用户自己滚了就不再自动滚
 */
export function useAlbumDropdown(options: AlbumDropdownOptions): AlbumDropdownModel {
  const { scroller, layout, settled } = options;
  const albums = useService(albumsKey);
  const store = useStore();
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const { dimension } = useAtomValueRawSync(browserPrefsAtom);
  const { sort, seed } = useAtomValueRawSync(wallSortAtom);
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const rows = useRef<HTMLDivElement>(null);
  const latest = useRef({ layout, reduced });
  useLayoutEffect(() => {
    latest.current = { layout, reduced };
  });
  const [painters] = useState(() => new Map<number, FoldPainter>());
  const [player] = useState(() => new FoldPlayer());
  const [fold] = useState(
    () =>
      new WallFold({
        geometry: () => {
          const { items, rowHeight, metrics } = latest.current.layout;
          const element = scroller.current;
          const style = element ? getComputedStyle(element) : null;
          return {
            items,
            rowHeight,
            headerHeight: metrics.headerHeight,
            gap: metrics.gap,
            scrollTop: element?.scrollTop ?? 0,
            viewport: element?.clientHeight ?? 0,
            padding: style ? parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) : 0,
          };
        },
        scrollTop: () => scroller.current?.scrollTop ?? 0,
        scrollTo: (top) => {
          if (scroller.current) scroller.current.scrollTop = top;
        },
        step: () => pixelStep(window.devicePixelRatio || 1),
        play: (run) => {
          if (rows.current) player.play(rows.current, painters, run);
        },
        played: () => player.played(),
        after: (ms, callback) => {
          const timer = setTimeout(callback, ms);
          return () => clearTimeout(timer);
        },
        changed: redraw,
        load: async (album) => (await albums.dropdown.load(album))?.length ?? null,
        panelOf: (album) => {
          const tracks = store.get(dropdownTracksAtom).tracks.get(albumKeyOf(album));
          const shapes = tracks
            ? trackShapes(tracks)
            : estimatedShapes(album.trackCount, album.discCount);
          const width = dropdownPanelWidth(latest.current.layout.row);
          return dropdownPanelFor(shapes, width, scroller.current?.clientHeight ?? 0);
        },
        reduced: () => latest.current.reduced,
      }),
  );
  useEffect(() => () => fold.pause(), [fold]);
  const [tracks] = useState<TracksMemory>(() => ({ live: null, restored: null }));
  const [view] = useState<WallDropdownView>(() => ({
    current: () => {
      const live = fold.current();
      return live && { ...live, tracks: readTracks(tracks, albumKeyOf(live.album)) };
    },
    restore: (album, sectionKey, shown) => {
      tracks.restored = shown && { key: albumKeyOf(album), view: shown };
      fold.restore(album, sectionKey);
    },
  }));
  const [handlers] = useState(() => ({
    stateOf: (id: number) => fold.stateOf(id),
    attach: (id: number, paint: FoldPainter) => {
      painters.set(id, paint);
      return () => {
        if (painters.get(id) === paint) painters.delete(id);
      };
    },
    close: () => {
      scroller.current?.focus({ preventScroll: true });
      fold.close();
    },
    tabInto: (event: KeyboardEvent<HTMLElement>) => {
      const live = fold.current();
      if (event.key !== 'Tab' || event.shiftKey || event.target !== event.currentTarget || !live) {
        return false;
      }
      const id = fold.snapshot().views.find((view) => !view.closing)?.id;
      const panel = rows.current?.querySelector(`[data-fold-slot="${id}"]`);
      // 换内容的途中新旧两份叠着，新的一份排在后面
      const lists = panel?.querySelectorAll<HTMLElement>('[data-dropdown-tracks]');
      const target = lists?.[lists.length - 1] ?? panel?.querySelector<HTMLElement>('button');
      if (!target) return false;
      event.preventDefault();
      target.focus({ preventScroll: true });
      return true;
    },
  }));

  // Esc 按浮层算：焦点在网格或下拉里时收起开着的那条
  useCommand({
    id: 'album.dropdown.close',
    layer: 'overlay',
    keys: [{ key: 'Escape' }],
    enabled: () => fold.current() !== null && !!scroller.current?.contains(document.activeElement),
    run: handlers.close,
  });
  useLayoutEffect(() => {
    fold.committed();
    if (rows.current) player.adopt(rows.current);
  });

  // 曲目区的样子只留给开着的这一张；读 `fold` 此刻的值，交还快照的那次提交里它比渲染时的新
  useLayoutEffect(() => {
    const live = fold.current();
    if (tracks.restored && (!live || albumKeyOf(live.album) !== tracks.restored.key))
      tracks.restored = null;
  });

  const current = fold.current();
  useLayoutEffect(() => {
    if (!settled || !current) return;
    if (!rowHolding(layout.items, albumKeyOf(current.album), current.sectionKey)) fold.dismiss();
  });
  const order = useRef({ sort, seed, dimension });
  useLayoutEffect(() => {
    if (
      order.current.sort.field !== sort.field ||
      order.current.sort.descending !== sort.descending ||
      order.current.seed !== seed ||
      order.current.dimension !== dimension
    )
      fold.dismiss();
    order.current = { sort, seed, dimension };
  }, [fold, sort, seed, dimension]);

  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const stop = () => fold.userScrolled();
    for (const type of USER_INPUT) element.addEventListener(type, stop, LISTEN);
    return () => {
      for (const type of USER_INPUT) element.removeEventListener(type, stop, LISTEN);
    };
  }, [scroller, fold]);

  return { fold, snapshot: fold.snapshot(), rows, view, tracks, ...handlers };
}
