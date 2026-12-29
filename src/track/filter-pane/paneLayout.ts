import type { Atom } from 'jotai/vanilla';
import { choiceSet } from '../../kit/jsonRead.ts';
import { defineLocalPref, type PrefStorage } from '../../kit/localPref.ts';
import type { Store } from '../../kit/store.ts';

/** 一个页面的筛选栏各节怎么排：从上到下的次序（也是联动收窄的次序）与折叠起来的几节，存在本机 */
export interface PaneLayout<T extends string> {
  readonly order: Atom<readonly T[]>;
  readonly folded: Atom<ReadonlySet<T>>;
  load(store: Store, storage?: PrefStorage | null): void;
  setOrder(store: Store, order: readonly T[], storage?: PrefStorage | null): void;
  /** 折叠或展开一节 */
  toggle(store: Store, facet: T, storage?: PrefStorage | null): void;
}

/** 页面用 `area` 区分存储键；`facets` 是这一页有的几节，按缺省次序 */
export function definePaneLayout<T extends string>(
  area: string,
  facets: readonly T[],
): PaneLayout<T> {
  const read = (raw: string) => choiceSet(facets, raw.split(',')) ?? new Set<T>();
  const order = defineLocalPref<readonly T[]>({
    key: `default-theme.${area}-filter-order.v1`,
    fallback: facets,
    // 缺了的接在后面，各节总是齐的
    parse: (raw) => [...new Set([...read(raw), ...facets])],
    format: (value) => value.join(','),
  });
  const folded = defineLocalPref<ReadonlySet<T>>({
    key: `default-theme.${area}-filter-folded.v1`,
    fallback: new Set(),
    parse: read,
    format: (value) => [...value].join(','),
  });
  return {
    order: order.atom,
    folded: folded.atom,
    load(store, storage) {
      order.load(store, storage);
      folded.load(store, storage);
    },
    setOrder: (store, value, storage) => void order.set(store, value, storage),
    toggle(store, facet, storage) {
      const next = new Set(store.get(folded.atom));
      if (!next.delete(facet)) next.add(facet);
      folded.set(store, next, storage);
    },
  };
}
