import { trackQueryOf, TRACK_FILTER_CODEC, type TrackFilter } from '../../track/trackFilter.ts';
import { useContext, useLayoutEffect, useRef, type RefObject } from 'react';
import { useAtomValueRawSync } from 'jotai/react';
import { createSnapshotSlot } from '../../nav/navHistory.ts';
import { PageEntryContext, usePageSnapshot } from '../../nav/usePageSnapshot.ts';
import type { TableSort } from '../../table/TrackTableHeader.tsx';
import { readTableSort, useSelectionRestore } from '../../table/useTableSnapshot.ts';
import { choice, finite, textOrNull, textSet } from '../../kit/jsonRead.ts';
import { recordOf } from '../../kit/localPref.ts';
import type { TrackTableHandle } from '../../table/TrackTable.tsx';
import { foldersFocusAtom, foldersKey } from './foldersServices.ts';
import { foldersFilterAtom } from './tree/foldersFilter.ts';
import { foldersTreeAtom } from './tree/foldersTree.ts';
import { foldersPreviewAtom } from './detail/foldersPreview.ts';
import type { FoldersMedia } from './detail/foldersResults.ts';
import type { FoldersTreeHandle } from './tree/FoldersTree.tsx';
import type { FoldersView } from './detail/useFoldersView.ts';
import { foldersSubjects } from './tree/foldersModel.ts';

import { QUERY_SCOPES, type QueryScope } from '../../track/trackQuery.ts';
import { useService } from '../../kit/useService.ts';

interface FoldersSnapshot {
  readonly expanded: ReadonlySet<string>;
  readonly text: string;
  readonly focus: string | null;
  readonly treeFocus: string | null;
  readonly treeTop: number;
  readonly contentTop: number;
  readonly track: string | null;
  /** 选中行的条目键。只在后退、前进时带着，刷新的记录里不写 */
  readonly selected?: readonly string[];
  readonly sort: TableSort | null;
  readonly conditions: TrackFilter;
  readonly media: FoldersMedia;
  readonly collapsed: ReadonlySet<string>;
  readonly scope: QueryScope;
  readonly recursive: boolean;
}
const MEDIA: readonly FoldersMedia[] = ['all', 'video'];
const SLOT = createSnapshotSlot<FoldersSnapshot>({
  name: 'folders',
  codec: {
    encode: (saved) => ({
      ...saved,
      selected: undefined,
      expanded: [...saved.expanded],
      collapsed: [...saved.collapsed],
      conditions: TRACK_FILTER_CODEC.encode(saved.conditions),
    }),
    decode(value) {
      const saved = recordOf(value);
      const expanded = textSet(saved.expanded);
      const collapsed = textSet(saved.collapsed);
      const focus = textOrNull(saved.focus);
      const treeFocus = textOrNull(saved.treeFocus);
      const track = textOrNull(saved.track);
      const treeTop = finite(saved.treeTop);
      const contentTop = finite(saved.contentTop);
      const sort = readTableSort(saved.sort);
      const conditions = TRACK_FILTER_CODEC.decode(saved.conditions);
      const media = choice(MEDIA, saved.media);
      const scope = choice(QUERY_SCOPES, saved.scope);
      const { text, recursive } = saved;
      if (
        !expanded ||
        !collapsed ||
        focus === undefined ||
        treeFocus === undefined ||
        track === undefined ||
        treeTop === undefined ||
        contentTop === undefined ||
        sort === undefined ||
        !conditions ||
        !media ||
        !scope ||
        typeof text !== 'string' ||
        typeof recursive !== 'boolean'
      )
        return undefined;
      return {
        expanded,
        text,
        focus,
        treeFocus,
        treeTop,
        contentTop,
        track,
        sort,
        conditions,
        media,
        collapsed,
        scope,
        recursive,
      };
    },
  },
});
export function useFoldersSnapshot(
  tree: RefObject<HTMLDivElement | null>,
  treeHandle: RefObject<FoldersTreeHandle | null>,
  table: RefObject<TrackTableHandle | null>,
  content: RefObject<HTMLDivElement | null>,
  sort: TableSort | null,
  setSort: (sort: TableSort | null) => void,
  active: boolean,
  model: FoldersView,
) {
  const folders = useService(foldersKey);
  const entry = useContext(PageEntryContext);
  const catalog = useAtomValueRawSync(foldersTreeAtom);
  const filter = useAtomValueRawSync(foldersFilterAtom);
  const preview = useAtomValueRawSync(foldersPreviewAtom);
  const focus = useAtomValueRawSync(foldersFocusAtom);
  const pending = useRef<FoldersSnapshot | null>(null);
  const restoring = useRef(false);
  const holdSelection = useSelectionRestore(table);
  // 同页目录导航沿用这个页面，换了记录才丢掉上一条没恢复完的快照。快照每次到达只交还一次，
  // StrictMode 清理后重挂时记录没变，刚交还的快照要留着
  const shownEntry = useRef(entry);
  useLayoutEffect(() => {
    if (shownEntry.current === entry) return;
    shownEntry.current = entry;
    pending.current = null;
    restoring.current = false;
  }, [entry]);
  usePageSnapshot(
    SLOT,
    {
      capture: () =>
        pending.current ?? {
          expanded: catalog.expanded,
          text: filter.text,
          focus,
          treeFocus: treeHandle.current?.focusedKey() ?? null,
          sort,
          conditions: model.conditions,
          media: model.media,
          collapsed: model.collapsed,
          scope: model.prefs.scope,
          recursive: model.prefs.recursive,
          treeTop: tree.current?.scrollTop ?? 0,
          contentTop: content.current?.scrollTop ?? 0,
          track: table.current?.focusedKey() ?? null,
          selected: table.current?.selectedKeys() ?? [],
        },
      restore(saved) {
        pending.current = saved;
        setSort(saved.sort);
        model.setCollapsed(saved.collapsed);
      },
    },
    active,
  );
  useLayoutEffect(() => {
    const saved = pending.current;
    if (!active || !saved || catalog.status !== 'ready' || restoring.current) return;
    restoring.current = true;
    let disposed = false;
    void folders.tree.restore(saved.expanded).then(async () => {
      if (disposed) return;
      if (saved.focus) {
        const found = await folders.open(saved.focus, false);
        if (found === false)
          pending.current = { ...saved, focus: null, treeFocus: null, track: null, contentTop: 0 };
      }
      if (disposed) return;
      folders.filter.setText(saved.text);
      folders.prefs.change({ scope: saved.scope, recursive: saved.recursive });
      folders.results.restore(saved.conditions);
      folders.results.setMedia(saved.media);
      restoring.current = false;
    });
    return () => {
      disposed = true;
      restoring.current = false;
    };
  }, [catalog.generation, catalog.status, folders, active, entry]);
  useLayoutEffect(() => {
    const saved = pending.current;
    if (
      !active ||
      !saved ||
      restoring.current ||
      catalog.status !== 'ready' ||
      filter.status === 'loading' ||
      filter.text !== saved.text
    )
      return;
    if (
      saved.focus &&
      (foldersSubjects(preview.nodes) !== saved.focus || preview.status === 'loading')
    )
      return;
    if (
      preview.status === 'ready' &&
      (model.results.status === 'loading' ||
        (model.results.status === 'ready' &&
          model.results.answered !== trackQueryOf(saved.conditions, saved.scope).query))
    )
      return;
    if (tree.current) tree.current.scrollTop = saved.treeTop;
    if (content.current) content.current.scrollTop = saved.contentTop;
    table.current?.setFocusKey(saved.track);
    holdSelection(saved.selected);
    treeHandle.current?.setFocusKey(saved.treeFocus);
    pending.current = null;
  }, [
    catalog,
    filter,
    preview,
    tree,
    treeHandle,
    table,
    content,
    active,
    model.results,
    entry,
    holdSelection,
  ]);
  return entry !== null && SLOT.values.has(entry);
}
