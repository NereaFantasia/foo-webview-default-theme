import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../i18n/locale.ts';
import { SortMenu, type SortGroup } from '../kit/SortMenu.tsx';
import { COLUMNS, type ColumnId } from '../table/columns/columns.ts';
import type { TableSort } from '../table/TrackTableHeader.tsx';
import { isTrackSortColumn, startsDescending, TRACK_STATS_COLUMNS } from './trackSort.ts';

export interface TrackSortMenuProps {
  readonly sort: TableSort | null;
  readonly playcount: boolean | null;
  readonly onSort: (sort: TableSort | null) => void;
  readonly defaultLabel?: string;
  /** 宽档键上带「排序」二字；其余档只留图标 */
  readonly labelled: boolean;
  readonly buttonAttributes?: Readonly<Record<`data-${string}`, string>>;
  /**
   * 「自定义字符串」一档，给出时排在各列之后。按它排时 `active` 为真、`sort` 传 null，方向由这里给与改；
   * 选它时切换还是先打开对话框由调用方定
   */
  readonly custom?: {
    readonly label: string;
    readonly active: boolean;
    readonly descending: boolean;
    select(): void;
    setDescending(descending: boolean): void;
    /** 按它排时接在它下面的命令，如编辑排序串 */
    readonly command?: SortGroup<string>['command'];
  };
}

export function TrackSortMenu({
  sort,
  playcount,
  onSort,
  defaultLabel,
  labelled,
  buttonAttributes,
  custom,
}: TrackSortMenuProps) {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <SortMenu<ColumnId | 'default' | 'custom'>
      buttonAttributes={buttonAttributes}
      tool={{ labelled }}
      field={custom?.active ? 'custom' : (sort?.column ?? 'default')}
      descending={custom?.active ? custom.descending : (sort?.descending ?? false)}
      groups={[
        {
          options: [
            ...(defaultLabel ? [{ value: 'default' as const, label: defaultLabel }] : []),
            ...COLUMNS.filter(({ id }) => isTrackSortColumn(id)).map(({ id, label }) => ({
              value: id,
              label: t(label),
              disabled: TRACK_STATS_COLUMNS.has(id) && playcount !== true,
            })),
            ...(custom ? [{ value: 'custom' as const, label: custom.label }] : []),
          ],
          command: custom?.active ? custom.command : undefined,
        },
      ]}
      onField={(column) => {
        if (column === 'custom') return custom?.select();
        onSort(
          column === 'default'
            ? null
            : {
                column,
                descending: sort?.column === column ? sort.descending : startsDescending(column),
              },
        );
      }}
      onDescending={
        custom?.active
          ? custom.setDescending
          : sort
            ? (descending) => onSort({ ...sort, descending })
            : undefined
      }
    />
  );
}
