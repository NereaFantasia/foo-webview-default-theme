import {
  Heart16Filled,
  Heart16Regular,
  Heart20Filled,
  Heart20Regular,
  Heart24Filled,
  Heart24Regular,
  Star16Filled,
  Star16Regular,
  Star20Filled,
  Star20Regular,
  Star24Filled,
  Star24Regular,
} from '@fluentui/react-icons';
import { tokens } from '@fluentui/react-components';
import type { FavoriteControl } from './useFavorite.ts';

/** 已喜爱的星固定用金色，深浅主题同一个值 */
export const STAR_GOLD = tokens.colorPaletteMarigoldBackground3;

const GLYPHS = {
  heart: {
    16: [Heart16Filled, Heart16Regular],
    20: [Heart20Filled, Heart20Regular],
    24: [Heart24Filled, Heart24Regular],
  },
  star: {
    16: [Star16Filled, Star16Regular],
    20: [Star20Filled, Star20Regular],
    24: [Star24Filled, Star24Regular],
  },
} as const;

/** 收藏键的图形，已收藏时实心。实心星是金色，别的颜色由使用方给 */
export function FavoriteGlyph({
  favorite,
  size,
  className,
}: {
  readonly favorite: Pick<FavoriteControl, 'on' | 'star'>;
  readonly size: 16 | 20 | 24;
  readonly className?: string | undefined;
}) {
  const [Filled, Regular] = GLYPHS[favorite.star ? 'star' : 'heart'][size];
  return favorite.on ? (
    <Filled className={className} primaryFill={favorite.star ? STAR_GOLD : 'currentColor'} />
  ) : (
    <Regular className={className} />
  );
}
