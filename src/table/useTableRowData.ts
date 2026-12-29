import type { VirtualItem } from '@tanstack/react-virtual';
import { useAtomValueRawSync } from 'jotai/react';
import { atom } from 'jotai/vanilla';
import { useEffect, useMemo } from 'react';
import { isTrackFieldId, type TrackFieldValues } from '../track/trackFields.ts';
import { ratingsVersionAtom } from '../track/trackRatings.ts';
import type { TableServices } from './tableContext.ts';
import type { ColumnId } from './columns/columns.ts';
import type { TableItem, TableRowItem, TableTrack } from './tableItems.ts';

// 表格每一行要从服务里取的数据：评分，以及按标签现算的列

/**
 * 表格行的评分戳，见 `TrackRatingsService.stamp`。可以整张表共用一个，也可以按行提供。
 * 分页取行的表，各页取回的时刻不同，因此戳按页各有一个。
 * 按行提供时必须是稳定的函数，并与条目流同时更换，它一变就会使整张表重新登记一次
 */
export type TableRatingStamp = number | ((item: TableRowItem) => number);

interface TableRatings {
  /** 这一行当前的星级。曲目尚未取到时为 0 */
  ratingOf(item: TableRowItem): number;
  canRate(item: TableRowItem): boolean;
}

/**
 * 表格的评分：评分的已知偏离一变就重新绘制，并登记条目流里已取到的曲目。
 * 一个文件里有多首曲目时，评分事件无法区分是哪一首，因此对登记着的曲目逐首补读。
 * 整张表一次登记，所以同一个文件落在两页里时，也能认出它不止一首
 */
export function useTableRatings<G>(
  items: readonly TableItem<G>[],
  stamp: TableRatingStamp,
  ratings: TableServices['ratings'],
): TableRatings {
  useAtomValueRawSync(ratingsVersionAtom);
  useEffect(() => {
    const rows = items.flatMap((item) =>
      item.kind === 'row' && item.track ? [{ item, track: item.track }] : [],
    );
    const stamps = typeof stamp === 'number' ? stamp : rows.map((row) => stamp(row.item));
    return ratings.watch(
      rows.map((row) => row.track),
      stamps,
    );
  }, [ratings, items, stamp]);
  const stampOf = (item: TableRowItem) => (typeof stamp === 'number' ? stamp : stamp(item));
  return {
    ratingOf: (item) => (item.track ? ratings.ratingOf(item.track, stampOf(item)) : 0),
    canRate: (item) => (item.track ? ratings.canRate(item.track) : false),
  };
}

const NO_FIELDS_VERSION = atom(0);

/**
 * 按标签现算的列：屏幕上绘制的行缺少这些列的值时，由服务去取。
 * 值取回后服务的版本加一，表格重新绘制，行按新值显示。
 * 没有这些列显示，或装配层没有提供服务时，什么都不取
 */
export function useTableFields<G>(
  visible: readonly VirtualItem[],
  items: readonly TableItem<G>[],
  cells: readonly ColumnId[],
  service: TableServices['fields'],
): (track: TableTrack) => TrackFieldValues | undefined {
  const version = useAtomValueRawSync(service?.version ?? NO_FIELDS_VERSION);
  const wanted = useMemo(() => cells.filter(isTrackFieldId), [cells]);
  useEffect(() => {
    if (!service || wanted.length === 0) return;
    service.ensure(
      visible.flatMap((virtual) => {
        const item = items[virtual.index];
        return item?.kind === 'row' && item.track ? [item.track] : [];
      }),
      wanted,
    );
  }, [service, visible, items, wanted, version]);
  return (track) => service?.valuesOf(track);
}
