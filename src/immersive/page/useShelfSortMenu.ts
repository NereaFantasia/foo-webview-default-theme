import { ArrowSortDownLines16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { createElement } from 'react';
import type { MessageKey } from '../../i18n/en.ts';
import { translateAtom } from '../../i18n/locale.ts';
import type { ContextMenuEntry } from '../../kit/context-menu/contextMenuItems.ts';
import { useService } from '../../kit/useService.ts';
import { albumShelfKey } from '../jewel-case/albumShelf.ts';
import {
  SHELF_SORTS,
  setShelfSort,
  shelfSortAtom,
  type ShelfSort,
} from '../jewel-case/arrangement.ts';

/** 排序字段的名字，右键菜单与时间轴左端共用 */
export const SHELF_SORT_LABELS = {
  albumArtist: 'albumList.fieldAlbumArtist',
  name: 'albumList.fieldName',
  year: 'albumList.fieldYear',
  added: 'albumList.fieldAdded',
  lastPlayed: 'albumList.fieldLastPlayed',
} as const satisfies Record<ShelfSort, MessageKey>;

/** 要 foo_playcount 的播放统计字段 */
const STATS_SORTS: ReadonlySet<ShelfSort> = new Set(['added', 'lastPlayed']);

/**
 * Coverflow 专辑状态右键菜单里的「排序」子菜单，单选，方向随字段固定。添加时间与最近播放要 foo_playcount：
 * 不可用时置灰，架上按专辑艺人排；确知没装时在项后注明
 */
export function useShelfSortMenu(): ContextMenuEntry {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const sort = useAtomValueRawSync(shelfSortAtom);
  const available = useAtomValueRawSync(useService(albumShelfKey).statsAvailable);
  const shown = STATS_SORTS.has(sort) && available !== true ? 'albumArtist' : sort;
  return {
    kind: 'submenu',
    id: 'coverflow-sort',
    label: t('immersive.coverflow.sort'),
    icon: createElement(ArrowSortDownLines16Regular),
    items: SHELF_SORTS.map((field): ContextMenuEntry => {
      const stats = STATS_SORTS.has(field);
      return {
        kind: 'command',
        id: `coverflow-sort-${field}`,
        label: t(SHELF_SORT_LABELS[field]),
        check: 'radio',
        checked: field === shown,
        disabled: stats && available !== true,
        ...(stats && available === false ? { detail: t('albumList.statsMissing') } : {}),
        onSelect: () => setShelfSort(store, field),
      };
    }),
  };
}
