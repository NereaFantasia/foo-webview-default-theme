import { COVERFLOW_KEYS } from '../../nav/immersiveViewKeys.ts';
import { useCommand } from '../../nav/useCommand.ts';
import type { CaseEntry } from './JewelCase.tsx';
import { sectionJump } from './shelfSections.ts';

export interface SectionKeysOptions {
  /** 舞台当前是否响应这些按键 */
  readonly enabled: () => boolean;
  readonly entries: () => readonly CaseEntry[];
  readonly selected: () => number;
  readonly select: (index: number) => void;
}

/**
 * 首尾与按节跳转。Home、End 选中第一只与最后一只盒子。PageUp、PageDown 按节跳转，见 `sectionJump`，条目不分节时不响应。
 * 均以条目次序为准，镜像时不对调
 */
export function useSectionKeys({ enabled, entries, selected, select }: SectionKeysOptions): void {
  const labels = () => entries().map((entry) => entry.section ?? '');
  const sectioned = () => enabled() && entries().some((entry) => entry.section !== undefined);
  const jump = (way: 1 | -1) => {
    const to = sectionJump(labels(), selected(), way);
    if (to >= 0) select(to);
  };
  useCommand({
    id: 'immersive.jewelCase.first',
    layer: 'widget',
    keys: COVERFLOW_KEYS.first,
    enabled,
    run: () => select(0),
  });
  useCommand({
    id: 'immersive.jewelCase.last',
    layer: 'widget',
    keys: COVERFLOW_KEYS.last,
    enabled,
    run: () => select(entries().length - 1),
  });
  useCommand({
    id: 'immersive.jewelCase.previousSection',
    layer: 'widget',
    keys: COVERFLOW_KEYS.previousGroup,
    enabled: sectioned,
    run: () => jump(-1),
  });
  useCommand({
    id: 'immersive.jewelCase.nextSection',
    layer: 'widget',
    keys: COVERFLOW_KEYS.nextGroup,
    enabled: sectioned,
    run: () => jump(1),
  });
}
