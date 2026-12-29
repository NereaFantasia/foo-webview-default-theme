import { Option, OptionGroup, type PositioningProps } from '@fluentui/react-components';
import { Children, Fragment, isValidElement, useState, type ReactNode } from 'react';
import { ReasonTooltip } from '../ReasonTooltip.tsx';
import { useScrollMenuBounds } from './useScrollMenuBounds.ts';

/** 选项多于这个数就按长列表摆：再长也不挪位置 */
const LONG_LIST_OPTIONS = 8;
/** 长列表在触发控件下方至少要有这么高，约四行，CSS 像素；不够时摆到上方 */
const MIN_ROOM_BELOW = 160;

/** 数一数子节点里有几个选项，进选项组、片段与原因提示里数；包了别的自定义组件的数不到 */
function optionCount(children: ReactNode): number {
  let count = 0;
  Children.forEach(children, (child) => {
    if (!isValidElement<{ readonly children?: ReactNode }>(child)) return;
    if (child.type === Option) count += 1;
    else if (child.type === OptionGroup || child.type === Fragment || child.type === ReasonTooltip)
      count += optionCount(child.props.children);
  });
  return count;
}

/**
 * 长列表固定在触发控件的一侧：不盖住它，打开后不翻面也不挪动；高度压到那一侧剩余的空间，多出的在列表里滚。
 * 短列表不动这一项，仍按各自的缺省摆
 */
const PINNED: PositioningProps = { align: 'start', pinned: true, autoSize: 'height' };

type Side = 'below' | 'above';

/** 视口坐标里的一段竖直范围 */
interface Span {
  readonly top: number;
  readonly bottom: number;
}

/** 长列表摆在哪一侧：下方不足 `MIN_ROOM_BELOW` 且上方更宽裕时摆到上方，其余都在下方 */
function longListSide(trigger: Span, area: Span): Side {
  const below = area.bottom - trigger.bottom;
  return below < MIN_ROOM_BELOW && trigger.top - area.top > below ? 'above' : 'below';
}

/**
 * 选项多的下拉列表的定位；选项不多时 `positioning` 是 null，调用方按缺省摆。
 * 摆在哪一侧只在打开时按触发控件的位置定一次：列表打开前调用 `place`
 */
export function useLongListPositioning(children: ReactNode) {
  const { viewport, boundaryPadding } = useScrollMenuBounds();
  const [side, setSide] = useState<Side>('below');
  const long = optionCount(children) > LONG_LIST_OPTIONS;
  const positioning: PositioningProps | null = long ? { ...PINNED, position: side } : null;
  return {
    positioning,
    place(trigger: Element) {
      if (!long) return;
      const edge = boundaryPadding.bottom;
      setSide(
        longListSide(trigger.getBoundingClientRect(), {
          top: viewport.top + edge,
          bottom: viewport.top + viewport.height - edge,
        }),
      );
    },
  };
}
