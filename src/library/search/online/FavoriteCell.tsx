import { Add16Regular, Checkmark16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../../../i18n/locale.ts';
import type { FavoritePlace } from '../../../playback/accountFavorites.ts';
import { appleLibraryKindOf } from '../../../playback/appleLibrary.ts';
import type { MusicTrack } from '../../../server/musicObjects.ts';
import { FavoriteGlyph } from '../../../track/FavoriteGlyph.tsx';
import { useAppleLibrary, type AppleLibraryItem } from '../../../track/useAppleLibrary.ts';
import { favoriteLabelKey, useFavorite } from '../../../track/useFavorite.ts';
import styles from './FavoriteCell.module.css';

/** 加进 Apple 媒体库：没加时是加号键，加过的只画勾；还没问到时留着位置。`always` 为真时加号常显 */
function LibraryCell({
  target,
  always,
}: {
  readonly target: AppleLibraryItem;
  readonly always: boolean;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const { on, add } = useAppleLibrary(target);
  if (on === null) return <span className={styles.blank} />;
  const label = t(on ? 'appleLibrary.added' : 'appleLibrary.add');
  if (on)
    return (
      <span className={styles.cell} role="img" aria-label={label} data-tip={label}>
        <Checkmark16Regular />
      </span>
    );
  return (
    <button
      type="button"
      tabIndex={-1}
      className={styles.cell}
      aria-label={label}
      data-tip={label}
      data-always={always || undefined}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        add();
      }}
    >
      <Add16Regular />
    </button>
  );
}

/**
 * 在线曲目表里的收藏键，Apple 曲目在它左边多一个媒体库键。收藏还没读到时只占格子，不画键。
 * 给了 `place` 时固定管那一处，没收藏的空心与没加的加号也常显：收藏页里取消过、删除过，还留着的行靠它们让人看见、点回来
 */
export function FavoriteCell({
  track,
  place,
  offerAdd = false,
  libraryKey = true,
}: {
  readonly track: MusicTrack;
  readonly place?: FavoritePlace | undefined;
  /** 媒体库的加号常显 */
  readonly offerAdd?: boolean;
  /** 为假时不画媒体库键 */
  readonly libraryKey?: boolean;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const favorite = useFavorite('track', track.ref, track, place);
  const always = place !== undefined;
  // 本地收藏视图不放账号的媒体库键，那里收藏列旁是平台列，放不下两个键
  const libraryKind =
    place === 'local' || !libraryKey ? null : appleLibraryKindOf('track', track.ref);
  const label = t(favoriteLabelKey(favorite));
  const key = favorite.available ? (
    <button
      type="button"
      tabIndex={-1}
      className={styles.cell}
      aria-label={label}
      data-tip={label}
      data-favorite={favorite.on || undefined}
      data-star={favorite.star || undefined}
      data-always={always || undefined}
      data-online-favorite
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        favorite.toggle();
      }}
    >
      <FavoriteGlyph favorite={favorite} size={16} />
    </button>
  ) : (
    <span />
  );
  if (!libraryKind) return key;
  return (
    <span className={styles.pair}>
      <LibraryCell target={{ kind: libraryKind, id: track.ref.id }} always={always || offerAdd} />
      {key}
    </span>
  );
}
