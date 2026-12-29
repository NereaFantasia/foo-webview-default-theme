import type { PrimitiveAtom } from 'jotai/vanilla';
import type { NavDirection } from '../motion/pageTransition.ts';
import type { Store } from '../kit/store.ts';

export interface HistoryPlace {
  readonly id: string;
  readonly subject?: string;
}

interface HistoryOptions<P, K> {
  readonly same: (left: P, right: P) => boolean;
  readonly transition: (place: P) => K;
  readonly limit?: number;
  /** 起始记录沿用这个身份：页面按记录存的快照随之共用，地点与来时的过渡仍各自独立 */
  readonly first?: HistoryEntry;
  /** 按刷新前导出的栈重建，停在其中的 `index`；记录都用新身份。为空或下标越界时从 `start` 起 */
  readonly initial?: HistoryStack<P, K>;
}

/** 一个栈的全部记录与当前下标，刷新前导出、刷新后重建用 */
export interface HistoryStack<P, K> {
  readonly index: number;
  readonly entries: readonly StackEntry<P, K>[];
}

export interface StackEntry<P, K> {
  readonly place: P;
  readonly arrivedBy: K;
  /** 各具名槽编码后的快照，按槽名存；读回时由槽自己的编解码校验 */
  readonly snapshots?: Readonly<Record<string, unknown>>;
}

/** 导出时每条另带记录身份，页面按它存的快照据此取出 */
export interface ExportedStack<P, K> extends HistoryStack<P, K> {
  readonly entries: readonly (StackEntry<P, K> & { readonly entry: HistoryEntry })[];
}

/** 历史里的一条记录，对外只当身份用：页面按它登记快照钩子，中央区域按它区分新旧两层 */
export interface HistoryEntry {
  readonly key: number;
}

let lastKey = 0;

// 键全站一个计数：两个栈共用一条记录的身份时，各自新建的记录不会与它撞键，中央区域的层按键区分
function newIdentity(): HistoryEntry {
  return { key: ++lastKey };
}

interface Entry<P, K> {
  /** 对外的身份；两个栈可以共用同一个，`place` 与 `arrivedBy` 各管各的 */
  readonly id: HistoryEntry;
  place: P;
  /** 从上一条走到这一条用的过渡；从这一条后退时反着播 */
  readonly arrivedBy: K;
}

export interface HistoryArrival<K> {
  readonly kind: K;
  readonly direction: NavDirection;
}

export interface HistoryState<P, K> {
  readonly entry: HistoryEntry;
  readonly place: P;
  /** 此刻后退会去的地点，已跳过主体不存在的记录，后退键的悬停提示显示它的名字。没有可后退的记录时为 null */
  readonly previous: P | null;
  readonly next: P | null;
  /** 怎么到的当前这条；打开窗口时的第一条为 null，不播过渡 */
  readonly arrival: HistoryArrival<K> | null;
}

/** 一种带主体的地点的主体钩子。只有要跳过失效主体、要在回来时做动作的地点才登记 */
export interface SubjectHooks {
  /** 同页主体被移走后，用户仍可在原记录里选另一个；列表等独立地点保持原有失效记录 */
  readonly replaceMissing?: boolean;
  /** 页面此刻的主体。去这个地点没指明主体、离开时改写这条记录，都按它 */
  current?(): string | null;
  exists(subject: string): boolean;
  /**
   * 主体的清单已经读回，`exists` 答的是实情。刷新后重建的当前记录等它为真才核对主体在不在；
   * 不给时不核对，页面按直接去这个地点时的样子处理
   */
  settled?(): boolean;
  /** 后退、前进回到这个主体时调，例如在宿主里重新激活那张列表。直接去一个地点时由调用方自己做 */
  enter?(subject: string): void;
}

/** 快照写进刷新记录与读回的方法。读回的是未知值，认不出时答 undefined，这一页按缺省打开 */
export interface SnapshotCodec<S> {
  /** 转成纯 JSON 值：集合写成数组 */
  encode(snapshot: S): unknown;
  decode(value: unknown): S | undefined;
}

/** 放一种快照的地方：页面模块里建一个，快照按记录存在里面，形状由页面自己定 */
export interface SnapshotSlot<S extends object> {
  readonly values: WeakMap<HistoryEntry, S>;
  /** 有名字与编解码的槽，快照随刷新记录写出、读回；名字全站唯一 */
  readonly persist?: { readonly name: string; readonly codec: SnapshotCodec<S> };
}

// 具名槽按名字找到当前的那一个；开发服务器热更新重新执行页面模块时，新建的槽顶替旧的
const persistedSlots = new Map<string, (entry: HistoryEntry) => unknown>();
// 刷新后还没解码的快照：页面模块按需加载，槽建好、页面来取时才解码
const pendingSnapshots = new WeakMap<HistoryEntry, Map<string, unknown>>();

export function createSnapshotSlot<S extends object>(
  persist?: SnapshotSlot<S>['persist'],
): SnapshotSlot<S> {
  const values = new WeakMap<HistoryEntry, S>();
  if (persist)
    persistedSlots.set(persist.name, (entry) => {
      const value = values.get(entry);
      return value === undefined ? undefined : persist.codec.encode(value);
    });
  return persist ? { values, persist } : { values };
}

/** 取一条记录在这个槽里的快照；刷新后第一次取时由槽解码，认不出就当没有 */
export function readSnapshot<S extends object>(
  slot: SnapshotSlot<S>,
  entry: HistoryEntry,
): S | undefined {
  const value = slot.values.get(entry);
  if (value !== undefined || !slot.persist) return value;
  const pending = pendingSnapshots.get(entry);
  const raw = pending?.get(slot.persist.name);
  if (raw === undefined) return undefined;
  pending?.delete(slot.persist.name);
  const decoded = slot.persist.codec.decode(raw);
  if (decoded !== undefined) slot.values.set(entry, decoded);
  return decoded;
}

// 还没解码的原样带上：那一页刷新后没打开过，再刷新一次也不丢
function exportSnapshots(entry: HistoryEntry): Readonly<Record<string, unknown>> | undefined {
  const out: Record<string, unknown> = Object.fromEntries(pendingSnapshots.get(entry) ?? []);
  for (const [name, encode] of persistedSlots) {
    const encoded = encode(entry);
    if (encoded !== undefined) out[name] = encoded;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export interface SnapshotHooks<S extends object> {
  capture(): S;
  restore(snapshot: S): void;
}

export interface ReplaceOptions {
  /** 新的这条沿用这个身份：把另一个栈里的记录交过来接着用，它的页面快照随之跟过来 */
  readonly entry?: HistoryEntry;
  /** 按离开原来这条记录来播过渡，与从它后退一样；缺省不播 */
  readonly leave?: boolean;
}

export interface HistoryService<P extends HistoryPlace, K extends string> {
  /** 去一个地点：与当前相同就不记；否则丢掉前进的部分再记一条。过渡缺省按地点层级定 */
  navigate(place: P, kind?: K): void;
  /** 改写当前页面，不新增记录；用于当前对象失效后的回退，或把另一个栈的记录交过来 */
  replace(place: P, options?: ReplaceOptions): void;
  /** 此刻后退或前进会去的那一条，已跳过主体不在的记录；去不了为 null。不动历史 */
  peek(direction: NavDirection): { readonly entry: HistoryEntry; readonly place: P } | null;
  /** 取一次当前记录的页面快照，不离开它；把这条记录交给别的栈之前调 */
  captureCurrent(): void;
  /**
   * 全部记录与当前下标，带上具名槽的快照：当前这条先按页面此刻的主体改写、先取一次快照。
   * 刷新前与保存重启记录时导出，交给 `initial` 重建
   */
  exportStack(): ExportedStack<P, K>;
  /**
   * 对当前记录的主体再调一次 `enter`。一个栈从停着变成在用时调：停着的这段时间，主体的主人侧的状态
   * （例如宿主里激活的那张列表）可能被别处改走
   */
  reenter(): void;
  /** 退到上一条还在的记录，跳过主体已经不在的；一条都没有时返回 false，哪儿也不去 */
  back(): boolean;
  forward(): boolean;
  /** 登记一种地点的主体钩子，返回注销函数 */
  registerSubject(id: P['id'], hooks: SubjectHooks): () => void;
  /**
   * 主体的集合变了（列表删了、专辑移出媒体库、宿主激活了别的列表）时由主体的主人调：当前这条按页面
   * 此刻的主体改写（规则同离开时），再重算后退、前进会去哪
   */
  subjectsChanged(): void;
  /**
   * 为一条记录登记一份快照钩子，返回注销函数；同一条记录可以登记多份，各用各的槽
   * 登记时这条正是当前记录、槽里存着它的快照，就立即交还，每回到一次每个槽只交还一次；
   * 离开这条时取。没登记的页面离开时不取，已存的快照留着等下一次
   */
  registerSnapshot<S extends object>(
    entry: HistoryEntry,
    slot: SnapshotSlot<S>,
    hooks: SnapshotHooks<S>,
  ): () => void;
}

interface Binding {
  readonly slot: object;
  capture(): void;
  restore(): void;
}

export function startHistory<P extends HistoryPlace, K extends string>(
  store: Store,
  stateAtom: PrimitiveAtom<HistoryState<P, K>>,
  start: P,
  options: HistoryOptions<P, K>,
): HistoryService<P, K> {
  const { same, transition, limit = 50, initial } = options;
  const restoring =
    initial !== undefined &&
    initial.entries.length > 0 &&
    initial.index >= 0 &&
    initial.index < initial.entries.length;
  let entries: Entry<P, K>[] = restoring
    ? initial.entries.map(({ place, arrivedBy, snapshots }) => {
        const id = newIdentity();
        if (snapshots) pendingSnapshots.set(id, new Map(Object.entries(snapshots)));
        return { id, place, arrivedBy };
      })
    : [{ id: options.first ?? newIdentity(), place: start, arrivedBy: transition(start) }];
  let index = restoring ? initial.index : 0;
  // 重建的当前记录带主体时，等主体的主人读回清单再核对一次，不在就退到还在的记录
  let unchecked = restoring && entries[index]?.place.subject !== undefined;
  const subjects = new Map<P['id'], SubjectHooks>();
  const bindings = new Map<HistoryEntry, Set<Binding>>();
  // 这一次回到当前记录之后已经交还过快照的槽
  let restored = new WeakSet<object>();
  // 后退、前进进行中：`enter` 会让主体的主人同步改状态、回调 `subjectsChanged`，这时改写或删记录会让
  // 已算好的去向指错。进行中只记一笔，到达之后再按新的当前记录同步
  let stepping = false;
  let syncPending = false;

  const at = (i: number): Entry<P, K> => {
    const entry = entries[i];
    if (!entry) throw new Error(`历史下标越界：${i}`);
    return entry;
  };

  function reachable(entry: Entry<P, K>): boolean {
    const { id, subject } = entry.place;
    return subject === undefined || (subjects.get(id)?.exists(subject) ?? true);
  }

  function targetOf(direction: NavDirection): number | null {
    const delta = direction === 'back' ? -1 : 1;
    let target = index + delta;
    while (target >= 0 && target < entries.length && !reachable(at(target))) target += delta;
    return target >= 0 && target < entries.length ? target : null;
  }

  function placeAt(target: number | null): P | null {
    return target === null ? null : at(target).place;
  }

  // 算出来与现有的一样就不写，读历史的组件不必跟着重渲染
  function publish(arrival: HistoryArrival<K> | null): void {
    const entry = at(index);
    const next: HistoryState<P, K> = {
      entry: entry.id,
      place: entry.place,
      previous: placeAt(targetOf('back')),
      next: placeAt(targetOf('forward')),
      arrival,
    };
    const previous = store.get(stateAtom);
    const equal = (a: P | null, b: P | null) => (a === null || b === null ? a === b : same(a, b));
    if (
      previous.entry !== next.entry ||
      !same(previous.place, next.place) ||
      !equal(previous.previous, next.previous) ||
      !equal(previous.next, next.next) ||
      previous.arrival?.kind !== next.arrival?.kind ||
      previous.arrival?.direction !== next.arrival?.direction
    )
      store.set(stateAtom, next);
  }

  function withSubject(place: P): P {
    if (place.subject !== undefined) return place;
    const subject = subjects.get(place.id)?.current?.() ?? null;
    return subject === null ? place : { ...place, subject };
  }

  // 主体可能在历史之外被换掉（宿主激活了另一张列表），离开或比较之前按页面此刻的主体改写当前这条
  // 这条原来的主体已经不在（列表删了）时不改写：页面此刻的主体已是另一张（删的是活动列表时会切到
  // 落在同一位的那张），改过去等于把记录挪到了另一个地点；留着原主体，后退、前进时按「主体不在就跳过」
  // 越过它。改写后，后退、前进会去的那条（已跳过主体不在的）与它同一地点时，去掉那一条，免得原地不动；
  // 当前这条留着，它的快照最新
  function syncSubject(): void {
    const entry = at(index);
    const hooks = subjects.get(entry.place.id);
    const subject = hooks?.current?.() ?? null;
    if (subject === null || subject === entry.place.subject) return;
    const own = entry.place.subject;
    if (own !== undefined && hooks && !hooks.exists(own) && !hooks.replaceMissing) return;
    entry.place = { ...entry.place, subject };
    coalesce();
  }

  function coalesce(): void {
    const entry = at(index);
    const next = targetOf('forward');
    if (next !== null && same(at(next).place, entry.place)) entries.splice(next, 1);
    const previous = targetOf('back');
    if (previous !== null && same(at(previous).place, entry.place)) {
      entries.splice(previous, 1);
      index -= 1;
    }
  }

  function capture(entry: Entry<P, K>): void {
    for (const binding of bindings.get(entry.id) ?? []) binding.capture();
  }

  function restoreOnce(binding: Binding): void {
    if (restored.has(binding.slot)) return;
    restored.add(binding.slot);
    binding.restore();
  }

  function arrive(target: number, arrival: HistoryArrival<K> | null): void {
    index = target;
    restored = new WeakSet();
    const entry = at(index);
    for (const binding of bindings.get(entry.id) ?? []) restoreOnce(binding);
    publish(arrival);
  }

  function enterSubject(place: P): void {
    const { id, subject } = place;
    if (subject === undefined) return;
    stepping = true;
    try {
      subjects.get(id)?.enter?.(subject);
    } finally {
      stepping = false;
    }
  }

  // `enter` 进行中记下的那一笔，到达之后再按新的当前记录同步
  function settlePending(): void {
    if (!syncPending) return;
    syncPending = false;
    syncSubject();
    publish(store.get(stateAtom).arrival);
  }

  function step(direction: NavDirection): boolean {
    syncSubject();
    const target = targetOf(direction);
    if (target === null) return false;
    const leaving = at(index);
    capture(leaving);
    const kind = direction === 'back' ? leaving.arrivedBy : at(target).arrivedBy;
    enterSubject(at(target).place);
    arrive(target, { kind, direction });
    settlePending();
    return true;
  }

  function checkRestored(): void {
    if (!unchecked) return;
    const { id, subject } = at(index).place;
    const hooks = subjects.get(id);
    if (subject === undefined || !hooks) return;
    if (!hooks.settled) {
      unchecked = false;
      return;
    }
    if (!hooks.settled()) return;
    unchecked = false;
    if (hooks.exists(subject)) {
      enterSubject(at(index).place);
      return;
    }
    const target = targetOf('back');
    if (target !== null) {
      enterSubject(at(target).place);
      arrive(target, null);
      return;
    }
    entries[index] = { id: newIdentity(), place: start, arrivedBy: transition(start) };
    arrive(index, null);
  }

  publish(null);

  return {
    navigate(requested, kind = transition(requested)) {
      const place = withSubject(requested);
      syncSubject();
      const leaving = at(index);
      if (same(place, leaving.place)) {
        publish(store.get(stateAtom).arrival);
        return;
      }
      capture(leaving);
      const kept = [...entries.slice(0, index + 1), { id: newIdentity(), place, arrivedBy: kind }];
      entries = kept.slice(Math.max(0, kept.length - limit));
      arrive(entries.length - 1, { kind, direction: 'forward' });
    },
    replace(place, replaceOptions) {
      const leaving = at(index);
      capture(leaving);
      entries[index] = {
        id: replaceOptions?.entry ?? newIdentity(),
        place,
        arrivedBy: leaving.arrivedBy,
      };
      coalesce();
      arrive(index, replaceOptions?.leave ? { kind: leaving.arrivedBy, direction: 'back' } : null);
    },
    peek(direction) {
      const target = targetOf(direction);
      if (target === null) return null;
      const entry = at(target);
      return { entry: entry.id, place: entry.place };
    },
    captureCurrent: () => capture(at(index)),
    exportStack() {
      syncSubject();
      publish(store.get(stateAtom).arrival);
      capture(at(index));
      return {
        index,
        entries: entries.map((entry) => {
          const snapshots = exportSnapshots(entry.id);
          return {
            entry: entry.id,
            place: entry.place,
            arrivedBy: entry.arrivedBy,
            ...(snapshots ? { snapshots } : {}),
          };
        }),
      };
    },
    reenter() {
      enterSubject(at(index).place);
      settlePending();
    },
    back: () => step('back'),
    forward: () => step('forward'),
    registerSubject(id, hooks) {
      subjects.set(id, hooks);
      checkRestored();
      publish(store.get(stateAtom).arrival);
      return () => {
        if (subjects.get(id) === hooks) subjects.delete(id);
      };
    },
    subjectsChanged() {
      if (stepping) {
        syncPending = true;
        return;
      }
      syncSubject();
      checkRestored();
      publish(store.get(stateAtom).arrival);
    },
    registerSnapshot(entry, slot, hooks) {
      const binding: Binding = {
        slot,
        capture: () => slot.values.set(entry, hooks.capture()),
        restore: () => {
          const snapshot = readSnapshot(slot, entry);
          if (snapshot) hooks.restore(snapshot);
        },
      };
      let set = bindings.get(entry);
      if (!set) bindings.set(entry, (set = new Set()));
      set.add(binding);
      if (entry === at(index).id) restoreOnce(binding);
      return () => {
        set.delete(binding);
        if (set.size === 0 && bindings.get(entry) === set) bindings.delete(entry);
      };
    },
  };
}
