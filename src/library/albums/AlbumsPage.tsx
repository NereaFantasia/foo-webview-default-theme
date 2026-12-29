import { useMergedRefs } from '@fluentui/react-components';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import type { AlbumKey } from '../../host/libraryContract.ts';
import { createSnapshotSlot, type HistoryEntry } from '../../nav/navHistory.ts';
import { PageEntryContext, usePageSnapshot } from '../../nav/usePageSnapshot.ts';
import { readQueryInput, type QueryInput } from '../../track/queryInput.ts';
import { ratingsRefetchAtom } from '../../track/trackRatings.ts';
import { AlbumList } from '../album-list/AlbumList.tsx';
import { AlbumMenu } from '../AlbumMenu.tsx';
import { AlbumNotices } from './AlbumNotices.tsx';
import { AlbumPatternDialogHost } from './AlbumPatternDialog.tsx';
import { AlbumPageHeader } from './AlbumPageHeader.tsx';
import { COMMAND_BAR_TIERS, type CommandBarTier } from '../../kit/CommandBar.tsx';
import { useWidthTier } from '../../kit/useWidthTier.ts';
import { useViewSwitch } from '../../motion/useViewSwitch.ts';
import { FilterSplit, useFilterSplit } from '../../nav/split-view/FilterSplit.tsx';
import styles from './AlbumsPage.module.css';
import { AlbumWall } from '../album-wall/AlbumWall.tsx';
import { albumFilterStateAtom, patternsInUseAtom } from './albumBrowse.ts';
import { albumSelectionAtom } from './albumSelection.ts';
import type { MenuPoint } from '../albumMenu.ts';
import { isStatsField, needsAlbumTracks } from '../album-list/listSort.ts';
import { libraryTracksAtom } from '../libraryTracks.ts';
import { playStatsAtom } from '../playStats.ts';
import { albumsFilterOpenAtom, browserPrefsAtom, wallSortAtom } from './browserPrefs.ts';
import { AlbumFacetConditions, AlbumsFilterPane } from './AlbumsFilterPane.tsx';
import type { WallView } from '../album-wall/useAlbumWallView.ts';
import { useService } from '../../kit/useService.ts';
import { albumsKey } from '../albumServices.ts';
import { albumListKey } from '../album-list/albumList.ts';

/**
 * 回到这条历史记录时交还的搜索框输入（含模式与两份草稿）与封面墙选中的专辑；滚动与焦点归封面墙自己的那一份，
 * 列表形态的选中归列表的表格快照
 */
const PAGE_SLOT = createSnapshotSlot<{
  readonly input: QueryInput;
  /** 只在后退、前进时带着，刷新的记录里不写 */
  readonly selected: readonly AlbumKey[];
}>({
  name: 'albums',
  codec: {
    encode: ({ input }) => input,
    decode(value) {
      const input = readQueryInput(value);
      return input && { input, selected: [] };
    },
  },
});
/**
 * 显示过专辑页的历史记录。封面墙与列表的选中都存在服务里、跨记录留着：一条记录头一次显示时清掉，
 * 从侧边栏进入的新记录因此没有选中；后退、前进回到显示过的记录时由快照交还
 */
const shownEntries = new WeakSet<HistoryEntry>();

/**
 * 专辑页：页头、条件行、横幅，下面左边是筛选栏、右边是封面墙或列表形态。形态按页面记住、切换不进历史；切到列表再切回来，
 * 封面墙的滚动与焦点由这里记着的一份交还。专辑菜单整页一份，封面墙的右键与悬停的「更多」、列表形态的右键
 * 封面与专辑分组头都开它
 */
export function AlbumsPage() {
  const t = useAtomValueRawSync(translateAtom);
  const { form } = useAtomValueRawSync(browserPrefsAtom);
  const { sort } = useAtomValueRawSync(wallSortAtom);
  const loaded = useAtomValueRawSync(libraryTracksAtom);
  const { available } = useAtomValueRawSync(playStatsAtom);
  const { input } = useAtomValueRawSync(albumFilterStateAtom);
  const refetch = useAtomValueRawSync(ratingsRefetchAtom);
  const albums = useService(albumsKey);
  const albumList = useService(albumListKey);
  const [measure, tier] = useWidthTier<CommandBarTier>(COMMAND_BAR_TIERS);
  const split = useFilterSplit(
    'albums',
    useAtomValueRawSync(albumsFilterOpenAtom),
    albums.prefs.setFilterOpen,
  );
  const root = useMergedRefs<HTMLElement>(measure, split.measure);
  useViewSwitch(split.parts.content, form);
  const memory = useRef<WallView | null>(null);
  const [menuAt, setMenuAt] = useState<MenuPoint | null>(null);

  // 评分事件没报全时重取列表形态的曲目。页面接这个信号：不在列表形态、甚至不在专辑页时来的，回到页面时
  // 按变没变补上
  useEffect(() => albumList.tracks.syncRefetch(refetch), [albumList, refetch]);

  const needsTracks = form === 'wall' && needsAlbumTracks(sort.field);
  useEffect(() => (needsTracks ? albumList.tracks.want() : undefined), [albumList, needsTracks]);
  const patternsInUse = useAtomValueRawSync(patternsInUseAtom);
  const needsPatterns = patternsInUse.sort || patternsInUse.section;
  useEffect(
    () => (needsPatterns ? albumList.patterns.want() : undefined),
    [albumList, needsPatterns],
  );
  useEffect(() => {
    void albumList.stats.probe();
  }, [albumList]);
  useEffect(() => {
    if (form === 'wall' && isStatsField(sort.field) && available && loaded.status === 'ready')
      void albumList.stats.fetch([...loaded.byHandle.values()], loaded.generation);
  }, [albumList, form, sort.field, loaded, available]);

  const store = useStore();
  const entry = useContext(PageEntryContext);
  useLayoutEffect(() => {
    if (!entry || shownEntries.has(entry)) return;
    shownEntries.add(entry);
    albums.selection.clear();
    albumList.selection.clear();
  }, [entry, albums, albumList]);
  usePageSnapshot(
    PAGE_SLOT,
    {
      capture: () => ({ input, selected: [...store.get(albumSelectionAtom)] }),
      restore: (snapshot) => {
        albums.browse.setInput(snapshot.input);
        albums.selection.restore(snapshot.selected);
      },
    },
    true,
  );

  return (
    <section ref={root} className={styles.root} aria-label={t('place.albums')} data-page="albums">
      <AlbumPageHeader tier={tier} filter={split} />
      {!split.beside && <AlbumFacetConditions />}
      <AlbumNotices />
      <FilterSplit state={split} pane={<AlbumsFilterPane />}>
        {form === 'wall' ? (
          <AlbumWall memory={memory} onMenu={setMenuAt} />
        ) : (
          <AlbumList onAlbumMenu={setMenuAt} />
        )}
      </FilterSplit>
      <AlbumMenu at={menuAt} onClose={() => setMenuAt(null)} />
      <AlbumPatternDialogHost />
    </section>
  );
}
