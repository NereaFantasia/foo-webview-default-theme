import { atom, type Atom, type PrimitiveAtom } from 'jotai/vanilla';
import type { Store } from '../../kit/store.ts';
import {
  EMPTY_SONGS_ROWS,
  startSongsRows,
  type SongsRowsFace,
  type SongsRowsState,
} from './songsRows.ts';

export interface FacetBaseService {
  /**
   * 换一份条件：`query` 是分面以外的条件拼成的查询，null 是没有条件；`picked` 是此刻勾没勾分面。没勾时表格的
   * 那一份就是，不重复问宿主
   */
  request(query: string | null, picked: boolean, delay?: number): void;
  /** 有界面要看时调，返回放手函数；没人要时不为它另问宿主 */
  acquire(): () => void;
  dispose(): void;
}

/**
 * 满足分面以外各项条件的曲目，筛选界面在它们里面数各个取值，写进 `target`；null 是没有条件。换了条件、宿主还没
 * 答完时沿用上一份。`rows` 是表格的那一份
 */
export function startFacetBase(
  store: Store,
  host: SongsRowsFace,
  rows: Atom<SongsRowsState>,
  target: PrimitiveAtom<readonly string[] | null>,
): FacetBaseService {
  const ownAtom = atom<SongsRowsState>(EMPTY_SONGS_ROWS);
  const own = startSongsRows(store, host, ownAtom);
  let wanted: string | null = null;
  const sync = () => {
    if (wanted === null) {
      store.set(target, null);
      return;
    }
    const answered = [store.get(rows), store.get(ownAtom)].find(
      (state) => state.answered?.query === wanted,
    );
    if (answered) store.set(target, answered.handles);
  };
  sync();
  const offRows = store.sub(rows, sync);
  const offOwn = store.sub(ownAtom, sync);
  return {
    request(query, picked, delay = 0) {
      wanted = query;
      if (query !== null && picked) own.request({ query, sort: '', descending: false }, delay);
      sync();
    },
    acquire: () => own.acquire(),
    dispose() {
      offRows();
      offOwn();
      own.dispose();
    },
  };
}
