import { useState } from 'react';
import { activate, type KeyedSelection, type Modifiers } from '../../kit/keyedSelection.ts';

export type FacetPick = (value: string, modifiers: Modifiers) => void;

/** 分面取值的点选：单击换选，Ctrl 加选或去掉，Shift 连选；单击唯一选中的那一项取消它 */
export function useFacetPick(
  order: readonly string[],
  selected: ReadonlySet<string>,
  onSelect: (next: ReadonlySet<string>) => void,
): FacetPick {
  const [anchor, setAnchor] = useState<KeyedSelection<string>['anchor']>(null);
  return (value, modifiers) => {
    if (!modifiers.ctrl && !modifiers.shift && selected.size === 1 && selected.has(value)) {
      onSelect(new Set());
      return;
    }
    const next = activate({ selected, anchor }, order, value, modifiers);
    setAnchor(next.anchor);
    onSelect(next.selected);
  };
}
