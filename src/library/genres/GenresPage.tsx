import { EmptyState } from '../../kit/EmptyState.tsx';
import { genresFilterAtom } from './genresTools.ts';
import { sameTrackFilter, TRACK_FILTER_CODEC, type TrackFilter } from '../../track/trackFilter.ts';
import { finite, textOrNull, textSet } from '../../kit/jsonRead.ts';
import { recordOf } from '../../kit/localPref.ts';
import { Button, Spinner, useRestoreFocusTarget } from '@fluentui/react-components';
import { Guitar28Regular, Library32Regular, PanelLeft20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { localeAtom, translateAtom } from '../../i18n/locale.ts';
import { createSnapshotSlot, historyAtom } from '../../nav/navHistory.ts';
import type { PageProps } from '../../nav/places.ts';
import { PageEntryContext, usePageSnapshot } from '../../nav/usePageSnapshot.ts';
import { emptySelection } from '../../kit/keyedSelection.ts';
import { useViewSwitch } from '../../motion/useViewSwitch.ts';
import { useLibrarySplit } from '../../nav/split-view/useLibrarySplit.ts';
import { LibrarySplitHandle } from '../../nav/split-view/LibrarySplitHandle.tsx';
import { LibraryDrawer } from '../../nav/split-view/LibraryDrawer.tsx';
import type { TrackTableHandle } from '../../table/TrackTable.tsx';
import { useSelectionRestore } from '../../table/useTableSnapshot.ts';
import { albumsAtom } from '../albums.ts';
import { albumGroupsAtom } from '../../host/libraryContract.ts';
import { genresActionNoticeAtom } from './genresActions.ts';
import { genresCatalogAtom } from './genresCatalog.ts';
import { GenresDetail } from './GenresDetail.tsx';
import { GenresList } from './GenresList.tsx';
import { filterGenres } from './genresModel.ts';
import { genresPrefsAtom } from './genresPrefs.ts';
import { genresRowsAtom } from './genresRows.ts';
import { genreEntryOf } from './genresSubject.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import styles from './GenresPage.module.css';
import { useService } from '../../kit/useService.ts';
import { genresKey } from './genresServices.ts';
import { AddFoldersAction } from '../AddFoldersAction.tsx';
import { PageNotice } from '../../kit/PageNotice.tsx';

interface GenresSnapshot {
  readonly filter: TrackFilter;
  readonly text: string;
  readonly tidy: boolean;
  readonly listTop: number;
  readonly detailTop: number;
  readonly focus: string | null;
  /** 选中行的条目键。只在后退、前进时带着，刷新的记录里不写 */
  readonly selected?: readonly string[];
  readonly listFocus: string | null;
  readonly closed: ReadonlySet<string>;
}
const SLOT = createSnapshotSlot<GenresSnapshot>({
  name: 'genres',
  codec: {
    encode: (saved) => ({
      ...saved,
      selected: undefined,
      filter: TRACK_FILTER_CODEC.encode(saved.filter),
      closed: [...saved.closed],
    }),
    decode(value) {
      const saved = recordOf(value);
      const filter = TRACK_FILTER_CODEC.decode(saved.filter);
      const closed = textSet(saved.closed);
      const listTop = finite(saved.listTop);
      const detailTop = finite(saved.detailTop);
      const focus = textOrNull(saved.focus);
      const listFocus = textOrNull(saved.listFocus);
      const { text, tidy } = saved;
      if (
        !filter ||
        !closed ||
        listTop === undefined ||
        detailTop === undefined ||
        focus === undefined ||
        listFocus === undefined ||
        typeof text !== 'string' ||
        typeof tidy !== 'boolean'
      )
        return undefined;
      return { filter, text, tidy, listTop, detailTop, focus, listFocus, closed };
    },
  },
});

export function GenresPage({ place }: PageProps) {
  const genres = useService(genresKey);
  const viewControls = useViewControlStyles();
  const t = useAtomValueRawSync(translateAtom);
  const locale = useAtomValueRawSync(localeAtom);
  const catalog = useAtomValueRawSync(genresCatalogAtom);
  const prefs = useAtomValueRawSync(genresPrefsAtom);
  const filter = useAtomValueRawSync(genresFilterAtom);
  const rows = useAtomValueRawSync(genresRowsAtom);
  const actionNotice = useAtomValueRawSync(genresActionNoticeAtom);
  const library = useAtomValueRawSync(albumsAtom);
  const split = useLibrarySplit('genres');
  const drawerTrigger = useRestoreFocusTarget();
  const pageEntry = useContext(PageEntryContext);
  const history = useAtomValueRawSync(historyAtom);
  const active = pageEntry === null || pageEntry === history.entry;
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const [text, setText] = useState('');
  const [tidy, setTidy] = useState(false);
  const [listFocus, setListFocus] = useState<string | null>(place.subject ?? null);
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const list = useRef<HTMLDivElement>(null);
  const listTop = useRef(0);
  const listSelection = useRef(emptySelection<string>());
  const detail = useRef<HTMLDivElement>(null);
  const handle = useRef<TrackTableHandle>(null);
  const restore = useRef<GenresSnapshot | null>(null);
  const selected = place.subject ?? null;
  const previousSubject = useRef(selected);
  const groups = useAtomValueRawSync(albumGroupsAtom);
  const entry = genreEntryOf(catalog.entries, selected, groups);
  useViewSwitch(detail, entry?.key ?? null);
  const entries = useMemo(
    () =>
      filterGenres(
        catalog.entries,
        text,
        tidy ? catalog.issues : undefined,
        prefs.sort,
        prefs.descending,
        locale.active,
      ),
    [catalog.entries, catalog.issues, text, tidy, prefs.sort, prefs.descending, locale.active],
  );
  useEffect(() => {
    genres.catalog.want();
  }, [genres]);
  useEffect(() => {
    if (!split.compact || !active) setDirectoryOpen(false);
  }, [split.compact, active]);
  useEffect(() => {
    if (previousSubject.current === selected) return;
    previousSubject.current = selected;
    if (!restore.current) setClosed(new Set());
  }, [selected]);
  const holdSelection = useSelectionRestore(handle);
  usePageSnapshot(
    SLOT,
    {
      capture: () =>
        restore.current ?? {
          text,
          filter,
          tidy,
          listTop: listTop.current,
          detailTop: detail.current?.scrollTop ?? 0,
          focus: handle.current?.focusedKey() ?? null,
          selected: handle.current?.selectedKeys() ?? [],
          listFocus,
          closed,
        },
      restore: (saved) => {
        restore.current = saved;
        genres.tools.filter.restore(saved.filter);
        setText(saved.text);
        setTidy(saved.tidy);
        setListFocus(saved.listFocus);
        setClosed(saved.closed);
        listTop.current = saved.listTop;
      },
    },
    true,
  );
  useLayoutEffect(() => {
    const saved = restore.current;
    if (
      !saved ||
      catalog.status !== 'ready' ||
      text !== saved.text ||
      tidy !== saved.tidy ||
      !sameTrackFilter(filter, saved.filter)
    )
      return;
    if (list.current) list.current.scrollTop = saved.listTop;
    if (selected !== null && (rows.key !== selected || rows.status !== 'ready')) return;
    if (detail.current) detail.current.scrollTop = saved.detailTop;
    handle.current?.setFocusKey(saved.focus);
    holdSelection(saved.selected);
    restore.current = null;
  }, [catalog.status, selected, rows, text, tidy, closed, filter, holdSelection]);
  const notice =
    actionNotice === 'busy'
      ? 'genres.busy'
      : actionNotice === 'unsupported'
        ? 'genres.unsupported'
        : actionNotice === 'gone'
          ? 'genres.gone'
          : 'genres.actionFailed';
  const navigator = (
    <GenresList
      entries={entries}
      issues={catalog.issues}
      selected={selected}
      focus={listFocus}
      onFocus={setListFocus}
      compact={split.compact}
      text={text}
      tidy={tidy}
      scroll={list}
      scrollTop={listTop}
      selection={listSelection}
      onText={setText}
      onTidy={setTidy}
      onSelect={() => setDirectoryOpen(false)}
    />
  );
  return (
    <section
      ref={split.measure}
      className={styles.root}
      aria-label={t('genres.title')}
      data-page="genres"
    >
      <header className={styles.header}>
        {split.compact && (
          <Button
            {...drawerTrigger}
            className={viewControls.icon}
            appearance="subtle"
            icon={<PanelLeft20Regular />}
            aria-expanded={directoryOpen}
            onClick={() => setDirectoryOpen(true)}
          >
            {t('genres.directory')}
          </Button>
        )}
        <h1>{t('genres.title')}</h1>
        <span>{t('genres.total', { count: catalog.entries.length })}</span>
      </header>
      {actionNotice && (
        <PageNotice className={styles.notice} intent="warning" onDismiss={genres.actions.dismiss}>
          {t(notice)}
        </PageNotice>
      )}
      {catalog.status === 'failed' && (
        <PageNotice
          className={styles.notice}
          intent="error"
          action={{ label: t('genres.retry'), run: () => void genres.catalog.retry() }}
        >
          {t('genres.failed')}
        </PageNotice>
      )}
      {catalog.generation === 0 ? (
        <div className={styles.empty}>
          {catalog.status !== 'failed' && <Spinner label={t('genres.loading')} />}
        </div>
      ) : catalog.entries.length === 0 ? (
        <div className={styles.empty}>
          {library.enabled ? (
            <EmptyState icon={<Guitar28Regular />} title={t('genres.empty')}>
              <AddFoldersAction />
            </EmptyState>
          ) : (
            <EmptyState
              icon={<Library32Regular />}
              title={t('album.disabledTitle')}
              detail={t('album.disabledDetail')}
            >
              <AddFoldersAction />
            </EmptyState>
          )}
        </div>
      ) : (
        <div className={styles.body}>
          {!split.compact && (
            <>
              <div className={styles.browser} style={{ width: split.size }}>
                {navigator}
              </div>
              <LibrarySplitHandle split={split} label={t('genres.split')} />
            </>
          )}
          {entry ? (
            <GenresDetail
              key={entry.key}
              entry={entry}
              closed={closed}
              setClosed={setClosed}
              scroll={detail}
              handle={handle}
            />
          ) : (
            <div className={styles.empty}>
              {t(selected === null ? 'genres.pick' : 'genres.gone')}
            </div>
          )}
        </div>
      )}
      {split.compact && (
        <LibraryDrawer
          open={directoryOpen && active}
          title={t('genres.directory')}
          closeLabel={t('genres.closeDirectory')}
          onOpenChange={setDirectoryOpen}
        >
          {navigator}
        </LibraryDrawer>
      )}
    </section>
  );
}
