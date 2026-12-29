import { SortMenu } from '../../kit/SortMenu.tsx';
import { mergeClasses, Button, Tab, makeStyles, tokens } from '@fluentui/react-components';
import {
  ChevronRight20Regular,
  MoreHorizontal20Regular,
  Play20Regular,
  Add20Regular,
  TextNumberListLtr16Regular,
} from '@fluentui/react-icons';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useAtomValueRawSync } from 'jotai/react';
import { memo, useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { localeAtom, translateAtom } from '../../i18n/locale.ts';
import { pluralAtom } from '../../i18n/plural.ts';
import { Metadata, MetadataItem } from '../../kit/Metadata.tsx';
import { TabList } from '../../motion/Surfaces.tsx';
import { AlbumIcon } from '../../kit/albumIcons.ts';
import type { KeyedSelection } from '../../kit/keyedSelection.ts';
import { EMPTY_GENRE } from '../../nav/places.ts';
import { genresQuery, type GenreEntry } from './genresModel.ts';
import { genresPrefsAtom } from './genresPrefs.ts';
import type { GenreIssue } from './genresTidy.ts';
import { GenresMenu } from './GenresMenu.tsx';
import { useGenresList } from './useGenresList.ts';
import styles from './GenresList.module.css';
import { useService } from '../../kit/useService.ts';
import { useStableCallback } from '../../kit/useStableCallback.ts';
import { genresKey } from './genresServices.ts';
import { FindBox } from '../../kit/FindBox.tsx';
import { useViewControlStyles } from '../../theme/controlStyles.ts';

/** 流派列表可选的排序字段，菜单按这个顺序列 */
const SORTS = ['name', 'tracks', 'albums'] as const;

const useStyles = makeStyles({
  input: { minWidth: 0, flex: 1 },
  action: { minWidth: '28px', padding: tokens.spacingHorizontalXXS },
});
export interface GenresListProps {
  readonly entries: readonly GenreEntry[];
  readonly issues: ReadonlyMap<string, readonly GenreIssue[]>;
  readonly selected: string | null;
  readonly focus: string | null;
  readonly onFocus: (key: string | null) => void;
  readonly compact: boolean;
  readonly text: string;
  readonly tidy: boolean;
  readonly scroll: RefObject<HTMLDivElement | null>;
  readonly scrollTop: RefObject<number>;
  readonly selection: RefObject<KeyedSelection<string>>;
  readonly onText: (text: string) => void;
  readonly onTidy: (tidy: boolean) => void;
  readonly onSelect: () => void;
}

interface GenreRowProps {
  readonly id: string;
  readonly index: number;
  readonly top: number;
  readonly entry: GenreEntry;
  readonly selected: boolean;
  readonly focused: boolean;
  readonly current: boolean;
  readonly compact: boolean;
  /** 整理页这一项的问题说明，给了时代替专辑数与曲目数 */
  readonly issue: string | undefined;
  onOpen(entry: GenreEntry, ctrl: boolean, shift: boolean): void;
  onMenu(key: string, x: number, y: number): void;
  onSelect(key: string): void;
}

/** 列表随滚动重渲染时，传参没变的行不重画，所以三个回调要是固定的函数 */
const GenreRow = memo(function GenreRow(props: GenreRowProps) {
  const { entry, issue } = props;
  const controls = useViewControlStyles();
  const classes = useStyles();
  const genres = useService(genresKey);
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const name = entry.key === EMPTY_GENRE ? t('genres.unknown') : entry.key;
  const disabled = genresQuery([entry.key]) === null;
  return (
    <div
      id={props.id}
      role="row"
      aria-rowindex={props.index + 1}
      aria-selected={props.selected}
      className={styles.row}
      data-focused={props.focused || undefined}
      data-current={props.current || undefined}
      data-genre-name={name}
      data-press-menu
      style={{ transform: `translateY(${props.top}px)` }}
      onClick={(event) => props.onOpen(entry, event.ctrlKey || event.metaKey, event.shiftKey)}
      onContextMenu={(event) => {
        event.preventDefault();
        props.onMenu(entry.key, event.clientX, event.clientY);
      }}
    >
      <div role="gridcell" className={styles.text}>
        <span className={styles.name} data-tip={name}>
          {name}
        </span>
        <Metadata className={styles.count}>
          {issue ?? (
            <>
              <MetadataItem icon={<AlbumIcon />}>
                {t(plural(entry.albumCount, 'album.countOne', 'album.count'), {
                  count: entry.albumCount,
                })}
              </MetadataItem>
              <MetadataItem icon={<TextNumberListLtr16Regular />}>
                {t(plural(entry.tracks.length, 'album.menuTracksOne', 'album.menuTracks'), {
                  count: entry.tracks.length,
                })}
              </MetadataItem>
            </>
          )}
        </Metadata>
      </div>
      <div role="gridcell" className={styles.actions} onClick={(event) => event.stopPropagation()}>
        {props.compact ? (
          <Button
            className={controls.icon}
            appearance="subtle"
            tabIndex={-1}
            icon={<ChevronRight20Regular />}
            aria-label={name}
            onClick={() => props.onSelect(entry.key)}
          />
        ) : (
          <>
            <Button
              className={mergeClasses(classes.action, controls.icon)}
              appearance="subtle"
              tabIndex={-1}
              disabled={disabled}
              icon={<Play20Regular />}
              aria-label={t('genres.play')}
              data-tip={t('genres.play')}
              onClick={() => void genres.actions.play([entry.key], name)}
            />
            <Button
              className={mergeClasses(classes.action, controls.icon)}
              appearance="subtle"
              tabIndex={-1}
              disabled={disabled}
              icon={<Add20Regular />}
              aria-label={t('genres.autoplaylist')}
              data-tip={t('genres.autoplaylist')}
              onClick={() => void genres.actions.send([entry.key], name, true)}
            />
            <Button
              className={mergeClasses(classes.action, controls.icon)}
              appearance="subtle"
              tabIndex={-1}
              icon={<MoreHorizontal20Regular />}
              aria-label={t('common.more')}
              data-tip={t('common.more')}
              onClick={(event) => props.onMenu(entry.key, event.clientX, event.clientY)}
            />
          </>
        )}
      </div>
    </div>
  );
});

export function GenresList(props: GenresListProps) {
  const genres = useService(genresKey);
  const t = useAtomValueRawSync(translateAtom);
  const locale = useAtomValueRawSync(localeAtom);
  const prefs = useAtomValueRawSync(genresPrefsAtom);
  const classes = useStyles();
  const issueText = (issue: GenreIssue) =>
    issue.kind === 'duplicate'
      ? t('genres.duplicate', { name: issue.others[0] ?? '' })
      : t('genres.combined', {
          parts: new Intl.ListFormat(locale.active, {
            type: 'conjunction',
            style: 'narrow',
          }).format(issue.parts),
        });
  const root = useRef<HTMLDivElement>(null);
  const id = useId();
  const [menu, setMenu] = useState<{ keys: readonly string[]; x: number; y: number } | null>(null);
  const select = (key: string) => {
    genres.places.select(key);
    props.onSelect();
  };
  const list = useGenresList(
    props.entries,
    props.focus,
    root,
    props.onFocus,
    (key) => {
      if (!props.compact) genres.places.select(key);
    },
    select,
    (keys, x, y) => setMenu({ keys, x, y }),
    menu !== null,
    props.selection,
  );
  const virtual = useVirtualizer({
    count: props.entries.length,
    getScrollElement: () => props.scroll.current,
    estimateSize: () => 52,
    overscan: 5,
    getItemKey: (index) => props.entries[index]?.key ?? index,
    initialOffset: () => props.scrollTop.current,
  });
  const focusedIndex = props.entries.findIndex((entry) => entry.key === list.focus);
  const previousFocus = useRef(list.focus);
  useEffect(() => {
    if (previousFocus.current === list.focus) return;
    previousFocus.current = list.focus;
    if (focusedIndex >= 0) virtual.scrollToIndex(focusedIndex, { align: 'auto' });
  }, [focusedIndex, list.focus, virtual]);
  useLayoutEffect(() => {
    const element = props.scroll.current;
    if (element) element.scrollTop = props.scrollTop.current;
  }, [props.scroll, props.scrollTop]);
  const open = (entry: GenreEntry, ctrl: boolean, shift: boolean) => {
    root.current?.focus({ preventScroll: true });
    list.select(entry.key, { ctrl, shift });
    if (props.compact && !ctrl && !shift) select(entry.key);
  };
  const openRow = useStableCallback(open);
  const openMenu = useStableCallback((key: string, x: number, y: number) =>
    list.openMenu(key, x, y),
  );
  const selectRow = useStableCallback(select);
  return (
    <aside
      className={styles.root}
      data-compact={props.compact || undefined}
      aria-label={t('genres.title')}
    >
      <div className={styles.tools}>
        <div className={styles.sort}>
          <FindBox
            className={classes.input}
            value={props.text}
            onText={props.onText}
            label={t('genres.filter')}
          />
          <SortMenu
            tool={{ labelled: false }}
            groups={[
              {
                options: SORTS.map((value) => ({ value, label: t(`genres.sort.${value}`) })),
              },
            ]}
            field={prefs.sort}
            descending={prefs.descending}
            onField={(sort) =>
              genres.prefs.update(
                sort === prefs.sort ? { sort } : { sort, descending: sort !== 'name' },
              )
            }
            onDescending={(descending) => genres.prefs.update({ descending })}
          />
        </div>
        <TabList
          size="small"
          aria-label={t('genres.title')}
          selectedValue={props.tidy ? 'tidy' : 'all'}
          onTabSelect={(_, data) => props.onTidy(data.value === 'tidy')}
        >
          <Tab value="all">{t('genres.all')}</Tab>
          <Tab value="tidy">{t('genres.tidy')}</Tab>
        </TabList>
      </div>
      <div
        ref={props.scroll}
        className={styles.scroll}
        onScroll={(event) => {
          props.scrollTop.current = event.currentTarget.scrollTop;
        }}
      >
        <div
          ref={root}
          role="grid"
          tabIndex={0}
          aria-label={t('genres.title')}
          aria-multiselectable
          aria-rowcount={props.entries.length}
          aria-colcount={2}
          aria-activedescendant={focusedIndex < 0 ? undefined : `${id}-${focusedIndex}`}
          style={{ height: virtual.getTotalSize() }}
          className={styles.rows}
        >
          {virtual.getVirtualItems().map((item) => {
            const entry = props.entries[item.index];
            if (!entry) return null;
            const issue = props.tidy ? props.issues.get(entry.key)?.[0] : undefined;
            return (
              <GenreRow
                key={item.key}
                id={`${id}-${item.index}`}
                index={item.index}
                top={item.start}
                entry={entry}
                selected={list.selection.selected.has(entry.key)}
                focused={list.focus === entry.key}
                current={props.selected === entry.key}
                compact={props.compact}
                issue={issue && issueText(issue)}
                onOpen={openRow}
                onMenu={openMenu}
                onSelect={selectRow}
              />
            );
          })}
        </div>
        {props.entries.length === 0 && (
          <p className={styles.empty}>{t(props.tidy ? 'genres.noIssues' : 'genres.noMatch')}</p>
        )}
      </div>
      {menu && <GenresMenu keys={menu.keys} at={menu} onClose={() => setMenu(null)} />}
    </aside>
  );
}
