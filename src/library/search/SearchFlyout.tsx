import { Button, inputClassNames, makeStyles, Portal, tokens } from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import {
  Delete16Regular,
  Dismiss16Regular,
  History16Regular,
  Library16Regular,
  Search16Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { localeAtom, translateAtom } from '../../i18n/locale.ts';
import { objectOpenerKey } from '../../nav/objectOpener.ts';
import { SIDEBAR_COMPANION_ATTR } from '../../nav/sidebar/SidebarKey.tsx';
import { useCommand } from '../../nav/useCommand.ts';
import { useLightDismiss } from '../../nav/useLightDismiss.ts';
import { SEARCH_TAB_KEYS, useSearchSession } from './searchContext.ts';
import { RowSkeleton } from './overview/OverviewSkeleton.tsx';
import { CategoryTiles } from './CategoryTiles.tsx';
import { SearchFeedback } from './SearchFeedback.tsx';
import { SearchInput } from './SearchInput.tsx';
import { SearchResultRow } from './SearchResultRow.tsx';
import {
  searchOptionId,
  type SearchSuggestion,
  type SuggestionGroup,
} from './searchSuggestions.ts';
import { useSearchFlyoutMotion } from './useSearchFlyoutMotion.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import styles from './SearchFlyout.module.css';
import { useService } from '../../kit/useService.ts';
import { searchKey, type SearchCategory } from './searchServices.ts';
import { albumsAtom } from '../albums.ts';
import { PlatformMark } from '../../playback/PlatformMark.tsx';
import { useFloatSurface } from '../../theme/MenuSurface.tsx';
import { onlineSourcesKey } from './online/onlineSources.ts';
import { OnlineSuggestionRow } from './online/OnlineItems.tsx';
import { OnlineObjectMenu, objectTargetOf } from './online/OnlineObjectMenu.tsx';
import { OnlineTrackMenu } from './online/OnlineTrackMenu.tsx';
import type { OnlineTileMenu } from './online/useOnlineTileActions.ts';
import { SearchResultMenu } from './menus/SearchResultMenu.tsx';
import { platformName } from '../../playback/musicPlatforms.ts';
import { musicStatusKey } from '../../playback/musicStatus.ts';
import { SourceMenu } from '../SourceMenu.tsx';
import { platformChoice } from './SearchSourceMenu.tsx';
import type { MessageKey } from '../../i18n/en.ts';
import type {
  MusicAlbum,
  MusicArtist,
  MusicPlatform,
  MusicTrack,
} from '../../server/musicObjects.ts';
import type { TablePoint } from '../../table/tableItems.ts';
import type { SearchHit } from './searchQuery.ts';

const useStyles = makeStyles({
  // 区标题位置上的平台键，字号字重与另一区的标题相同
  platform: {
    minWidth: 0,
    paddingInline: tokens.spacingHorizontalSNudge,
    fontSize: tokens.fontSizeBase300,
    lineHeight: tokens.lineHeightBase300,
    fontWeight: tokens.fontWeightSemibold,
    color: tokens.colorNeutralForeground1,
  },
});

const MAX_WIDTH = 420;

type LibraryGroup = 'best' | 'artists' | 'albums' | 'tracks';
const LIBRARY_GROUPS = new Set<SuggestionGroup>([
  'best',
  'artists',
  'albums',
  'tracks',
] satisfies LibraryGroup[]);
const SECTION_CATEGORIES = [
  ['artists', 'search.artists'],
  ['albums', 'search.albums'],
  ['tracks', 'search.tracks'],
] as const satisfies readonly (readonly [SearchCategory, MessageKey])[];

/** 区标题，右端是各类的个数，点了只看这一边的那一类；个数为 0 的不列，不知道的只写类名 */
function SectionHead({
  title,
  picker,
  mark,
  counts,
  second = false,
  onChoose,
}: {
  readonly title: string;
  /** 给了时占标题的位置 */
  readonly picker?: ReactNode;
  readonly mark: ReactNode;
  readonly counts: Readonly<Partial<Record<SearchCategory, number | null>>>;
  /** 排在另一区下面：上方一条分隔线 */
  readonly second?: boolean;
  onChoose(category: SearchCategory): void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const { active: locale } = useAtomValueRawSync(localeAtom);
  const format = new Intl.NumberFormat(locale);
  return (
    <div className={styles.section} data-second={second || undefined}>
      <span className={styles.mark} aria-hidden>
        {mark}
      </span>
      {picker ? (
        <span className={styles.picker}>{picker}</span>
      ) : (
        <span className={styles.name}>{title}</span>
      )}
      {SECTION_CATEGORIES.map(([category, label]) => {
        const count = counts[category];
        if (count === undefined || count === 0) return null;
        return (
          <button
            key={category}
            type="button"
            className={styles.link}
            onClick={() => onChoose(category)}
          >
            {count === null ? t(label) : `${t(label)} ${format.format(count)}`}
          </button>
        );
      })}
    </div>
  );
}

export function SearchFlyout() {
  const session = useSearchSession();
  const search = useService(searchKey);
  const surface = useFloatSurface();
  const controls = useViewControlStyles();
  const classes = useStyles();
  const t = useAtomValueRawSync(translateAtom);
  const catalog = useAtomValueRawSync(albumsAtom);
  const onlineSources = useService(onlineSourcesKey);
  const sources = useAtomValueRawSync(onlineSources.options);
  const status = useAtomValueRawSync(useService(musicStatusKey).state);
  const recent = useAtomValueRawSync(search.recent.state);
  const preview = useAtomValueRawSync(search.preview.state);
  const artists = useAtomValueRawSync(search.preview.artists);
  const albums = useAtomValueRawSync(search.preview.albums);
  const notice = useAtomValueRawSync(useService(objectOpenerKey).notice);
  const playNotice = useAtomValueRawSync(search.notice);
  const platform = useAtomValueRawSync(search.onlinePreview.platform);
  const onlinePlatform = platformName(t, platform);
  // 只列装了的平台：选中没装的平台时在线一区整个不出，下拉里就换不回来了
  const switchable =
    status.status === 'ready'
      ? sources.filter((source) => status.music.platforms.includes(source.platform))
      : [];
  const onlineKinds = {
    artists: useAtomValueRawSync(search.onlinePreview.kinds.artist),
    albums: useAtomValueRawSync(search.onlinePreview.kinds.album),
    tracks: useAtomValueRawSync(search.onlinePreview.kinds.track),
  };
  const menuFailed = useAtomValueRawSync(search.previewMenu.notice);
  // 媒体库行、在线曲目与在线艺人专辑的右键菜单各一份，同一时刻只开一个；菜单在浮层的组件树里，点它不算点在外面
  const [menuAt, setMenuAt] = useState<TablePoint | null>(null);
  const [onlineMenu, setOnlineMenu] = useState<{
    readonly at: TablePoint;
    readonly tracks: readonly MusicTrack[];
  } | null>(null);
  const [objectMenu, setObjectMenu] = useState<OnlineTileMenu | null>(null);
  const [queueNotice, setQueueNotice] = useState<MessageKey | null>(null);
  const closeMenus = () => {
    search.previewMenu.close();
    setMenuAt(null);
    setOnlineMenu(null);
    setObjectMenu(null);
  };
  const openMenu = (hit: SearchHit, at: TablePoint) => {
    closeMenus();
    void search.previewMenu.open(hit);
    setMenuAt(at);
  };
  const choosePlatform = (next: MusicPlatform) => {
    closeMenus();
    onlineSources.choose(next);
    // 换平台是明确的操作，不等打字的停顿
    search.onlinePreview.load(['artist', 'album', 'track']);
    // 焦点还给搜索框，接着打字或用方向键
    session.show();
  };
  const draft = session.query.trim();
  const online = session.online;
  const known = catalog.status === 'ready' && !catalog.truncated;
  const libraryCounts = {
    artists: known ? artists.length : null,
    albums: known ? albums.length : null,
    tracks: preview.total,
  };
  // 媒体库读完了、一条也没有，下面又有在线一区时，不留一个空的媒体库区
  const libraryMissing =
    online.phase !== 'off' &&
    preview.status === 'ready' &&
    known &&
    artists.length + albums.length + (preview.total ?? 0) === 0;
  const { panel, present } = useSearchFlyoutMotion(session.open);
  const scroller = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ left: 8, top: 40, width: MAX_WIDTH, maxHeight: 500 });
  const markInside = useLightDismiss({
    id: 'search.dismiss',
    open: session.open,
    panel,
    // 搜索框整个（含图标、清除键）都不算在外面
    exempt: (target) =>
      !!target.closest('[data-search-input], [data-search-box], [data-search-trigger]'),
    onDismiss: (escape) => session.close(escape),
  });
  useCommand({
    id: 'search.returnToInput',
    layer: 'overlay',
    keys: [{ key: 'Tab', shift: true }],
    enabled: () =>
      session.open &&
      session.mode === 'sidebar' &&
      document.activeElement === panel.current?.querySelector('button:not(:disabled)'),
    run: () => session.anchor?.focus(),
  });
  useLayoutEffect(() => {
    if (!session.open) return;
    const anchor =
      session.mode === 'sidebar'
        ? (session.anchor?.closest(`.${inputClassNames.root}`) ?? session.anchor)
        : session.anchor;
    const measure = () => {
      const rect = anchor?.getBoundingClientRect();
      const width = Math.min(MAX_WIDTH, window.innerWidth - 16);
      const left = Math.max(8, Math.min(rect?.left ?? 8, window.innerWidth - width - 8));
      const top = Math.max(
        8,
        Math.min(
          session.mode === 'sidebar' ? (rect?.bottom ?? 40) + 4 : (rect?.top ?? 40),
          Math.max(8, window.innerHeight - 240),
        ),
      );
      setBox({ left, top, width, maxHeight: Math.max(100, window.innerHeight - top - 96) });
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (anchor) observer.observe(anchor);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [session.open, session.anchor, session.mode]);
  // 列表能占的高度是最大高度减去输入框、底栏与列表里的提示这些不随条数变的部分，各组条数按它收
  useLayoutEffect(() => {
    const root = panel.current;
    const list = scroller.current;
    if (!session.open || !root || !list) return;
    const style = getComputedStyle(list);
    const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
    let notes = 0;
    for (const note of list.querySelectorAll<HTMLElement>('[data-suggestion-note]'))
      notes += note.offsetHeight;
    const outside = root.offsetHeight - list.clientHeight + padding + notes;
    session.fit(Math.max(0, box.maxHeight - outside));
  });
  useLayoutEffect(() => {
    if (session.active)
      document.getElementById(searchOptionId(session.active))?.scrollIntoView({ block: 'nearest' });
  }, [session.active]);
  if (!present) return null;

  const openObject = (key: string, item: MusicArtist | MusicAlbum) => ({
    onOpen: () => {
      session.select(key);
      session.openOnline(item);
    },
    onMenu: (at: TablePoint) => {
      session.select(key);
      closeMenus();
      setObjectMenu({ at, target: objectTargetOf(item) });
    },
  });
  const row = (item: SearchSuggestion) => {
    const id = searchOptionId(item.key);
    const selected = session.active === item.key;
    switch (item.group) {
      case 'recent':
        return (
          <div key={item.key} className={styles.history} data-selected={selected || undefined}>
            <div
              role="option"
              id={id}
              aria-selected={selected}
              className={styles.word}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => session.accept(item)}
            >
              <History16Regular aria-hidden />
              <span>{item.text}</span>
            </div>
            <Tooltip content={t('search.removeHistory', { text: item.text })} relationship="label">
              <Button
                appearance="subtle"
                size="small"
                icon={<Dismiss16Regular />}
                aria-label={t('search.removeHistory', { text: item.text })}
                onClick={() => {
                  search.recent.remove(item.text);
                  session.show('');
                }}
              />
            </Tooltip>
          </div>
        );
      case 'onlineTracks':
        return (
          <OnlineSuggestionRow
            key={item.key}
            item={item.track}
            id={id}
            selected={selected}
            onOpen={() => {
              session.select(item.key);
              session.submit(session.query, {
                scope: 'online',
                category: 'tracks',
                focus: item.track.ref.id,
              });
            }}
            onPlay={() => session.playOnline(item.track)}
            onMenu={(at) => {
              session.select(item.key);
              closeMenus();
              setOnlineMenu({ at, tracks: [item.track] });
            }}
          />
        );
      case 'onlineArtists':
      case 'onlineAlbums': {
        const target = item.group === 'onlineArtists' ? item.artist : item.album;
        return (
          <OnlineSuggestionRow
            key={item.key}
            item={target}
            id={id}
            selected={selected}
            {...openObject(item.key, target)}
          />
        );
      }
      case 'artists':
      case 'albums':
      case 'tracks':
      case 'best':
      default:
        return (
          <SearchResultRow
            key={item.key}
            hit={item.hit}
            id={id}
            option
            selected={selected}
            onOpen={() => {
              session.select(item.key);
              session.activate(item.hit, session.query);
            }}
            onPlay={() => session.activate(item.hit, session.query, true)}
            onMenu={(hit, at) => {
              session.select(item.key);
              openMenu(hit, at);
            }}
          />
        );
    }
  };
  const rows = (wanted: (group: SuggestionGroup) => boolean) =>
    session.suggestions.filter((item) => wanted(item.group)).map(row);
  const onlineCounts: Partial<Record<SearchCategory, number | null>> = {};
  for (const [category] of SECTION_CATEGORIES) {
    const { status, total, items } = onlineKinds[category];
    if (status === 'ready') onlineCounts[category] = total ?? (items.length ? null : 0);
  }
  const onlineEmpty =
    online.phase === 'ready' &&
    online.artists.length + online.albums.length + online.tracks.length === 0;
  return (
    <Portal>
      <div
        ref={panel}
        {...SEARCH_TAB_KEYS}
        {...(session.mode === 'sidebar' ? { [SIDEBAR_COMPANION_ATTR]: '' } : undefined)}
        style={{ ...box, ...surface.style }}
        className={`${styles.root} ${surface.className}`}
        data-search-flyout
        inert={!session.open}
        aria-hidden={!session.open || undefined}
        onPointerDownCapture={markInside}
        onBlurCapture={(event) => {
          const next = event.relatedTarget;
          // 右键菜单与平台菜单经 Portal 挂在外面，焦点进菜单不算离开下拉
          if (
            next instanceof Element &&
            !event.currentTarget.contains(next) &&
            !next.closest('[data-search-input], [data-context-menu-owner], [data-menu-layer]')
          )
            session.close();
        }}
        aria-label={t('search.suggestions')}
      >
        {session.mode === 'flyout' && (
          <div className={styles.input}>
            <SearchInput mode="flyout" />
          </div>
        )}
        {!draft && (
          <div className={styles.heading}>
            <span>{t('search.recent')}</span>
            <Tooltip content={t('search.clearHistory')} relationship="label">
              <Button
                appearance="subtle"
                size="small"
                icon={<Delete16Regular />}
                disabled={!recent.items.length}
                aria-label={t('search.clearHistory')}
                onClick={() => {
                  search.recent.clear();
                  session.show('');
                }}
              />
            </Tooltip>
          </div>
        )}
        <div ref={scroller} className={styles.scroller}>
          <div
            id="global-search-suggestions"
            role="listbox"
            aria-label={t('search.suggestions')}
            aria-busy={preview.status === 'loading' || online.phase === 'waiting'}
          >
            {!draft && rows((group) => group === 'recent')}
            {!!draft && !libraryMissing && (
              <div role="group" aria-label={t('online.scopeLibrary')}>
                <SectionHead
                  title={t('online.scopeLibrary')}
                  mark={<Library16Regular />}
                  counts={libraryCounts}
                  onChoose={(category) =>
                    session.submit(session.query, { scope: 'library', category })
                  }
                />
                {rows((group) => LIBRARY_GROUPS.has(group))}
                <div role="presentation" data-suggestion-note>
                  <SearchFeedback results={search.preview} />
                </div>
              </div>
            )}
            {!!draft && online.phase !== 'off' && (
              <div role="group" aria-label={onlinePlatform}>
                <SectionHead
                  title={onlinePlatform}
                  picker={
                    switchable.length > 1 && (
                      <SourceMenu
                        choices={switchable.map((source) => platformChoice(t, source))}
                        selected={platform}
                        onChoose={choosePlatform}
                        attribute="search-platform"
                        titleClass={classes.platform}
                        menuData={{ 'data-menu-layer': '' }}
                      />
                    )
                  }
                  mark={
                    <PlatformMark
                      logo={sources.find((source) => source.platform === platform)?.logo ?? null}
                    />
                  }
                  counts={onlineCounts}
                  second={!libraryMissing}
                  onChoose={(category) =>
                    session.submit(session.query, { scope: 'online', category })
                  }
                />
                {rows((group) => group.startsWith('online'))}
                {online.phase === 'waiting' && (
                  <div role="status" aria-label={t('album.loading')} className={styles.pending}>
                    {Array.from({ length: session.pendingRows }, (_, at) => (
                      <RowSkeleton key={at} order={at} round={at === 0} />
                    ))}
                  </div>
                )}
                {online.phase === 'failed' && (
                  <div className={styles.notice} role="status">
                    {t(
                      online.failure === 'backend-unavailable'
                        ? 'online.unavailableTitle'
                        : 'online.searchFailed',
                      { platform: onlinePlatform },
                    )}{' '}
                    <Button className={controls.field} size="small" onClick={session.retryOnline}>
                      {t('album.retry')}
                    </Button>
                  </div>
                )}
                {online.phase === 'ready' && onlineEmpty && (
                  <div className={styles.notice} role="status">
                    {t('online.noResults', { text: online.text, platform: onlinePlatform })}
                  </div>
                )}
              </div>
            )}
          </div>
          {!draft && <CategoryTiles onOpen={session.openCategory} />}
          {recent.failed && !session.query && (
            <div role="status" className={styles.notice}>
              {t('search.historyFailed')}{' '}
              <Button
                className={controls.field}
                size="small"
                onClick={() => void search.recent.retry()}
              >
                {t('album.retry')}
              </Button>
            </div>
          )}
          {(notice || playNotice || queueNotice) && (
            <div role="status" className={styles.notice} data-suggestion-note>
              {t(notice ?? playNotice ?? queueNotice ?? 'album.playFailed')}
            </div>
          )}
          {menuFailed && (
            <div role="status" className={styles.notice} data-suggestion-note>
              {t('album.commandFailed')}
            </div>
          )}
        </div>
        <SearchResultMenu
          menu={search.previewMenu}
          at={menuAt}
          text={draft}
          onClose={() => setMenuAt(null)}
        />
        <OnlineTrackMenu
          menu={onlineMenu}
          onClose={() => setOnlineMenu(null)}
          onPlay={(picked) => {
            if (picked[0]) session.playOnline(picked[0]);
          }}
          onQueued={(ok) => setQueueNotice(ok ? null : 'online.queueFailed')}
        />
        <OnlineObjectMenu
          menu={objectMenu}
          onClose={() => setObjectMenu(null)}
          onFailed={setQueueNotice}
        />
        {!!draft && (
          <button type="button" className={styles.footer} onClick={() => session.submit()}>
            <Search16Regular aria-hidden />
            <span>{t('search.viewAll')}</span>
            <kbd aria-hidden>Enter</kbd>
          </button>
        )}
      </div>
    </Portal>
  );
}
