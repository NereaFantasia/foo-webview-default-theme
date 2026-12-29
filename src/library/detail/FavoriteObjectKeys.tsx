import { Button, mergeClasses } from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import {
  Add16Regular,
  Add20Regular,
  Add24Regular,
  Checkmark16Regular,
  Checkmark20Regular,
  Checkmark24Regular,
  Star24Filled,
  Star24Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../../i18n/locale.ts';
import type { FavoriteKind } from '../../server/musicFavorites.ts';
import type {
  MusicAlbum,
  MusicArtist,
  MusicPlaylist,
  MusicRef,
  MusicTrack,
} from '../../server/musicObjects.ts';
import { FavoriteGlyph, STAR_GOLD } from '../../track/FavoriteGlyph.tsx';
import { appleLibraryKindOf } from '../../playback/appleLibrary.ts';
import { useAppleLibrary, type AppleLibraryItem } from '../../track/useAppleLibrary.ts';
import { favoriteLabelKey, useFavorite, type FavoriteControl } from '../../track/useFavorite.ts';
import { useDetailHeaderStyles } from './DetailHeader.tsx';
import styles from './FavoriteObjectKeys.module.css';

/** 专辑、歌单、单曲页头的收藏键：心形 24，收藏了是红色实心；写到 Apple 账号时是星 */
function HeaderHeart({
  favorite,
  className,
}: {
  readonly favorite: FavoriteControl;
  /** 与同排的键同一份尺寸与颜色 */
  readonly className: string;
}) {
  const t = useAtomValueRawSync(translateAtom);
  if (!favorite.available) return null;
  const label = t(favoriteLabelKey(favorite));
  return (
    <Tooltip content={label} relationship="label">
      <Button
        appearance="subtle"
        shape="circular"
        className={className}
        icon={{
          className: favorite.on && !favorite.star ? styles.heart : undefined,
          children: <FavoriteGlyph favorite={favorite} size={24} />,
        }}
        aria-label={label}
        disabled={!favorite.enabled}
        data-favorite={favorite.on || undefined}
        data-detail-favorite
        onClick={favorite.toggle}
      />
    </Tooltip>
  );
}

/** 页头收藏键左边的 Apple 媒体库键：没加时是加号，加过的画勾、点了没有动作；还没问到时不出 */
function HeaderLibraryKey({
  target,
  className,
}: {
  readonly target: AppleLibraryItem;
  readonly className: string;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const { on, add } = useAppleLibrary(target);
  if (on === null) return null;
  const label = t(on ? 'appleLibrary.added' : 'appleLibrary.add');
  return (
    <Tooltip content={label} relationship="label">
      <Button
        appearance="subtle"
        shape="circular"
        className={className}
        icon={on ? <Checkmark24Regular /> : <Add24Regular />}
        aria-label={label}
        aria-disabled={on || undefined}
        onClick={on ? undefined : add}
      />
    </Tooltip>
  );
}

/**
 * 页头的收藏键组：能进 Apple 资料库的对象多一个资料库键。Apple 的专辑与歌单页头没有喜爱键，与 Apple 一致：
 * 喜爱在「更多」菜单里，喜爱了的在标题后跟一颗星
 */
function HeaderKeys({
  kind,
  target,
  favorite,
  className,
}: {
  readonly kind: FavoriteKind;
  readonly target: MusicRef;
  readonly favorite: FavoriteControl;
  readonly className: string;
}) {
  const libraryKind = appleLibraryKindOf(kind, target);
  return (
    <>
      {libraryKind && (
        <HeaderLibraryKey target={{ kind: libraryKind, id: target.id }} className={className} />
      )}
      {(kind === 'track' || !favorite.star) && (
        <HeaderHeart favorite={favorite} className={className} />
      )}
    </>
  );
}

export function FavoriteAlbumKey({
  album,
  className,
}: {
  readonly album: MusicAlbum;
  readonly className: string;
}) {
  const favorite = useFavorite('album', album.ref, album);
  return <HeaderKeys kind="album" target={album.ref} favorite={favorite} className={className} />;
}

export function FavoriteTrackKey({
  track,
  className,
}: {
  readonly track: MusicTrack;
  readonly className: string;
}) {
  const favorite = useFavorite('track', track.ref, track);
  return <HeaderKeys kind="track" target={track.ref} favorite={favorite} className={className} />;
}

export function FavoritePlaylistKey({
  playlist,
  className,
}: {
  readonly playlist: MusicPlaylist;
  readonly className: string;
}) {
  const favorite = useFavorite('playlist', playlist.ref, playlist);
  return (
    <HeaderKeys kind="playlist" target={playlist.ref} favorite={favorite} className={className} />
  );
}

/** 艺人名字后的关注键：24 的圆形小键，加号是未关注，勾是已关注 */
export function FollowKey({ artist }: { readonly artist: MusicArtist }) {
  const t = useAtomValueRawSync(translateAtom);
  const favorite = useFavorite('artist', artist.ref, artist);
  if (!favorite.available) return null;
  // Apple 账号上没有关注，艺人也是「喜爱」
  const label = t(
    favorite.star
      ? favoriteLabelKey(favorite)
      : favorite.on
        ? 'favorite.unfollow'
        : 'favorite.follow',
  );
  return (
    <Tooltip content={label} relationship="label">
      <button
        type="button"
        className={styles.follow}
        aria-label={label}
        disabled={!favorite.enabled}
        data-followed={favorite.on || undefined}
        data-detail-follow
        onClick={(event) => {
          event.stopPropagation();
          favorite.toggle();
        }}
      >
        {favorite.star ? (
          <FavoriteGlyph favorite={favorite} size={16} />
        ) : favorite.on ? (
          <Checkmark16Regular />
        ) : (
          <Add16Regular />
        )}
      </button>
    </Tooltip>
  );
}

/**
 * 艺人页头的关注键：宽档带字，窄档只留图标；已关注靠勾与字分辨。写到 Apple 账号时是「喜爱」，
 * 与 Apple 一致只画一颗星
 */
export function FollowHeroKey({
  artist,
  labelled,
}: {
  readonly artist: MusicArtist;
  readonly labelled: boolean;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const classes = useDetailHeaderStyles();
  const favorite = useFavorite('artist', artist.ref, artist);
  if (!favorite.available) return null;
  const action = t(
    favorite.star
      ? favoriteLabelKey(favorite)
      : favorite.on
        ? 'favorite.unfollow'
        : 'favorite.follow',
  );
  const wide = labelled && !favorite.star;
  const [On, Off] = favorite.star
    ? [Star24Filled, Star24Regular]
    : wide
      ? [Checkmark20Regular, Add20Regular]
      : [Checkmark24Regular, Add24Regular];
  return (
    <Tooltip content={action} relationship="label">
      <Button
        appearance="subtle"
        shape="circular"
        className={mergeClasses(classes.key, wide && classes.labelledKey)}
        icon={{
          className: favorite.on ? styles.heroFollowed : undefined,
          children: favorite.on ? (
            <On primaryFill={favorite.star ? STAR_GOLD : 'currentColor'} />
          ) : (
            <Off />
          ),
        }}
        aria-label={action}
        disabled={!favorite.enabled}
        data-followed={favorite.on || undefined}
        data-artist-follow
        onClick={favorite.toggle}
      >
        {wide ? t(favorite.on ? 'favorite.following' : 'favorite.follow') : undefined}
      </Button>
    </Tooltip>
  );
}
