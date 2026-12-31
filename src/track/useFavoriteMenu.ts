import {
  Add16Regular,
  Heart16Regular,
  HeartBroken16Regular,
  PersonAdd16Regular,
  PersonSubtract16Regular,
  Star16Regular,
  StarOff16Regular,
  Subtract16Regular,
  TextBulletList16Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { createElement } from 'react';
import { translateAtom } from '../i18n/locale.ts';
import type { ContextMenuCommand, ContextMenuEntry } from '../kit/context-menu/contextMenuItems.ts';
import { useService } from '../kit/useService.ts';
import { accountFavoritesKey, type FavoritePlace } from '../playback/accountFavorites.ts';
import { appleLibraryKindOf } from '../playback/appleLibrary.ts';
import { appleMusicKey } from '../playback/appleMusic.ts';
import { platformName } from '../playback/musicPlatforms.ts';
import { favorablePlatformsAtom } from '../playback/musicStatus.ts';
import { onlineFavoritesKey } from '../playback/onlineFavorites.ts';
import type { FavoriteItems, FavoriteKind } from '../server/musicFavorites.ts';
import { isMvTrack, type MusicRef, type MusicTrack } from '../server/musicObjects.ts';
import { useAppleLibraryRemoval } from './appleLibraryRemoval.ts';
import { useFavoriteTo } from './FavoriteToDialog.tsx';

/** 菜单里一个要收藏的对象：身份与快照；曲目的展示信息还没取到时快照为 null */
export interface FavoriteTarget<K extends FavoriteKind> {
  readonly ref: MusicRef;
  readonly item: FavoriteItems[K] | null;
}

/**
 * 右键菜单里的收藏项。「收藏」按各平台的收藏保存位置收藏或取消：所选都已收藏时取消，否则只收还没收的。
 * 所选同属一个登录了、能写回这一类的平台时，右侧可展开「收藏到」（艺人是「关注到」），临时指定本地收藏或账号，不改设置。
 * 平台能写自己建的歌单时，曲目不展开「收藏到」，另有一项打开对话框，歌单也在里面选。
 * 收藏状态还没读到时不出。`place` 给了时「收藏」固定管那一处，收藏页的本地与账号视图用。
 * 账号自己建的歌单收不进这个账号的收藏：保存位置是账号时不出「收藏」，也不出「收藏到」。
 * 登录了 Apple Music、所选都能进它的媒体库时，另跟一项添加或移出
 */
export function useFavoriteMenu(): <K extends FavoriteKind>(
  kind: K,
  targets: readonly FavoriteTarget<K>[],
  place?: FavoritePlace,
) => ContextMenuEntry[] {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const local = useService(onlineFavoritesKey);
  const account = useService(accountFavoritesKey);
  const favorable = useAtomValueRawSync(favorablePlatformsAtom);
  const apple = useService(appleMusicKey);
  const removeFromLibrary = useAppleLibraryRemoval();
  const favoriteTo = useFavoriteTo();
  const appleSignedIn = useAtomValueRawSync(apple.account).status === 'signed-in';
  // 开着的菜单里「添加」与「删除」跟着查询结果换
  useAtomValueRawSync(apple.library.changes);

  /** 所选都已知在媒体库里时给「移出」，否则给「添加」，只添加还不知道在里面的 */
  function library(
    kind: FavoriteKind,
    targets: readonly FavoriteTarget<FavoriteKind>[],
  ): ContextMenuEntry[] {
    const picked = targets.flatMap(({ ref }) => {
      const found = appleLibraryKindOf(kind, ref);
      return found ? [{ kind: found, id: ref.id }] : [];
    });
    if (!appleSignedIn || picked.length !== targets.length) return [];
    for (const item of picked) apple.library.want(item.kind, item.id);
    const added = (item: (typeof picked)[number]) =>
      store.get(apple.library.has(item.kind, item.id)) === true;
    const everyOn = picked.every(added);
    return [
      {
        kind: 'command',
        id: 'apple-library',
        label: t(everyOn ? 'appleLibrary.remove' : 'appleLibrary.add'),
        icon: createElement(everyOn ? Subtract16Regular : Add16Regular),
        onSelect() {
          if (everyOn)
            removeFromLibrary(
              kind,
              picked.map((item) => item.id),
            );
          else
            for (const item of picked)
              if (!added(item)) void apple.library.set(item.kind, item.id, true);
        },
      },
    ];
  }

  return function entries<K extends FavoriteKind>(
    kind: K,
    targets: readonly FavoriteTarget<K>[],
    fixed?: FavoritePlace,
  ): ContextMenuEntry[] {
    if (!targets.length || !local.isReady()) return [];
    /** 在那一处收藏了没有；账号的身份表还没读到时为 null */
    const onAt = (target: FavoriteTarget<K>, place: FavoritePlace) =>
      place === 'local'
        ? local.isFavorite(kind, target.ref)
        : store.get(account.has(target.ref.platform, kind, target.ref.id));
    const own = (target: FavoriteTarget<K>) =>
      kind === 'playlist' && store.get(account.created(target.ref.platform, target.ref.id));
    const states = targets.flatMap((target) => {
      const place = fixed ?? store.get(account.placeOf(target.ref.platform, kind));
      return place === 'account' && own(target)
        ? []
        : [{ target, place, on: place && onAt(target, place) }];
    });
    if (!states.length) return [];
    if (states.some((state) => state.place === null || state.on === null)) return [];
    /** 本地收藏收不进这一项：平台不能重取对象，或缺快照 */
    const localBlocked = (target: FavoriteTarget<K>) =>
      !favorable.has(target.ref.platform) || target.item === null;
    const write = (place: FavoritePlace, picked: readonly FavoriteTarget<K>[], on: boolean) => {
      if (place === 'account') {
        for (const { ref, item } of picked) void account.set(kind, ref, item, on);
      } else if (on) {
        const items = picked.flatMap((target) => (target.item ? [target.item] : []));
        if (items.length) void local.add(kind, items);
      } else
        void local.remove(
          kind,
          picked.map((target) => target.ref),
        );
    };

    const everyOn = states.every((state) => state.on);
    const blocked = everyOn
      ? undefined
      : states.find((state) => !state.on && state.place === 'local' && localBlocked(state.target));
    if (blocked?.target.item === null) return [];
    const many = targets.length > 1;
    // 与 `useFavorite` 的 `star` 一致：所选都写到 Apple 账号时画星、用 Apple 的说法
    const star = states.every(
      (state) => state.place === 'account' && state.target.ref.platform === 'am',
    );
    const follow = kind === 'artist' && !star;
    const main: ContextMenuCommand = {
      kind: 'command',
      id: 'favorite',
      disabled: blocked !== undefined,
      reason: blocked
        ? t('favorite.unsupported', { platform: platformName(t, blocked.target.ref.platform) })
        : undefined,
      label: t(
        follow
          ? everyOn
            ? 'favorite.unfollow'
            : 'favorite.follow'
          : everyOn
            ? many
              ? star
                ? 'appleFavorite.removeSelected'
                : 'favorite.removeSelected'
              : star
                ? 'appleFavorite.remove'
                : 'favorite.remove'
            : many
              ? star
                ? 'appleFavorite.addSelected'
                : 'favorite.addSelected'
              : star
                ? 'appleFavorite.add'
                : 'favorite.add',
      ),
      icon: createElement(
        follow
          ? everyOn
            ? PersonSubtract16Regular
            : PersonAdd16Regular
          : everyOn
            ? star
              ? StarOff16Regular
              : HeartBroken16Regular
            : star
              ? Star16Regular
              : Heart16Regular,
      ),
      onSelect() {
        for (const place of ['local', 'account'] as const) {
          const picked = states
            .filter((state) => state.place === place && (everyOn ? state.on : !state.on))
            .map((state) => state.target);
          if (picked.length) write(place, picked, !everyOn);
        }
      },
    };

    const platform = targets[0]?.ref.platform;
    const choosable =
      !!platform &&
      targets.every((target) => target.ref.platform === platform) &&
      store.get(account.writable(platform, kind)) &&
      !targets.some(own) &&
      targets.every((target) => onAt(target, 'account') !== null);
    if (!platform || !choosable) return [main, ...library(kind, targets)];
    const tracks = targets.flatMap(({ item }): MusicTrack[] =>
      item && 'durationMs' in item && !isMvTrack(item.ref) ? [item] : [],
    );
    if (tracks.length === targets.length && store.get(account.playlistNames(platform)) !== null)
      return [
        main,
        {
          kind: 'command',
          id: 'favorite-to',
          label: t('favoriteTo.open'),
          icon: createElement(TextBulletList16Regular),
          onSelect: () => favoriteTo(platform, tracks),
        },
        ...library(kind, targets),
      ];
    const where = (place: FavoritePlace): ContextMenuEntry => {
      const on = targets.every((target) => onAt(target, place));
      return {
        kind: 'command',
        id: `favorite-in-${place}`,
        label:
          place === 'local'
            ? t('favorite.localPlace')
            : t('favorite.account', { platform: platformName(t, platform) }),
        check: 'checkbox',
        checked: on,
        disabled: !on && place === 'local' && targets.some(localBlocked),
        onSelect: () =>
          write(
            place,
            targets.filter((target) => onAt(target, place) === on),
            !on,
          ),
      };
    };
    return [
      {
        ...main,
        branch: {
          kind: 'submenu',
          id: 'favorite-in',
          label: t(follow ? 'favorite.followIn' : 'favorite.saveTo'),
          items: [where('local'), where('account')],
        },
      },
      ...library(kind, targets),
    ];
  };
}
