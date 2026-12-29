import { EmptyState } from '../../kit/EmptyState.tsx';
import { sameTrackFilter, TRACK_FILTER_CODEC, type TrackFilter } from '../../track/trackFilter.ts';
import { Library32Regular, MusicNote124Regular, Search48Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { useCallback, useRef, useState } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { createSnapshotSlot } from '../../nav/navHistory.ts';
import { trackNumberText } from '../../table/cellText.ts';
import { countRows, rowsOf, sameRanges } from '../../table/rangeSelection.ts';
import type { TableArtwork, TablePoint } from '../../table/tableItems.ts';
import { TrackTable, type TrackTableHandle } from '../../table/TrackTable.tsx';
import { tableViewCodec, useTableSnapshot, type TableView } from '../../table/useTableSnapshot.ts';
import type { TableMenuTarget } from '../../table/useTrackTableInput.ts';
import { albumsAtom } from '../albums.ts';
import { dragTracks } from '../trackDrag.ts';
import { batchNameOf, TrackMenu } from '../TrackMenu.tsx';
import { SelectionBar } from '../../track/SelectionBar.tsx';
import { pathHandlers, trackActionsKey } from '../../track/trackActions.ts';
import type { TrackMenuHandlers } from '../../track/trackMenuEntries.ts';
import { trackPathOf } from '../../host/libraryContract.ts';
import { LIBRARY_SOURCE } from '../../playback/playbackSource.ts';
import { SongArt } from '../SongArt.tsx';
import { tableRowHandlers } from '../tableList.ts';
import { SongsConditions } from './SongsConditions.tsx';
import { SongsFilterPane } from './SongsFilterPane.tsx';
import { songsFilterAtom } from './songsFilter.ts';
import { SongsHeader } from './SongsHeader.tsx';
import { COMMAND_BAR_TIERS, type CommandBarTier } from '../../kit/CommandBar.tsx';
import { useWidthTier } from '../../kit/useWidthTier.ts';
import { FilterSplit, useFilterSplit } from '../../nav/split-view/FilterSplit.tsx';
import { filterConditions, noMatchText } from '../../track/filterLabels.ts';
import { SongsNotices } from './SongsNotices.tsx';
import styles from './SongsPage.module.css';
import { songsPrefsAtom } from './songsPrefs.ts';
import { songsRowsAtom } from './songsRows.ts';
import { songsFillAtom, songsKey } from './songsServices.ts';
import { useDensityAnchor } from './useDensityAnchor.ts';
import { useSongsPage } from './useSongsPage.ts';
import { useService } from '../../kit/useService.ts';
import { albumListKey } from '../album-list/albumList.ts';
import { AddFoldersAction } from '../AddFoldersAction.tsx';

/** 离开时记下滚动、焦点行与筛选（框里的字、预设与分面）；排序与列是落盘的偏好，不进快照 */
const SONGS_SLOT = createSnapshotSlot<TableView<TrackFilter>>({
  name: 'songs',
  codec: tableViewCodec(TRACK_FILTER_CODEC),
});

/**
 * 歌曲页：整库平铺成一张曲目表，按宿主排好的顺序显示。页头的过滤框按词或按 fb2k 查询筛，左侧的筛选栏
 * 按评分、预设、年代、流派、艺人与专辑筛，窄时收进抽屉；双击、回车从那一首起播，都由宿主按同一串查询填专用列表
 */
export function SongsPage() {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const songs = useService(songsKey);
  const albumList = useService(albumListKey);
  const trackActions = useService(trackActionsKey);
  const prefs = useAtomValueRawSync(songsPrefsAtom);
  const { status: albumsStatus, enabled } = useAtomValueRawSync(albumsAtom);
  const model = useSongsPage();
  const { rows, library, filter, query, view, albumOf } = model;
  const { ranges } = useAtomValueRawSync(model.selection.state);
  const handle = useRef<TrackTableHandle>(null);
  const [menuAt, setMenuAt] = useState<TablePoint | null>(null);
  const menuCurrent = useRef<() => boolean>(() => false);
  const [queryOpen, setQueryOpen] = useState(false);
  const [measure, tier] = useWidthTier<CommandBarTier, HTMLDivElement>(COMMAND_BAR_TIERS);
  const split = useFilterSplit('songs', prefs.facetsOpen, songs.prefs.setFacetsOpen);
  const conditionCount = filterConditions(filter, t).length;
  const artwork = useCallback<TableArtwork>(
    (track, size) => <SongArt album={albumOf(track)} size={size} />,
    [albumOf],
  );
  useDensityAnchor(handle, model.rowHeight);

  useTableSnapshot(SONGS_SLOT, {
    handle,
    items: model.items,
    keepSelection: true,
    ready: model.settled && rows.status !== 'loading',
    extra: () => store.get(songsFilterAtom),
    apply: (saved) => songs.filter.restore(saved),
    // 筛选换回去了、宿主按换回去的那一份答过了，行才排好
    matches: (saved) => {
      const fill = store.get(songsFillAtom);
      const answered = rows.answered;
      return (
        sameTrackFilter(store.get(songsFilterAtom), saved) &&
        answered !== null &&
        answered.query === fill.query &&
        answered.sort === fill.sort &&
        answered.descending === fill.descending
      );
    },
  });

  const batchOf = (tracks: readonly { readonly handle: string }[], name: string) => {
    const { answered, generation } = store.get(songsRowsAtom);
    const picked = answered && {
      generation,
      query: answered.query,
      handles: tracks.map((track) => track.handle),
    };
    return tableRowHandlers(trackActions, songs.actions.table, picked, name);
  };

  const openMenu = (target: TableMenuTarget, at: TablePoint) => {
    if (target.kind !== 'rows') return;
    const tracks = rowsOf(target.rows).flatMap((row) => view.trackAt(row) ?? []);
    if (tracks.length === 0) return;
    const selection = target.rows;
    const generation = rows.generation;
    menuCurrent.current = () =>
      sameRanges(selection, store.get(model.selection.state).ranges) &&
      store.get(songsRowsAtom).generation === generation;
    const anchor = view.trackAt(target.index);
    void albumList.menu.prepare(
      tracks,
      anchor,
      library.stamp,
      anchor &&
        (() => void songs.actions.play(model.run, { row: target.index, handle: anchor.handle })),
      batchOf(tracks, batchNameOf(tracks, t)),
    );
    setMenuAt(at);
  };

  // 选区操作按点下那一刻的选中项取曲目，不在每次渲染时展开整个选区
  const onSelected = (act: (handlers: TrackMenuHandlers) => void) => {
    const tracks = rowsOf(store.get(model.selection.state).ranges).flatMap(
      (row) => view.trackAt(row) ?? [],
    );
    if (tracks.length === 0) return;
    const name = batchNameOf(tracks, t);
    act({
      ...pathHandlers(trackActions, tracks.map(trackPathOf), name, LIBRARY_SOURCE),
      ...batchOf(tracks, name),
    });
  };
  const selected = countRows(ranges);
  const selection = selected > 1 && (
    <SelectionBar
      count={selected}
      labelled={tier === 'wide'}
      handlers={{
        play: () => onSelected((handlers) => handlers.play()),
        next: () => onSelected((handlers) => handlers.next()),
        enqueue: () => onSelected((handlers) => handlers.enqueue()),
        sendToNew: () => onSelected((handlers) => handlers.sendToNew()),
        sendTo: (target) => onSelected((handlers) => handlers.sendTo(target)),
      }}
      onClear={() => model.selection.clear()}
      onMore={(point) => {
        const { ranges: rows } = store.get(model.selection.state);
        const index = rowsOf(rows)[0];
        if (index !== undefined) openMenu({ kind: 'rows', rows, index }, point);
      }}
    />
  );

  const empty =
    albumsStatus === 'ready' && !enabled ? (
      <div className={styles.empty} data-songs-empty="disabled">
        <EmptyState
          icon={<Library32Regular />}
          title={t('album.disabledTitle')}
          detail={t('album.disabledDetail')}
        >
          <AddFoldersAction />
        </EmptyState>
      </div>
    ) : !model.settled ? undefined : query.filtered ? (
      <div className={styles.empty} data-songs-empty="noMatch">
        <EmptyState
          icon={<Search48Regular />}
          title={t('songs.noMatch')}
          detail={noMatchText(filter, t)}
          action={{ label: t('songs.clearAll'), run: () => songs.filter.clear() }}
        />
      </div>
    ) : (
      <div className={styles.empty} data-songs-empty="empty">
        <EmptyState icon={<MusicNote124Regular />} title={t('songs.empty')}>
          <AddFoldersAction />
        </EmptyState>
      </div>
    );

  const pane = (
    <SongsFilterPane
      filter={filter}
      library={library}
      query={query.query}
      conditions={conditionCount}
    />
  );

  return (
    <section
      ref={split.measure}
      className={styles.root}
      aria-label={t('songs.title')}
      data-page="songs"
    >
      <div className={styles.body}>
        <div ref={measure} className={styles.top}>
          <SongsHeader
            model={model}
            selection={selection || undefined}
            queryOpen={queryOpen}
            onQueryOpenChange={setQueryOpen}
            tier={tier}
            filter={split}
            conditions={conditionCount}
          />
          {!split.beside && (
            <div className={styles.conditions}>
              <SongsConditions filter={filter} />
            </div>
          )}
          <SongsNotices model={model} />
        </div>
        <FilterSplit state={split} pane={pane}>
          <div className={styles.table}>
            <TrackTable
              handle={handle}
              columns={model.columns}
              items={model.items}
              selection={model.selection}
              label={t('songs.table')}
              rowHeight={model.rowHeight}
              ratingStamp={library.stamp}
              numberText={trackNumberText}
              sort={model.sort}
              onSort={model.onSort}
              artwork={artwork}
              loading={model.loading}
              empty={empty}
              rank={(item, needle) =>
                item.kind === 'row' && item.track?.title.toLocaleLowerCase().startsWith(needle)
                  ? 0
                  : undefined
              }
              onPlay={(index) => {
                const track = view.trackAt(index);
                if (track) void songs.actions.play(model.run, { row: index, handle: track.handle });
              }}
              onMenu={openMenu}
              onDrag={(target) =>
                target.kind === 'rows'
                  ? dragTracks(
                      rowsOf(target.rows).flatMap((row) => view.trackAt(row) ?? []),
                      t,
                      view.trackAt(target.index),
                    )
                  : null
              }
              locate="items"
            />
          </div>
        </FilterSplit>
      </div>
      <TrackMenu
        at={menuAt}
        onClose={() => setMenuAt(null)}
        isCurrent={() => menuCurrent.current()}
      />
    </section>
  );
}
