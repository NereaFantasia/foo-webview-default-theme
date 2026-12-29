import { atom, type Atom } from 'jotai/vanilla';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useMemo } from 'react';
import { windowReturnsAtom } from '../../host/windowActivity.ts';
import { useService } from '../../kit/useService.ts';
import { accountFavoritesKey, type AccountFavoritesRead } from '../../playback/accountFavorites.ts';
import { FAVORITE_KINDS, type FavoriteKind } from '../../server/musicFavorites.ts';
import type { AccountSource } from './FavoritesSourceMenu.tsx';

export type AccountFavoritesReads = { readonly [K in FavoriteKind]: AccountFavoritesRead<K> };

const idle = { phase: 'idle', failure: null, entries: [], total: null } as const;
const NO_KEYS = atom<ReadonlySet<string> | null>(null);
const NONE: ReadonlySet<string> = new Set();
// 看本地收藏时订阅的占位，免得按来源有条件地调用 hook
const IDLE = {
  track: atom<AccountFavoritesRead<'track'>>(idle),
  album: atom<AccountFavoritesRead<'album'>>(idle),
  artist: atom<AccountFavoritesRead<'artist'>>(idle),
  playlist: atom<AccountFavoritesRead<'playlist'>>(idle),
};

/**
 * 收藏页看某个平台的账号收藏或云端媒体库时的四类条目；`source` 为 null（看本地收藏）时答 null。
 * 能读的种类一打开就都读：各页签要写个数，播放全部要曲目
 */
export function useAccountFavorites(
  source: Pick<AccountSource, 'platform' | 'library' | 'kinds'> | null,
  kind: FavoriteKind,
): {
  readonly reads: AccountFavoritesReads;
  /** 当前页签那一类里，还列着、账号里已经取消了的对象 ID；自己建的歌单不算。账号的身份表没读到时为空 */
  readonly removed: ReadonlySet<string>;
  retry(): void;
} | null {
  const service = useService(accountFavoritesKey);
  // 回到窗口时放手再要一次：先照旧显示，后台重读，在手机等别处改过的收藏随即出现
  const returns = useAtomValueRawSync(windowReturnsAtom);
  const { platform = null, library = false } = source ?? {};
  const read = <K extends FavoriteKind>(item: K, idleRead: Atom<AccountFavoritesRead<K>>) =>
    platform ? service.read(platform, item, library) : idleRead;
  const track = useAtomValueRawSync(read('track', IDLE.track));
  const album = useAtomValueRawSync(read('album', IDLE.album));
  const artist = useAtomValueRawSync(read('artist', IDLE.artist));
  const playlist = useAtomValueRawSync(read('playlist', IDLE.playlist));
  // 状态重读时种类是新的数组，按内容比较，免得在途的读取作废重来
  const wanted = FAVORITE_KINDS.filter((item) => source?.kinds.includes(item)).join();
  useEffect(() => {
    if (!platform) return;
    const releases = FAVORITE_KINDS.filter((item) => wanted.split(',').includes(item)).map((item) =>
      service.want(platform, item, library),
    );
    return () => releases.forEach((release) => release());
  }, [service, platform, library, wanted, returns]);
  // 身份表只管收藏，看媒体库时没有「已取消」
  const keys = useAtomValueRawSync(platform && !library ? service.keys(platform, kind) : NO_KEYS);
  const entries = { track, album, artist, playlist }[kind].entries;
  const removed = useMemo(
    () =>
      keys
        ? new Set(
            entries.flatMap((entry) =>
              entry.created || keys.has(entry.item.ref.id) ? [] : [entry.item.ref.id],
            ),
          )
        : NONE,
    [keys, entries],
  );
  if (!platform) return null;
  return {
    reads: { track, album, artist, playlist },
    removed,
    retry: () => service.retry(platform, kind, library),
  };
}
