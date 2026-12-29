import { Button, MenuItem, MenuList, MenuTrigger, Title2 } from '@fluentui/react-components';
import {
  ArrowCircleUp16Regular,
  ArrowClockwise16Regular,
  ArrowDownload48Regular,
  Delete16Regular,
  Dismiss16Regular,
  ArrowClockwise20Regular,
  Folder20Regular,
  FolderOpen16Regular,
  Mic16Regular,
  MoreHorizontal24Regular,
  MusicNote216Regular,
  Pause20Regular,
  Play20Regular,
  Settings20Regular,
} from '@fluentui/react-icons';
import type { LibraryTrack } from 'foo-webview-sdk';
import { fb } from 'foo-webview-sdk/bridge';
import { useAtomValueRawSync } from 'jotai/react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactElement,
} from 'react';
import { settle } from '../../host/hostCall.ts';
import type { MessageKey } from '../../i18n/en.ts';
import { localeAtom, translateAtom } from '../../i18n/locale.ts';
import { pluralAtom } from '../../i18n/plural.ts';
import { AlbumIcon16 } from '../../kit/albumIcons.ts';
import type { ContextMenuCommand } from '../../kit/context-menu/contextMenuItems.ts';
import { EmptyState } from '../../kit/EmptyState.tsx';
import { PageNotice } from '../../kit/PageNotice.tsx';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { useService } from '../../kit/useService.ts';
import { Menu } from '../../motion/Surfaces.tsx';
import { createSnapshotSlot } from '../../nav/navHistory.ts';
import { useObjectOpener } from '../../nav/ObjectLink.tsx';
import { usePageSnapshot } from '../../nav/usePageSnapshot.ts';
import { platformName } from '../../playback/musicPlatforms.ts';
import { onlineKey } from '../../playback/onlineTracks.ts';
import { PlatformMark } from '../../playback/PlatformMark.tsx';
import { playingOnlineKeyAtom } from '../../playback/playback.ts';
import { trackKeyOf } from '../../playback/playbackContract.ts';
import type { RecordedSource } from '../../playback/playbackSource.ts';
import { playingAudibleAtom, playingTrackKeyAtom } from '../../playback/playingTrack.ts';
import { musicStatusKey } from '../../playback/musicStatus.ts';
import { statusSource, type MusicFailureCode } from '../../server/musicProtocol.ts';
import type { MusicPlatform } from '../../server/musicObjects.ts';
import type { TablePoint } from '../../table/tableItems.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { MenuSurface } from '../../theme/MenuSurface.tsx';
import { fileKey } from '../../track/download/downloadedFiles.ts';
import type { DownloadItem } from '../../track/download/records.ts';
import { stopKey } from '../../track/download/reasons.ts';
import { downloadsKey } from '../../track/download/service.ts';
import { beginTrackDrag } from '../../track/drop/beginTrackDrag.ts';
import { dropsKey } from '../../track/drop/drops.ts';
import { trackDisplayTitle } from '../../track/trackDisplayTitle.ts';
import { trackActionsKey } from '../../track/trackActions.ts';
import type { TrackMenuItem } from '../../track/trackMenuEntries.ts';
import { musicTrackLinks } from '../../track/trackLinks.ts';
import { albumListKey } from '../album-list/albumList.ts';
import { OnlineNotice } from '../online/OnlineListStatus.tsx';
import { OnlineTrackMenu } from '../search/online/OnlineTrackMenu.tsx';
import { onlinePlayKey } from '../search/online/onlinePlay.ts';
import { useOnlineDrag } from '../search/online/useOnlineDrag.ts';
import { CategoryTabs } from '../search/SearchCategoryTabs.tsx';
import { SearchResultList } from '../search/SearchResultList.tsx';
import { dragTracks } from '../trackDrag.ts';
import { TrackMenu } from '../TrackMenu.tsx';
import { DiskUsage } from './DiskUsage.tsx';
import {
  DEFAULT_DOWNLOAD_SORT,
  DownloadHeader,
  sortDownloads,
  toggleDownloadSort,
  type DownloadSort,
} from './DownloadHeader.tsx';
import { DownloadRow, type DownloadRowActions } from './DownloadRow.tsx';
import styles from './DownloadsPage.module.css';
import { TrashDialog } from './TrashDialog.tsx';

/** 从下载页起播的来源，点它回到这一页 */
const DOWNLOADS_SOURCE: RecordedSource = { kind: 'downloads', subject: 'track', name: '' };
/** 高度与样式表的 `.row` 一致 */
const CELL = { width: null, height: 56, stretch: true } as const;
const keyOf = (item: DownloadItem) => item.id;
const playsOnEnter = () => true;

type Tab = 'active' | 'done';

const SLOT = createSnapshotSlot<{
  readonly tab: Tab;
  readonly top: number;
  readonly sort: DownloadSort;
}>();

/** 右键菜单的作用对象，按列表次序 */
interface MenuTarget {
  readonly at: TablePoint;
  readonly items: readonly DownloadItem[];
  /** 其中在媒体库里的文件；点的那一首不在媒体库里时为空，出在线曲目的菜单 */
  readonly local: readonly LibraryTrack[];
}

export function DownloadsPage() {
  const t = useAtomValueRawSync(translateAtom);
  const { active: locale } = useAtomValueRawSync(localeAtom);
  const controls = useViewControlStyles();
  const downloads = useService(downloadsKey);
  const actions = useService(trackActionsKey);
  const opener = useObjectOpener();
  const online = useService(onlinePlayKey);
  const read = useAtomValueRawSync(useService(musicStatusKey).state);
  const { items, paused, halted, stopped, active } = useAtomValueRawSync(downloads.state);
  const root = useAtomValueRawSync(downloads.root);
  const usage = useAtomValueRawSync(downloads.usage);
  const files = useAtomValueRawSync(downloads.files);
  const missing = useAtomValueRawSync(downloads.missing);
  const upgradeState = useAtomValueRawSync(downloads.upgradeState);
  const plural = useAtomValueRawSync(pluralAtom);
  const [sort, setSort] = useState<DownloadSort>(DEFAULT_DOWNLOAD_SORT);

  /** 已完成的记录在媒体库里对应的文件 */
  const fileOf = useCallback(
    ({ id, status, path }: DownloadItem) =>
      status === 'done' && path && !missing.has(id) ? files?.get(fileKey(path)) : undefined,
    [files, missing],
  );
  const localOf = (item: DownloadItem) => fileOf(item)?.track;
  const lists = useMemo(
    () => ({
      active: items.filter((item) => item.status !== 'done'),
      done: sortDownloads(
        items
          .filter((item) => item.status === 'done')
          // 记录里没有音质或大小时取文件的
          .map((item) => {
            const file = fileOf(item);
            const quality = item.quality ?? file?.quality;
            const bytes = item.bytes ?? file?.track.fileSize;
            return { ...item, ...(quality ? { quality } : {}), ...(bytes ? { bytes } : {}) };
          }),
        sort,
        locale,
        t,
        (item) => {
          const local = fileOf(item)?.track;
          return local ? trackDisplayTitle(local) : item.track.title;
        },
      ),
    }),
    [items, sort, locale, t, fileOf],
  );
  const drops = useService(dropsKey);
  const trackMenu = useService(albumListKey).menu;
  const onlineDrag = useOnlineDrag();
  const playingKey = useAtomValueRawSync(playingTrackKeyAtom);
  const playingOnline = useAtomValueRawSync(playingOnlineKeyAtom);
  const audible = useAtomValueRawSync(playingAudibleAtom);
  // 打开页面与窗口重新获得焦点时，逐个核对文件是否存在
  useEffect(() => {
    const check = () => void downloads.refresh(true);
    check();
    window.addEventListener('focus', check);
    return () => window.removeEventListener('focus', check);
  }, [downloads]);
  // 状态读得到说明后端已连上，剩余空间要经它读
  const connected = read.status === 'ready';
  useEffect(() => void downloads.refresh(), [downloads, files, lists.done.length, root, connected]);
  const [tab, setTab] = useState<Tab>(() =>
    !lists.active.length && lists.done.length ? 'done' : 'active',
  );
  const rows = lists[tab];
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuTarget | null>(null);
  const [notice, setNotice] = useState<MessageKey | null>(null);
  const [trashing, setTrashing] = useState<readonly DownloadItem[] | null>(null);
  const [restoreTop, setRestoreTop] = useState<number | null>(null);
  usePageSnapshot(
    SLOT,
    {
      capture: () => ({ tab, top: scroller?.scrollTop ?? 0, sort }),
      restore: (snapshot) => {
        setTab(snapshot.tab);
        setSort(snapshot.sort);
        setRestoreTop(snapshot.top);
      },
    },
    scroller !== null,
  );
  useLayoutEffect(() => {
    if (restoreTop === null || !scroller) return;
    scroller.scrollTop = restoreTop;
    setRestoreTop(null);
  }, [restoreTop, scroller]);

  const localsOf = (items: readonly DownloadItem[]) => items.flatMap((item) => localOf(item) ?? []);
  const playingOf = (item: DownloadItem) => {
    const local = localOf(item);
    const current =
      onlineKey(item.track.ref) === playingOnline ||
      (local !== undefined && trackKeyOf(local) === playingKey);
    return !current ? 'none' : audible ? 'active' : 'paused';
  };

  /** 从所点的一首起播 `items`：已完成的放文件，未完成的与找不到文件的在线播放 */
  function play(items: readonly DownloadItem[], item: DownloadItem) {
    setNotice(null);
    // 菜单打开期间列表可能重算过，按 `id` 认
    const same = ({ id }: DownloadItem) => id === item.id;
    if (item.status !== 'done' || missing.has(item.id)) {
      const tracks = items.map(({ track }) => track);
      void online.play(tracks, items.findIndex(same), DOWNLOADS_SOURCE).then((ok) => {
        if (!ok) setNotice('songs.playFailed');
      });
      return;
    }
    const kept = items.filter(({ id, path }) => path && !missing.has(id));
    const at = kept.findIndex(same);
    const paths = kept.flatMap(({ path }) => path ?? []);
    if (at >= 0) void actions.playPaths(paths, at, DOWNLOADS_SOURCE);
  }

  const rowActions: DownloadRowActions = {
    remove: (id) => downloads.remove([id]),
    retry: (id) => downloads.retry([id]),
    resume: downloads.resumeFrom,
    play: (item) => play(rows, item),
    reveal: (path) => void settle(() => fb.shell.showInExplorer(path)),
    drag(event, items, lead) {
      const first = localOf(lead);
      if (first) beginTrackDrag(drops, event, dragTracks(localsOf(items), t, first));
      else
        onlineDrag.tracks(
          event,
          items.map(({ track }) => track),
          lead.track,
        );
    },
  };

  function openMenu(item: DownloadItem, at: TablePoint, items: readonly DownloadItem[]) {
    const anchor = localOf(item);
    const local = anchor ? localsOf(items) : [];
    if (anchor) void trackMenu.prepare(local, anchor, 0, () => play(rows, item));
    setMenu({ at, items, local });
  }
  const only = menu?.items.length === 1 ? menu.items[0] : undefined;
  const picked = menu?.items ?? [];
  // 文件还在的不重新下载，只能升级音质
  const again = picked.filter(({ id, status }) => status === 'failed' || missing.has(id));
  const better = picked.filter((item) => upgradeState(item) === 'available');
  const onDisk = picked.filter(({ id, status }) => status === 'done' && !missing.has(id));
  const reached = picked.some((item) => upgradeState(item) === 'reached');
  const command = (
    id: string,
    label: MessageKey,
    icon: ReactElement,
    onSelect: () => void,
  ): ContextMenuCommand => ({ kind: 'command', id, label: t(label), icon, onSelect });
  const sourceOf = (platform: MusicPlatform) =>
    read.status === 'ready' ? statusSource(read.music, platform) : null;
  // 下完的行出本地曲目菜单，里面的「转到」都去本地页面，平台上的单曲、专辑与艺人页放进子菜单
  const links = only && menu?.local.length ? musicTrackLinks(only.track) : undefined;
  const artists = links?.artists ?? [];
  const onlinePages = [
    {
      id: 'song',
      ref: links?.song?.ref,
      label: t('download.goOnline.song'),
      icon: <MusicNote216Regular />,
    },
    {
      id: 'album',
      ref: links?.album?.ref,
      label: t('download.goOnline.album'),
      icon: <AlbumIcon16 />,
    },
    // 多位艺人时各列名字
    ...artists.map(({ text, ref }, index) => ({
      id: `artist:${index}`,
      ref,
      label: artists.length > 1 ? text : t('download.goOnline.artist'),
      icon: <Mic16Regular />,
    })),
  ].flatMap(({ id, ref, ...entry }): ContextMenuCommand[] =>
    ref && opener.availability(ref) === 'ready'
      ? [
          {
            kind: 'command',
            id: `go-online:${id}`,
            onSelect: () => void opener.open(ref),
            ...entry,
          },
        ]
      : [],
  );
  const extra: TrackMenuItem[] = [
    ...(only && onlinePages.length
      ? [
          {
            kind: 'submenu' as const,
            id: 'go-online',
            label: t('download.goOnline', { platform: platformName(t, only.track.ref.platform) }),
            icon: <PlatformMark logo={sourceOf(only.track.ref.platform)?.brand?.logo ?? null} />,
            items: onlinePages,
          },
        ]
      : []),
    ...(only?.status === 'done' && only.path && !missing.has(only.id)
      ? [
          command('reveal', 'download.reveal', <FolderOpen16Regular />, () => {
            if (only.path) rowActions.reveal(only.path);
          }),
        ]
      : []),
    ...(better.length || reached
      ? [
          {
            ...command('upgrade', 'download.upgrade', <ArrowCircleUp16Regular />, () =>
              downloads.upgrade(better.map(keyOf)),
            ),
            ...(better.length ? {} : { disabled: true, reason: t('download.upgradeReached') }),
          },
        ]
      : []),
    ...(again.length
      ? [
          command(
            'download-again',
            tab === 'done' ? 'download.again' : 'download.retry',
            <ArrowClockwise16Regular />,
            () => downloads.retry(again.map(keyOf)),
          ),
        ]
      : []),
    command(
      'forget',
      picked.some(({ status }) => status !== 'waiting') ? 'download.forget' : 'download.cancel',
      <Dismiss16Regular />,
      () => downloads.remove(picked.map(keyOf)),
    ),
    ...(onDisk.length
      ? [command('trash', 'download.trash', <Delete16Regular />, () => setTrashing(onDisk))]
      : []),
  ];

  const waiting = lists.active.some((item) => item.status === 'waiting');
  const failed = lists.active.filter((item) => item.status === 'failed');
  const stops = Object.entries(stopped) as [MusicPlatform, MusicFailureCode][];

  return (
    <section className={styles.page} data-page="downloads" aria-label={t('place.downloads')}>
      <header className={styles.header}>
        <div className={styles.titleRow}>
          <Title2 as="h1" className={styles.title}>
            {t('place.downloads')}
          </Title2>
          <div className={styles.actions}>
            {tab === 'active' && waiting && !halted && (
              <Button
                appearance="subtle"
                icon={paused ? <Play20Regular /> : <Pause20Regular />}
                onClick={paused ? downloads.resume : downloads.pause}
              >
                {t(paused ? 'download.resume' : 'download.pauseAll')}
              </Button>
            )}
            {tab === 'active' && failed.length > 0 && (
              <Button
                appearance="subtle"
                icon={<ArrowClockwise20Regular />}
                onClick={() => downloads.retry(failed.map(keyOf))}
              >
                {t('download.retryAll')}
              </Button>
            )}
            <Button
              appearance="subtle"
              icon={<Folder20Regular />}
              disabled={!root}
              onClick={() => root && rowActions.reveal(root)}
            >
              {t('download.openFolder')}
            </Button>
            <Button
              appearance="subtle"
              icon={<Settings20Regular />}
              onClick={downloads.openSettings}
            >
              {t('download.settings')}
            </Button>
            {lists.done.length > 0 && (
              <Menu>
                <MenuTrigger disableButtonEnhancement>
                  <Tooltip content={t('common.more')} relationship="label">
                    <Button
                      appearance="subtle"
                      shape="circular"
                      className={controls.icon}
                      icon={<MoreHorizontal24Regular />}
                    />
                  </Tooltip>
                </MenuTrigger>
                <MenuSurface>
                  <MenuList>
                    <MenuItem onClick={downloads.clearDone}>{t('download.clearDone')}</MenuItem>
                  </MenuList>
                </MenuSurface>
              </Menu>
            )}
          </div>
        </div>
        <div className={styles.tabs}>
          <CategoryTabs<Tab>
            category={tab}
            label={t('download.tabs')}
            narrow={false}
            options={(['active', 'done'] as const).map((value) => ({
              value,
              label: t(`download.tab.${value}`),
              count: lists[value].length,
            }))}
            onChoose={setTab}
          />
          {usage && <DiskUsage usage={usage} />}
        </div>
      </header>
      {halted && (
        <PageNotice
          intent="error"
          className={styles.notice}
          action={{ label: t('download.resume'), run: downloads.resume }}
        >
          {t(`download.halt.${halted}`)}
        </PageNotice>
      )}
      {stops.map(([platform, code]) => (
        <PageNotice
          key={platform}
          intent="warning"
          className={styles.notice}
          action={{
            label: t('download.resume'),
            run: () => downloads.resumePlatform(platform),
          }}
        >
          {t(stopKey(code), {
            platform: platformName(t, platform),
          })}
        </PageNotice>
      ))}
      {tab === 'done' && missing.size > 0 && (
        <PageNotice
          intent="warning"
          className={styles.notice}
          action={{ label: t('download.again'), run: () => downloads.retry([...missing]) }}
          secondary={{ label: t('download.forget'), run: () => downloads.remove([...missing]) }}
        >
          {t(plural(missing.size, 'download.missingNoticeOne', 'download.missingNotice'), {
            count: missing.size,
          })}
        </PageNotice>
      )}
      {notice && (
        <div className={styles.notice}>
          <OnlineNotice notice={notice} onDismiss={() => setNotice(null)} />
        </div>
      )}
      <div ref={setScroller} className={styles.list}>
        {rows.length ? (
          <SearchResultList
            key={tab}
            items={rows}
            keyOf={keyOf}
            cell={CELL}
            playsOnEnter={playsOnEnter}
            renderItem={(item, props) => {
              const info = sourceOf(item.track.ref.platform);
              return (
                <DownloadRow
                  {...props}
                  item={item}
                  local={localOf(item)}
                  gone={missing.has(item.id)}
                  playing={playingOf(item)}
                  active={active?.id === item.id ? active : null}
                  held={paused || !!halted || !!stopped[item.track.ref.platform]}
                  logo={info?.brand?.logo ?? null}
                  member={info?.account?.vip === true}
                  actions={rowActions}
                />
              );
            }}
            scroller={scroller}
            label={t('place.downloads')}
            view="downloads"
            active={focused}
            onActive={setFocused}
            onActivate={rowActions.play}
            onMenu={openMenu}
            onAll={() => Promise.resolve(rows)}
            header={
              tab === 'done' ? (
                <DownloadHeader
                  sort={sort}
                  onSort={(key) => setSort((current) => toggleDownloadSort(current, key))}
                />
              ) : undefined
            }
          />
        ) : (
          <EmptyState icon={<ArrowDownload48Regular />} title={t('download.empty')} />
        )}
      </div>
      <TrackMenu
        at={menu?.local.length ? menu.at : null}
        extra={extra}
        onClose={() => setMenu(null)}
      />
      <OnlineTrackMenu
        menu={
          menu && !menu.local.length
            ? { at: menu.at, tracks: menu.items.map(({ track }) => track) }
            : null
        }
        noDownload
        extra={extra}
        onClose={() => setMenu(null)}
        onPlay={() => {
          const [first] = menu?.items ?? [];
          if (first) play(only ? rows : (menu?.items ?? []), first);
        }}
        onQueued={(ok) => setNotice(ok ? null : 'online.queueFailed')}
      />
      <TrashDialog
        items={trashing}
        onClose={() => setTrashing(null)}
        onConfirm={(ids) => void downloads.trash(ids)}
      />
    </section>
  );
}
