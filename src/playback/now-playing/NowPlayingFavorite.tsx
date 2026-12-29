import { Tooltip } from '../../kit/Tooltip.tsx';
import { mergeClasses } from '@fluentui/react-components';
import { Add16Regular, Checkmark16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../../i18n/locale.ts';
import { appleLibraryKindOf } from '../appleLibrary.ts';
import { onlineInfoOf, onlineRefOf, onlineTracksAtom } from '../onlineTracks.ts';
import { FavoriteGlyph } from '../../track/FavoriteGlyph.tsx';
import { useAppleLibrary, type AppleLibraryItem } from '../../track/useAppleLibrary.ts';
import { favoriteLabelKey, useFavorite } from '../../track/useFavorite.ts';
import { PLAYER_KEY_ATTR } from '../controls/playerFocus.ts';
import styles from './NowPlayingFavorite.module.css';

/**
 * 播放栏里跟着曲目信息的收藏键，放在星级的位置：在线曲目没有星级，这里本来是空的。本地曲目、还没读到收藏时不画。
 * 这一行此刻写的是哪一首由调用方定：换曲退场期间还是上一首，心形跟着字走
 *
 * `asKey`：按播放栏键组里的键画，尺寸放大，没收藏也一直显示，不带媒体库键
 */
export function NowPlayingFavorite({
  path,
  asKey = false,
}: {
  readonly path: string | undefined;
  readonly asKey?: boolean;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const infos = useAtomValueRawSync(onlineTracksAtom);
  const ref = path ? onlineRefOf(path) : null;
  const favorite = useFavorite('track', ref, path ? onlineInfoOf(path, infos) : null);
  const libraryKind = ref && appleLibraryKindOf('track', ref);
  const label = t(favoriteLabelKey(favorite));
  const key = favorite.available && (
    <Tooltip content={label} relationship="label">
      <button
        type="button"
        className={mergeClasses(styles.mark, asKey && styles.key)}
        aria-label={label}
        disabled={!favorite.enabled}
        data-favorite={favorite.on || undefined}
        data-star={favorite.star || undefined}
        {...{ [PLAYER_KEY_ATTR]: 'favorite' }}
        onClick={favorite.toggle}
      >
        <FavoriteGlyph favorite={favorite} size={asKey ? 20 : 16} />
      </button>
    </Tooltip>
  );
  return (
    <>
      {!asKey && ref && libraryKind && <LibraryMark target={{ kind: libraryKind, id: ref.id }} />}
      {key}
    </>
  );
}

/** 收藏键左边的 Apple 媒体库键：没加时是加号，加过的画勾、点了没有动作；还没问到时不画 */
function LibraryMark({ target }: { readonly target: AppleLibraryItem }) {
  const t = useAtomValueRawSync(translateAtom);
  const { on, add } = useAppleLibrary(target);
  if (on === null) return null;
  const label = t(on ? 'appleLibrary.added' : 'appleLibrary.add');
  return (
    <Tooltip content={label} relationship="label">
      <button
        type="button"
        className={styles.mark}
        aria-label={label}
        aria-disabled={on || undefined}
        data-library
        {...{ [PLAYER_KEY_ATTR]: 'library' }}
        onClick={on ? undefined : add}
      >
        {on ? <Checkmark16Regular /> : <Add16Regular />}
      </button>
    </Tooltip>
  );
}
