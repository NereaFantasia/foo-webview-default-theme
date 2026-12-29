import { fb } from 'foo-webview-sdk/bridge';
import { immersiveOwnsFullscreen } from '../immersive/page/immersiveShell.ts';
import { finite } from '../kit/jsonRead.ts';
import { defineLocalPref, recordOf, type PrefStorage } from '../kit/localPref.ts';
import { reloadRecord, type ReloadRecord } from '../kit/sessionResume.ts';
import type { Store } from '../kit/store.ts';
import type { PageTransitionKind } from '../motion/pageTransition.ts';
import type { HistoryStack, StackEntry } from '../nav/historyStack.ts';
import { mainHistoryAtom, startNavHistory, type StackHistoryService } from '../nav/navHistory.ts';
import { PLACES, START_PLACE, type Place, type PlaceId } from '../nav/places.ts';
import { loadStartPlace, startPlaceAtom } from '../nav/startPlace.ts';
import {
  readRightCardLocation,
  type RightCardLocation,
  type RightCardTransition,
} from '../shell/right-card/rightCard.ts';

/**
 * 刷新后回到刷新前的页面：页面卸载时把主栈、右侧卡的换页历史与沉浸视图的全屏归属写进 `sessionStorage`，
 * 紧接着的那次重载读回来重建
 */
export const PAGE_RESUME_KEY = 'default-theme.resume.v1';
/**
 * 重启后要恢复的页面，格式同刷新记录。「启动时打开」选「上次的页面」时随页面变化保存，只有当前页；
 * 主题发起重启前保存全部历史，带有效期。没有记录时，重启后按启动落点打开
 */
export const LAST_PAGE_KEY = 'default-theme.last-page.v1';

/** 换页或操作停下这么久后保存，毫秒 */
const SAVE_IDLE_MS = 1000;
/** 启动后没有操作时，隔这么久才第一次保存，毫秒 */
const FIRST_SAVE_MS = 10_000;
/** 主题发起的重启在这段时间内完成，才恢复重启前的历史，毫秒 */
const RESTART_WINDOW_MS = 10 * 60_000;
/** 重启前等记录落盘的上限，毫秒 */
const SETTLE_LIMIT_MS = 2000;
const USER_INPUT = ['scroll', 'pointerup', 'keyup'] as const;

const FORMAT = 1;
/** 整份记录的上限，按 UTF-16 码元计 */
const RECORD_LIMIT = 1024 * 1024;
const PAGE_KINDS: readonly PageTransitionKind[] = ['refresh', 'drill'];
const CARD_KINDS: readonly RightCardTransition[] = ['tab', 'step'];

interface PageResume {
  readonly main: HistoryStack<Place, PageTransitionKind>;
  readonly rightCard?: HistoryStack<RightCardLocation, RightCardTransition>;
  readonly immersive?: { readonly fullscreenOwned: boolean };
  /** 主题发起重启前写下的记录的截止时间，Unix 毫秒 */
  readonly until?: number;
}

const lastPagePref = defineLocalPref<string>({
  key: LAST_PAGE_KEY,
  fallback: '',
  parse: (text) => text,
  format: (text) => text,
});

interface ExportableStack {
  exportStack(): HistoryStack<unknown, unknown>;
}

export interface PageResumeService {
  /** 主栈：有刷新记录或重启记录时按它重建，否则从启动落点起 */
  readonly main: StackHistoryService;
  /** 刷新前或主题发起重启前，右侧卡的换页历史 */
  readonly rightCard?: HistoryStack<RightCardLocation, RightCardTransition>;
  /** 恢复的页面是沉浸视图时才有 */
  readonly immersive?: { readonly fullscreenOwned: boolean };
  /** 右侧卡建好后交进来，页面卸载时一并写下 */
  trackRightCard(history: ExportableStack): void;
  /**
   * 主题重启或退出 foobar2000 时经它执行 `quit`：先保存全部历史，下次启动时恢复。
   * `quit` 答 false 时收回记录，返回值与 `quit` 相同
   */
  leaving(quit: () => Promise<boolean>): Promise<boolean>;
  /**
   * 界面因渲染出错被卸掉后调用：不再保存页面，`RESTART_WINDOW_MS` 内重新加载或重启时打开首页，
   * 不论启动落点选了什么。启动落点本身出错时，用户才进得去设置
   */
  abandon(): void;
  dispose(): void;
}

function isPlaceId(value: unknown): value is PlaceId {
  return typeof value === 'string' && Object.hasOwn(PLACES, value);
}

function readPlace(value: unknown): Place | null {
  const { id, subject } = recordOf(value);
  if (!isPlaceId(id)) return null;
  if (subject === undefined) return { id };
  return typeof subject === 'string' && PLACES[id].subject ? { id, subject } : null;
}

/**
 * 认不出的记录去掉。当前这条被去掉时停在它之前最近的一条；之前一条都不剩时答 undefined，
 * 由调用方落在启动落点
 */
function readStack<P, K>(
  value: unknown,
  readLocation: (value: unknown) => P | null,
  kinds: readonly K[],
): HistoryStack<P, K> | undefined {
  const { index, entries } = recordOf(value);
  if (!Array.isArray(entries) || typeof index !== 'number') return undefined;
  const kept: StackEntry<P, K>[] = [];
  let current = -1;
  entries.forEach((item: unknown, at) => {
    const saved = recordOf(item);
    const place = readLocation(saved.place);
    const arrivedBy = kinds.find((kind) => kind === saved.arrivedBy);
    if (place === null || arrivedBy === undefined) return;
    if (at <= index) current = kept.length;
    const snapshots = saved.snapshots === undefined ? undefined : recordOf(saved.snapshots);
    kept.push({ place, arrivedBy, ...(snapshots ? { snapshots } : {}) });
  });
  return current < 0 ? undefined : { index: current, entries: kept };
}

/** 读回一份记录；没有记录或无法识别时答 null */
function readResume(text: string | null): PageResume | null {
  if (text === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const saved = recordOf(value);
  if (saved.format !== FORMAT) return null;
  const main = readStack(saved.main, readPlace, PAGE_KINDS);
  if (!main) return null;
  const rightCard = readStack(saved.rightCard, readRightCardLocation, CARD_KINDS);
  const immersive =
    main.entries[main.index]?.place.id === 'nowPlaying'
      ? { fullscreenOwned: recordOf(saved.immersive).fullscreenOwned === true }
      : undefined;
  const until = finite(saved.until);
  return {
    main,
    ...(rightCard ? { rightCard } : {}),
    ...(immersive ? { immersive } : {}),
    ...(until === undefined ? {} : { until }),
  };
}

/** 重启记录是否可用：选了「上次的页面」，或仍在主题发起重启的有效期内 */
function usable({ until = 0 }: PageResume, lastChosen: boolean): boolean {
  const left = until - Date.now();
  return lastChosen || (left > 0 && left <= RESTART_WINDOW_MS);
}

/** 只写地点、来时的过渡与快照；记录身份是内存对象，重建时另取 */
function stackOf(history: ExportableStack): HistoryStack<unknown, unknown> {
  const { index, entries } = history.exportStack();
  return {
    index,
    entries: entries.map(({ place, arrivedBy, snapshots }) => ({
      place,
      arrivedBy,
      ...(snapshots ? { snapshots } : {}),
    })),
  };
}

/** 去掉快照，`keepCurrent` 时留着当前这条的 */
function withoutSnapshots(
  stack: HistoryStack<unknown, unknown>,
  keepCurrent: boolean,
): HistoryStack<unknown, unknown> {
  return {
    index: stack.index,
    entries: stack.entries.map(({ place, arrivedBy, snapshots }, at) => ({
      place,
      arrivedBy,
      ...(keepCurrent && at === stack.index && snapshots ? { snapshots } : {}),
    })),
  };
}

/** 只留当前这条。停在沉浸视图时连同它盖住的那一页，退出沉浸视图时回到那里 */
function currentOf({
  index,
  entries,
}: HistoryStack<unknown, unknown>): HistoryStack<unknown, unknown> {
  const immersive = recordOf(entries[index]?.place).id === 'nowPlaying';
  const from = immersive ? Math.max(0, index - 1) : index;
  return { index: index - from, entries: entries.slice(from, index + 1) };
}

/** 写成一份记录。太大时先只留当前页的快照，仍太大就只留地点 */
function recordText(
  stacks: Readonly<Record<string, HistoryStack<unknown, unknown>>>,
  rest: Readonly<Record<string, unknown>>,
): string {
  const text = (keep: 'all' | 'current' | 'none') =>
    JSON.stringify({
      format: FORMAT,
      ...Object.fromEntries(
        Object.entries(stacks).map(([name, stack]) => [
          name,
          keep === 'all' ? stack : withoutSnapshots(stack, keep === 'current'),
        ]),
      ),
      ...rest,
    });
  const all = text('all');
  const current = all.length > RECORD_LIMIT ? text('current') : all;
  return current.length > RECORD_LIMIT ? text('none') : current;
}

export interface PageResumeOptions {
  /** 重启记录的存储，缺省用页面的偏好存储 */
  readonly storage?: PrefStorage | null;
  /** 偏好存储里排队的写入都落盘后兑现 */
  readonly settled?: () => Promise<void>;
  readonly host?: { on(event: 'app:beforeQuit', handler: () => void): () => void };
}

/** 读回记录、建主栈，并在页面卸载（刷新、导航）时写下刷新记录，按 `LAST_PAGE_KEY` 的约定保存重启记录 */
export function startPageResume(
  store: Store,
  record: ReloadRecord = reloadRecord(PAGE_RESUME_KEY),
  target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> = window,
  { storage, settled = () => Promise.resolve(), host = fb }: PageResumeOptions = {},
): PageResumeService {
  const start = loadStartPlace(store, storage);
  const lastChosen = () => store.get(startPlaceAtom) === 'last';
  const keep = (text: string) => {
    if (lastPagePref.read(storage) !== text) lastPagePref.write(text, storage);
  };
  const kept = readResume(lastPagePref.read(storage));
  const resume = readResume(record.take()) ?? (kept && usable(kept, lastChosen()) ? kept : null);
  // 读出后立即清空，过一段时间再保存：恢复的页面若导致渲染进程崩溃，下次启动不再打开它
  keep('');
  const main = startNavHistory(store, start, undefined, resume?.main);
  let card: ExportableStack | null = null;
  let until = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const allStacks = () => ({
    main: stackOf(main),
    ...(card ? { rightCard: stackOf(card) } : {}),
  });
  const write = () => {
    record.put(
      recordText(allStacks(), { immersive: { fullscreenOwned: immersiveOwnsFullscreen() } }),
    );
  };
  // 重启后宿主窗口不在全屏，不记全屏归属
  const save = () => {
    clearTimeout(timer);
    if (until > Date.now()) keep(recordText(allStacks(), { until }));
    else if (lastChosen()) keep(recordText({ main: currentOf(stackOf(main)) }, {}));
  };
  const schedule = (delay: number) => {
    if (!lastChosen()) return;
    clearTimeout(timer);
    timer = setTimeout(save, delay);
  };
  const touch = () => schedule(SAVE_IDLE_MS);
  schedule(FIRST_SAVE_MS);
  target.addEventListener('pagehide', write);
  for (const type of USER_INPUT)
    target.addEventListener(type, touch, { capture: true, passive: true });
  const offs = [
    store.sub(mainHistoryAtom, touch),
    store.sub(startPlaceAtom, () => (lastChosen() ? touch() : keep(''))),
    // 宿主发出这个事件后不等页面，写入未必来得及落盘，所以平时也保存
    host.on('app:beforeQuit', save),
  ];
  function dispose(): void {
    clearTimeout(timer);
    target.removeEventListener('pagehide', write);
    for (const type of USER_INPUT) target.removeEventListener(type, touch, { capture: true });
    for (const off of offs) off();
  }
  return {
    main,
    ...(resume?.rightCard ? { rightCard: resume.rightCard } : {}),
    ...(resume?.immersive ? { immersive: resume.immersive } : {}),
    trackRightCard(history) {
      card = history;
    },
    async leaving(quit) {
      until = Date.now() + RESTART_WINDOW_MS;
      save();
      await Promise.race([
        settled(),
        new Promise((resolve) => setTimeout(resolve, SETTLE_LIMIT_MS)),
      ]);
      const done = await quit();
      if (!done) {
        until = 0;
        keep('');
        touch();
      }
      return done;
    },
    abandon() {
      dispose();
      const home = { index: 0, entries: [{ place: START_PLACE, arrivedBy: 'refresh' }] };
      keep(recordText({ main: home }, { until: Date.now() + RESTART_WINDOW_MS }));
    },
    dispose,
  };
}
