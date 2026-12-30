import { atom, type Atom } from 'jotai/vanilla';
import { serviceKey } from '../kit/serviceKey.ts';
import type { Store } from '../kit/store.ts';
import {
  ALBUM_LOOKUPS_BATCH,
  readAlbumLookupsPage,
  type AlbumLookupRow,
} from './albumLookupsProtocol.ts';
import type { BackendConnection } from './backendConnection.ts';
import { readStoreUsage, type StoreUsage } from './storeUsage.ts';

/** 本地服务里补全专辑信息的查找记录。各方法在本地服务没连着、出错或应答不合格时拒绝 */
export interface AlbumLookupsClient {
  /** 每清空一次就加一 */
  readonly cleared: Atom<number>;
  load(): Promise<readonly AlbumLookupRow[]>;
  save(rows: readonly AlbumLookupRow[]): Promise<void>;
  usage(): Promise<StoreUsage>;
  clear(): Promise<void>;
}

export const albumLookupsKey = serviceKey<AlbumLookupsClient>('albumLookups');

const REQUEST_TIMEOUT_MS = 10_000;

export function startAlbumLookups(
  store: Store,
  backend: Pick<BackendConnection, 'request'>,
): AlbumLookupsClient {
  const cleared = atom(0);
  const send = (action: string, body: unknown) =>
    backend.request(`/album-lookups/${action}`, body, { timeoutMs: REQUEST_TIMEOUT_MS });
  return {
    cleared: atom((get) => get(cleared)),
    async load() {
      const rows: AlbumLookupRow[] = [];
      let after: string | null = '';
      while (after !== null) {
        const page = readAlbumLookupsPage(await send('page', { after }));
        if (!page) throw new Error('专辑查找记录的应答无效');
        rows.push(...page.rows);
        after = page.next;
      }
      return rows;
    },
    async save(rows) {
      for (let at = 0; at < rows.length; at += ALBUM_LOOKUPS_BATCH)
        await send('put', { rows: rows.slice(at, at + ALBUM_LOOKUPS_BATCH) });
    },
    async usage() {
      const usage = readStoreUsage(await send('stats', {}));
      if (!usage) throw new Error('专辑查找记录的占用无效');
      return usage;
    },
    async clear() {
      await send('clear', {});
      store.set(cleared, (count) => count + 1);
    },
  };
}
