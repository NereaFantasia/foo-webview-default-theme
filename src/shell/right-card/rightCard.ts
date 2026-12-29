import { atom, type Atom } from 'jotai/vanilla';
import { defineLocalPref, recordOf, storedRecord, type PrefStorage } from '../../kit/localPref.ts';
import type { Store } from '../../kit/store.ts';
import {
  startHistory,
  type HistoryStack,
  type HistoryState,
  type HistoryService,
} from '../../nav/historyStack.ts';

/**
 * 右侧卡：内容卡右边的第二张卡，放队列、歌词、信息与简介四页。换页使用独立历史；开合、拖宽、收起封面
 * 不新增记录，也不改变主视图历史
 *
 * 用户定的样子存 localStorage（与侧边栏同一类界面偏好）：宽窗里开没开、停在哪一页、宽度、封面收没收
 * 窗口窄于 1008 时卡不占位，改成盖在内容卡上的浮层：浮层开合只在内存里，不改存档，窗口变宽回来照存的摆；
 * 跨回宽档时浮层关掉。关闭状态也可悬停入口临时预览；点击才恢复停靠，跨档时关闭临时预览
 * 存档谁都能改，读回逐项校验，坏了哪一项用缺省补哪一项
 */
export type RightCardPage = 'queue' | 'lyrics' | 'info' | 'bio';

export const RIGHT_CARD_PAGES: readonly RightCardPage[] = ['queue', 'lyrics', 'info', 'bio'];

const STEPS = [
  'lyricsSearch',
  'lyricsCandidate',
  'lyricsDetails',
  'lyricsTiming',
  'queueHistory',
] as const;

export interface RightCardLocation {
  /** 四页之一，或某一页的下一级 */
  readonly id: RightCardPage | (typeof STEPS)[number];
  /** 歌词子页绑定曲目身份；信息页可绑定手动选中的曲目 */
  readonly subject?: string;
  readonly candidate?: string;
}

export type RightCardTransition = 'tab' | 'step';
export type RightCardNavigation = HistoryState<RightCardLocation, RightCardTransition>;
export type RightCardHistory = HistoryService<RightCardLocation, RightCardTransition>;

/** 校验刷新前写下的一个位置；认不出的 id、不是字符串的主体都答 null */
export function readRightCardLocation(value: unknown): RightCardLocation | null {
  const saved = recordOf(value);
  const id = [...RIGHT_CARD_PAGES, ...STEPS].find((known) => known === saved.id);
  const { subject, candidate } = saved;
  if (
    !id ||
    (subject !== undefined && typeof subject !== 'string') ||
    (candidate !== undefined && typeof candidate !== 'string')
  )
    return null;
  return {
    id,
    ...(subject === undefined ? {} : { subject }),
    ...(candidate === undefined ? {} : { candidate }),
  };
}

export function rightCardPageOf(location: RightCardLocation): RightCardPage {
  if (location.id === 'queueHistory') return 'queue';
  return RIGHT_CARD_PAGES.find((page) => page === location.id) ?? 'lyrics';
}

const navigationAtom = atom<RightCardNavigation>({
  entry: { key: 0 },
  place: { id: 'queue' },
  previous: null,
  next: null,
  arrival: null,
});

/** 做好了、能停上去的几页 */
export const READY_PAGES: ReadonlySet<RightCardPage> = new Set(['queue', 'bio', 'info', 'lyrics']);

export const RIGHT_CARD_STORAGE_KEY = 'default-theme.right-card.v1';

/** 宽度的范围与缺省，CSS 像素；内容卡至少留 `CONTENT_MIN`，不够时右侧卡让宽 */
export const RIGHT_CARD_WIDTH = { min: 280, max: 480, initial: 320 } as const;
export const CONTENT_MIN = 480;

export interface RightCardPrefs {
  /** 宽窗里开着 */
  readonly open: boolean;
  readonly page: RightCardPage;
  readonly width: number;
}

export const DEFAULT_RIGHT_CARD_PREFS: RightCardPrefs = {
  open: false,
  page: 'queue',
  width: RIGHT_CARD_WIDTH.initial,
};

/** 宽度夹进范围并取整 */
export function clampCardWidth(width: number): number {
  return Math.min(RIGHT_CARD_WIDTH.max, Math.max(RIGHT_CARD_WIDTH.min, Math.round(width)));
}

/** 校验一份存档；不是 JSON、不是对象都当没有存档。存着的页还没做好时回到队列页 */
export function parseRightCardPrefs(raw: string | null): RightCardPrefs {
  const saved = storedRecord(raw);
  const known = RIGHT_CARD_PAGES.find((candidate) => candidate === saved.page);
  const width = saved.width;
  return {
    open: saved.open === true,
    page: known && READY_PAGES.has(known) ? known : DEFAULT_RIGHT_CARD_PREFS.page,
    width:
      typeof width === 'number' && Number.isFinite(width)
        ? clampCardWidth(width)
        : RIGHT_CARD_WIDTH.initial,
  };
}

const prefsPref = defineLocalPref<RightCardPrefs>({
  key: RIGHT_CARD_STORAGE_KEY,
  fallback: DEFAULT_RIGHT_CARD_PREFS,
  parse: parseRightCardPrefs,
  format: (value) => JSON.stringify(value),
});

/** 卡此刻怎么呈现：宽窗里停靠在内容卡右边，窄窗里盖在内容卡上，或者不出 */
export type RightCardForm = 'docked' | 'overlay' | 'none';

export interface RightCardView {
  readonly prefs: RightCardPrefs;
  readonly form: RightCardForm;
  readonly peeking: boolean;
  /** 位置借给了别的业务的面板，见 `RightCardService.lend` */
  readonly lent: boolean;
}

/** 卡上此刻画着哪一页；卡没有出来，或位置借给了别的面板时为 null */
export const shownPageOf = ({ form, lent, prefs }: RightCardView): RightCardPage | null =>
  form === 'none' || lent ? null : prefs.page;

const prefsAtom = prefsPref.atom;
const overlayAtom = atom<false | 'open' | 'peek'>(false);
const lentAtom = atom(false);

export interface RightCardDeps {
  /** 窗口够宽（≥ 1008）时为真，由装配处从侧边栏的分档交进来 */
  readonly wide: Atom<boolean>;
  /** 刷新前导出的换页历史；给了就按它重建，否则停在存档里的那一页 */
  readonly initial?: HistoryStack<RightCardLocation, RightCardTransition>;
}

export interface RightCardService {
  readonly view: Atom<RightCardView>;
  readonly navigation: Atom<RightCardNavigation>;
  readonly history: RightCardHistory;
  /** 卡开着、又正停在这一页时收起；否则开到这一页。还没做好的页不理 */
  toggle(page: RightCardPage): void;
  /** 关闭时以浮层预览，不改变停靠偏好；再次悬停可切换预览页 */
  peek(page: RightCardPage): void;
  close(): void;
  /**
   * 把卡的位置借给别的业务的面板，内容由 `RightCardLentContext` 给。借出期间不改存档，还回后卡恢复原来的开合。
   * 点四页的键、`close` 都会还回
   */
  lend(on: boolean): void;
  /** 拖宽中每跨一个整像素调一次；和此刻一样就不写 */
  setWidth(width: number): void;
  dispose(): void;
}

export function startRightCard(
  store: Store,
  deps: RightCardDeps,
  storage?: PrefStorage | null,
): RightCardService {
  prefsPref.load(store, storage);
  store.set(overlayAtom, false);
  store.set(lentAtom, false);
  const history = startHistory<RightCardLocation, RightCardTransition>(
    store,
    navigationAtom,
    { id: store.get(prefsAtom).page },
    {
      same: (left, right) =>
        left.id === right.id &&
        left.subject === right.subject &&
        left.candidate === right.candidate,
      transition: (location) =>
        RIGHT_CARD_PAGES.some((page) => page === location.id) ? 'tab' : 'step',
      initial: deps.initial,
    },
  );
  const view = atom<RightCardView>((get) => {
    const prefs = get(prefsAtom);
    const overlay = get(overlayAtom);
    const lent = get(lentAtom);
    if (get(deps.wide) && (prefs.open || lent))
      return { prefs, form: 'docked', peeking: false, lent };
    if (lent) return { prefs, form: 'overlay', peeking: false, lent };
    return { prefs, form: overlay ? 'overlay' : 'none', peeking: overlay === 'peek', lent };
  });

  /** 存储被禁或写满时这一次只在内存里记 */
  function save(next: RightCardPrefs): void {
    prefsPref.set(store, next, storage);
  }

  const stopHistory = store.sub(navigationAtom, () => {
    const page = rightCardPageOf(store.get(navigationAtom).place);
    const prefs = store.get(prefsAtom);
    if (page !== prefs.page) save({ ...prefs, page });
  });

  const stopWide = store.sub(deps.wide, () => {
    if (store.get(deps.wide) || store.get(overlayAtom) === 'peek') store.set(overlayAtom, false);
  });

  return {
    view,
    navigation: atom((get) => get(navigationAtom)),
    history,
    toggle(page) {
      if (!READY_PAGES.has(page)) return;
      const prefs = store.get(prefsAtom);
      const current = store.get(view);
      const closing = !current.peeking && shownPageOf(current) === page;
      store.set(lentAtom, false);
      if (!closing && rightCardPageOf(store.get(navigationAtom).place) !== page)
        history.navigate({ id: page });
      if (store.get(deps.wide)) {
        store.set(overlayAtom, false);
        save({ ...prefs, open: !closing, page });
      } else {
        if (prefs.page !== page) save({ ...prefs, page });
        store.set(overlayAtom, closing ? false : 'open');
      }
    },
    peek(page) {
      if (!READY_PAGES.has(page)) return;
      const current = store.get(view);
      if (current.form !== 'none' && !current.peeking) return;
      if (current.prefs.page !== page) history.navigate({ id: page });
      store.set(overlayAtom, 'peek');
    },
    close() {
      if (store.get(lentAtom)) {
        store.set(lentAtom, false);
        return;
      }
      if (store.get(overlayAtom)) {
        store.set(overlayAtom, false);
        return;
      }
      if (!store.get(deps.wide)) {
        store.set(overlayAtom, false);
        return;
      }
      const prefs = store.get(prefsAtom);
      if (prefs.open) save({ ...prefs, open: false });
    },
    lend(on) {
      if (on) store.set(overlayAtom, false);
      store.set(lentAtom, on);
    },
    setWidth(width) {
      const prefs = store.get(prefsAtom);
      const next = clampCardWidth(width);
      if (next !== prefs.width) save({ ...prefs, width: next });
    },
    dispose() {
      stopHistory();
      stopWide();
    },
  };
}
