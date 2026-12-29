import { useAtomValueRawSync } from 'jotai/react';
import { useMediaQuery } from '../../kit/useMediaQuery.ts';
import { sidebarViewAtom } from '../../nav/sidebar/sidebarView.ts';
import {
  playerBarSizeAtoms,
  resolvePlayerLayout,
  TITLEBAR_LARGE_MIN_WIDTH,
  type PlayerBarLayout,
  type SizedPlayerBarStyle,
} from '../../theme/playerBarStyle.ts';

const ROOMY_QUERY = `(min-width: ${TITLEBAR_LARGE_MIN_WIDTH}px)`;

/**
 * 某个形态此刻实际呈现的版式：存下的档位按窗口宽窄档与窗口宽度收档、推出样式（`resolvePlayerLayout`）。胶囊还要看
 * 内容卡够不够宽，只有主窗量得到卡宽，由它传 `cardRoomy`；其余形态不看这一项。`sizeFrom` 是取哪个形态存的档位
 */
export function usePlayerLayout(
  style: SizedPlayerBarStyle,
  cardRoomy = true,
  sizeFrom: SizedPlayerBarStyle = style,
): PlayerBarLayout {
  const saved = useAtomValueRawSync(playerBarSizeAtoms[sizeFrom]);
  const { tier } = useAtomValueRawSync(sidebarViewAtom);
  const roomy = useMediaQuery(ROOMY_QUERY);
  return resolvePlayerLayout(style, saved, { tier, roomy, cardRoomy });
}
