import { useAtomValueRawSync } from 'jotai/react';
import { atom } from 'jotai/vanilla';
import type { MessageKey } from '../i18n/en.ts';
import { useService } from '../kit/useService.ts';
import { accountFavoritesKey, type FavoritePlace } from '../playback/accountFavorites.ts';
import { onlineFavoritesKey } from '../playback/onlineFavorites.ts';
import { favorablePlatformsAtom } from '../playback/musicStatus.ts';
import type { FavoriteItems, FavoriteKind } from '../server/musicFavorites.ts';
import type { MusicRef } from '../server/musicObjects.ts';

/** 收藏键的名字：写到 Apple 账号时用 Apple 的说法 */
export function favoriteLabelKey({ on, star }: Pick<FavoriteControl, 'on' | 'star'>): MessageKey {
  if (star) return on ? 'appleFavorite.remove' : 'appleFavorite.add';
  return on ? 'favorite.remove' : 'favorite.add';
}

const NEVER = atom(false);
const UNKNOWN = atom<boolean | null>(null);
const NO_PLACE = atom<FavoritePlace | null>(null);

export interface FavoriteControl {
  /** 收藏已读到且支持收藏：渲染操作键。在收藏状态就绪前保持占位，避免状态跳变；不支持的平台不渲染 */
  readonly available: boolean;
  readonly on: boolean;
  /** 收藏写到 Apple 账号时为真：那是 Apple 的「喜爱」，照 Apple 画星 */
  readonly star: boolean;
  /** 已收藏的随时能取消；没收藏的要有快照（展示信息）才能收进本地收藏，收进账号不需要 */
  readonly enabled: boolean;
  toggle(): void;
}

/**
 * 一个在线对象此刻的收藏状态与开关。`ref` 是它的身份，`item` 是收藏时存下的快照；曲目的展示信息还没取到、
 * 艺人署名没有引用时，对应给 null。
 * 收藏保存在哪里按平台的收藏保存位置设置；`place` 给了就固定用它，收藏页的本地与账号视图用
 */
export function useFavorite<K extends FavoriteKind>(
  kind: K,
  ref: MusicRef | null,
  item: FavoriteItems[K] | null,
  place?: FavoritePlace,
): FavoriteControl {
  const favorites = useService(onlineFavoritesKey);
  const account = useService(accountFavoritesKey);
  const routed = useAtomValueRawSync(
    ref && !place ? account.placeOf(ref.platform, kind) : NO_PLACE,
  );
  const target = place ?? routed;
  const ready = useAtomValueRawSync(favorites.state).phase === 'ready';
  const localOn = useAtomValueRawSync(ref ? favorites.has(kind, ref) : NEVER);
  const accountOn = useAtomValueRawSync(
    ref && target === 'account' ? account.has(ref.platform, kind, ref.id) : UNKNOWN,
  );
  const favorable = useAtomValueRawSync(favorablePlatformsAtom);
  const created = useAtomValueRawSync(
    ref && kind === 'playlist' && target === 'account'
      ? account.created(ref.platform, ref.id)
      : NEVER,
  );
  if (target === 'account')
    return {
      // 账号自己建的歌单收不进这个账号的收藏，不渲染操作键
      available: ref !== null && accountOn !== null && !created,
      on: accountOn === true,
      star: ref?.platform === 'am',
      enabled: true,
      toggle() {
        if (ref && accountOn !== null) void account.set(kind, ref, item, !accountOn);
      },
    };
  return {
    available: target !== null && ready && ref !== null && (localOn || favorable.has(ref.platform)),
    on: localOn,
    star: false,
    enabled: localOn || item !== null,
    toggle() {
      if (!ref) return;
      if (localOn) void favorites.remove(kind, [ref]);
      else if (item) void favorites.add(kind, [item]);
    },
  };
}
