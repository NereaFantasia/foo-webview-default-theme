import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { settle } from '../../host/hostCall.ts';
import type { InsertSpot } from '../../host/hostPlaylists.ts';
import type { HostReadyFace } from '../../host/waitForHost.ts';
import type { MessageKey } from '../../i18n/en.ts';
import { serviceKey } from '../../kit/serviceKey.ts';
import type { Store } from '../../kit/store.ts';
import { insertedRowsIn } from '../../nav/navHistory.ts';
import { createUndoOffers, type PlaylistUndoFace, type UndoOffer } from '../playlistUndo.ts';
import {
  DROP_TARGET_ATTR,
  NEW_PLAYLIST_DROP,
  QUEUE_DROP,
  type DropAdded,
  type DropLoad,
} from './dropTarget.ts';
import { createFileLoads, type FileDropFace } from './fileDrop.ts';
import { createTrackLoads, type TrackBatch, type TrackDropFace } from './trackDrop.ts';

/** 正拖在这个落点上，样式按它画高亮 */
const DROP_OVER_ATTR = 'data-drop-over';

const targetAtom = atom<string | null>(null);

/**
 * 外部文件正拖在窗口上时，此刻松手会加到哪里：`QUEUE_DROP`、`NEW_PLAYLIST_DROP` 或播放列表的 GUID。
 * 没有拖着文件，或位置已经画在指针所在的列表里（见 `DropSlots`）时为 null
 */
export const fileDropTargetAtom: Atom<string | null> = atom((get) => get(targetAtom));

/** 不能撤销的结果：没有加进去，或加进了 foobar2000 的插播队列。能撤销的见 `undoOfferAtom` */
export type DropNotice =
  | { readonly kind: 'failed'; readonly message: MessageKey }
  | { readonly kind: 'queued'; readonly count: number };

const noticeAtom = atom<DropNotice | null>(null);
export const dropNoticeAtom: Atom<DropNotice | null> = atom((get) => get(noticeAtom));

const batchAtom = atom<TrackBatch | null>(null);
/** 正在页面内拖着的曲目，没有拖着时为 null */
export const draggedBatchAtom: Atom<TrackBatch | null> = atom((get) => get(batchAtom));

export type DropsFace = Pick<HostReadyFace, 'isAvailable'> &
  FileDropFace &
  TrackDropFace &
  PlaylistUndoFace & {
    playlist: Pick<typeof fb.playlist, 'remove' | 'removeTracks' | 'setSelection' | 'setFocused'>;
  };

/** 有先后次序的列表：拖着经过时答松手会加在哪里，并把这个位置画出来 */
export interface DropSlots {
  /** 加到这个列表末尾的去处：`QUEUE_DROP` 或播放列表的 GUID */
  readonly target: string;
  /**
   * `target` 是指针下的元素，`y` 是视口纵坐标，CSS 像素。在两行之间时画出这个位置；否则答 null，之后由 `tail` 或
   * `clear` 更换画着的位置
   */
  over(target: Element, y: number): InsertSpot | null;
  /** 松手会加到末尾：画出末尾的位置，画不出时答 false。`scroll` 为 true 且末尾不在视口里时滚过去 */
  tail(scroll: boolean): boolean;
  /** 拖动离开、取消或插在别处：撤掉画着的位置，`tail` 滚动过的回到原处 */
  clear(): void;
  /** 松手加到了末尾：撤掉画着的位置，`added` 得出 true 时滚到新加的几首，得出 false 时回到原处 */
  land(added: Promise<boolean>): void;
}

export interface DropsService {
  /** 在 `dragstart` 里调用：这一次拖动带的是这批曲目。拖动结束时自行清掉 */
  begin(batch: TrackBatch): void;
  /** 登记一处能插入的列表，`element` 是包住它的元素；答取消登记的函数 */
  addSlots(element: Element, slots: DropSlots): () => void;
  dismissNotice(): void;
  dispose(): void;
}

/**
 * 这么久没有收到拖动经过就当作拖动已经取消，毫秒。拖着不动时宿主也每 100 毫秒报一次；取消时不一定有离开事件
 */
const DROP_IDLE_MS = 500;

/** 停住这么久才把列表滚到末尾，毫秒；挪动不超过 `REST_SLOP` 算停住，CSS 像素。只是经过时列表不动 */
const REST_MS = 150;
const REST_SLOP = 8;

/** 启动拖放：外部文件的拖入，与页面内拖起的曲目。整个窗口只在这里监听一处，各页面不用自己接 */
export function startDrops(
  store: Store,
  host: DropsFace = fb,
  page: Document = document,
): DropsService {
  store.set(targetAtom, null);
  store.set(noticeAtom, null);
  store.set(batchAtom, null);
  const listeners = new AbortController();
  const undoOffers = createUndoOffers(store, host, () => fail('album.commandFailed'));
  const loadFiles = createFileLoads(store, host);
  const loadTracks = createTrackLoads(store, host);
  let disposed = false;
  // 页面内的拖动也可能带着文件（专辑拖出窗口时），按页面内的算
  let inPage = false;
  let tracks: DropLoad | null = null;
  let over: Element | null = null;
  let idle: ReturnType<typeof setTimeout> | undefined;
  const slots = new Map<Element, DropSlots>();
  const drawn = new Set<DropSlots>();
  // 指针从何时起停在这里
  let rest: { target: string; x: number; y: number; since: number } | null = null;

  function fail(message: MessageKey): false {
    if (!disposed) store.set(noticeAtom, { kind: 'failed', message });
    return false;
  }

  function show(element: Element | null, target: string | null): void {
    if (over !== element) {
      over?.removeAttribute(DROP_OVER_ATTR);
      element?.setAttribute(DROP_OVER_ATTR, '');
      over = element;
    }
    store.set(targetAtom, target);
  }

  /** 拖动不在窗口上了，或停在不接的地方：撤掉高亮、提示与画着的位置 */
  function reset(): void {
    clearTimeout(idle);
    for (const entry of drawn) entry.clear();
    drawn.clear();
    rest = null;
    show(null, null);
  }

  /** 指针在 `target` 上停住了没有；换了去处或挪开了就重新计时 */
  function rested(target: string, { clientX: x, clientY: y }: DragEvent): boolean {
    const now = performance.now();
    if (rest?.target !== target || Math.hypot(x - rest.x, y - rest.y) > REST_SLOP) {
      rest = { target, x, y, since: now };
    }
    return now - rest.since >= REST_MS;
  }

  /**
   * 指针此刻落在哪里：带标记的元素、它的去处与能插入时的位置，并在各列表里画出来。`load` 是页面内
   * 拖起的曲目，外部文件为 null；这里不接时答 null
   */
  function locate(event: DragEvent, load: DropLoad | null) {
    const node = event.target instanceof Element ? event.target : null;
    const marked = node?.closest(`[${DROP_TARGET_ATTR}]`) ?? null;
    const target = marked?.getAttribute(DROP_TARGET_ATTR) ?? QUEUE_DROP;
    let under: DropSlots | null = null;
    for (let at = node; at && !under; at = at.parentElement) under = slots.get(at) ?? null;
    if (load?.queueOnly && (under?.target ?? target) !== QUEUE_DROP) return null;
    const spot = node && under ? under.over(node, event.clientY) : null;
    const named = marked !== null || under?.target === QUEUE_DROP;
    if (load && !spot && (!named || target === load.from)) return null;
    if (spot) rest = null;
    const scroll = spot === null && rested(target, event);
    for (const entry of slots.values()) {
      const shown = spot ? entry === under : entry.target === target && entry.tail(scroll);
      if (shown) drawn.add(entry);
      else if (drawn.delete(entry)) entry.clear();
    }
    return { marked, target, spot, inPlace: under !== null && drawn.has(under) };
  }

  /** 接下这一次拖动时答落在哪里；没带可以加入的内容、停在不接的地方、没连上宿主时答 null */
  function accept(event: DragEvent) {
    const data = event.dataTransfer;
    if (!data || !(tracks || data.types.includes('Files'))) return null;
    // 不接时也拦下缺省动作：带着文件松手，浏览器会打开它；宿主在拖动刚进窗口时不论页面接不接都转来松手
    event.preventDefault();
    const files = !inPage;
    const place =
      host.isAvailable() && (files || tracks) ? locate(event, files ? null : tracks) : null;
    if (!place) {
      data.dropEffect = 'none';
      reset();
      return null;
    }
    // 宿主只认复制，别的效果当作拒收
    data.dropEffect = 'copy';
    return { ...place, data, files };
  }

  function onOver(event: DragEvent): void {
    const place = accept(event);
    if (!place) return;
    show(place.marked, place.files && !place.inPlace ? place.target : null);
    clearTimeout(idle);
    idle = setTimeout(reset, DROP_IDLE_MS);
  }

  function onDrop(event: DragEvent): void {
    // 撤掉画着的位置之前取：队列让位时，落点按已经让开的空位算
    const place = accept(event);
    if (!place) return;
    const load = tracks ?? loadFiles(place.data);
    const added = add(load, place.target, place.spot);
    if (!place.spot) {
      for (const entry of drawn) entry.land(added);
      drawn.clear();
    }
    reset();
  }

  /** 答加进去了没有 */
  async function add(load: DropLoad, target: string, spot: InsertSpot | null): Promise<boolean> {
    const result = await load.add(target, spot);
    if (disposed) return false;
    if (result === 'moved') return true;
    if ('failed' in result) return fail(result.failed);
    store.set(noticeAtom, null);
    if (result.count === 0) return false;
    offerUndo(target, result);
    return true;
  }

  function offerUndo(target: string, result: DropAdded): void {
    const { guid, start, count } = result;
    if (guid === null) {
      store.set(noticeAtom, { kind: 'queued', count });
      return;
    }
    const rows = Array.from({ length: count }, (_, offset) => start + offset);
    if (insertedRowsIn(store, guid)) {
      void settle(() => host.playlist.setSelection(guid, rows));
      void settle(() => host.playlist.setFocused(guid, start));
    }
    const kind: UndoOffer['kind'] = target === QUEUE_DROP ? 'queued' : 'added';
    // 不用宿主的撤销：它换掉整张列表，正在播放的位置会丢
    const revert =
      target === NEW_PLAYLIST_DROP
        ? () => host.playlist.remove(guid)
        : (result.revert ?? ((version: string) => host.playlist.removeTracks(guid, rows, version)));
    void undoOffers.offer(kind, guid, count, revert);
  }

  function endPageDrag(): void {
    if (!inPage) return;
    inPage = false;
    tracks = null;
    store.set(batchAtom, null);
    reset();
  }

  const { signal } = listeners;
  page.addEventListener(
    'dragstart',
    () => {
      endPageDrag();
      inPage = true;
    },
    { signal, capture: true },
  );
  // 拖动源中途移出文档时收不到 dragend；拖动期间没有指针移动事件，收到就说明拖动已经结束
  for (const type of ['dragend', 'pointermove'] as const) {
    page.addEventListener(type, endPageDrag, { signal, capture: true });
  }
  page.addEventListener('dragenter', onOver, { signal });
  page.addEventListener('dragover', onOver, { signal });
  page.addEventListener(
    'dragleave',
    (event) => {
      if (event.relatedTarget === null) reset();
    },
    { signal },
  );
  page.addEventListener('drop', onDrop, { signal });

  return {
    begin(batch) {
      tracks = loadTracks(batch);
      store.set(batchAtom, batch);
    },
    addSlots(element, entry) {
      slots.set(element, entry);
      return () => {
        if (drawn.has(entry)) reset();
        slots.delete(element);
      };
    },
    dismissNotice: () => store.set(noticeAtom, null),
    dispose() {
      disposed = true;
      reset();
      listeners.abort();
      undoOffers.dispose();
    },
  };
}

export const dropsKey = serviceKey<DropsService>('drops');
