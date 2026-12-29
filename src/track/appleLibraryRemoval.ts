import { useSetAtom, useStore } from 'jotai/react';
import { atom } from 'jotai/vanilla';
import { briefNoticeAtom } from '../kit/briefNotice.ts';
import type { Store } from '../kit/store.ts';
import { useService } from '../kit/useService.ts';
import { accountFavoritesKey, type AccountFavoritesService } from '../playback/accountFavorites.ts';
import { appleLibraryKindOf, type AppleLibrary } from '../playback/appleLibrary.ts';
import { appleMusicKey } from '../playback/appleMusic.ts';
import type { FavoriteKind } from '../server/musicFavorites.ts';

/** 等用户确认的批量删除；只有歌曲能多选 */
export interface AppleLibraryRemoval {
  readonly ids: readonly string[];
  /** 确认之后、开始删除之前调 */
  onConfirm?(): void;
}

export const appleLibraryRemovalAtom = atom<AppleLibraryRemoval | null>(null);

/** 逐项从 Apple 账号的资料库删除，喜爱过的一并撤销。写失败时停下，其余的不删 */
export async function removeFromAppleLibrary(
  store: Store,
  library: AppleLibrary,
  account: Pick<AccountFavoritesService, 'has' | 'set'>,
  kind: FavoriteKind,
  ids: readonly string[],
): Promise<void> {
  for (const [done, id] of ids.entries()) {
    const ref = { platform: 'am', id } as const;
    const target = appleLibraryKindOf(kind, ref);
    if (!target) continue;
    if (!(await library.set(target, id, false))) {
      if (done > 0) {
        // `failed` 的提示说更改未生效，前面几项却已经删除
        library.clearFailure();
        store.set(briefNoticeAtom, { text: 'appleLibrary.removeStopped' });
      }
      return;
    }
    if (store.get(account.has('am', kind, id)) && !(await account.set(kind, ref, null, false)))
      return;
  }
}

/** 答从资料库删除的函数：一项直接删，两项以上先由 `AppleLibraryRemovalHost` 确认；已知不在资料库里的跳过 */
export function useAppleLibraryRemoval(): (
  kind: FavoriteKind,
  ids: readonly string[],
  onConfirm?: () => void,
) => void {
  const store = useStore();
  const { library } = useService(appleMusicKey);
  const account = useService(accountFavoritesKey);
  const request = useSetAtom(appleLibraryRemovalAtom);
  return (kind, ids, onConfirm) => {
    const wanted = ids.filter((id) => {
      const target = appleLibraryKindOf(kind, { platform: 'am', id });
      return target && store.get(library.has(target, id)) !== false;
    });
    if (wanted.length > 1) {
      request({ ids: wanted, ...(onConfirm ? { onConfirm } : {}) });
      return;
    }
    onConfirm?.();
    void removeFromAppleLibrary(store, library, account, kind, wanted);
  };
}
