import { Spinner } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefCallback,
} from 'react';
import type { MessageKey } from '../../../i18n/en.ts';
import { localeAtom, translateAtom } from '../../../i18n/locale.ts';
import { choice, finite, textOrNull } from '../../../kit/jsonRead.ts';
import { recordOf } from '../../../kit/localPref.ts';
import { useService } from '../../../kit/useService.ts';
import { useViewSwitch } from '../../../motion/useViewSwitch.ts';
import { createSnapshotSlot } from '../../../nav/navHistory.ts';
import { SEARCH_CATEGORIES } from '../../../nav/places.ts';
import { usePageSnapshot } from '../../../nav/usePageSnapshot.ts';
import { musicStatusKey } from '../../../playback/musicStatus.ts';
import { onlineKey } from '../../../playback/onlineTracks.ts';
import { playingOnlineKeyAtom } from '../../../playback/playback.ts';
import { playingAudibleAtom } from '../../../playback/playingTrack.ts';
import type { MusicSearchKind } from '../../../server/musicProtocol.ts';
import {
  MUSIC_PLATFORMS,
  type MusicPlatform,
  type MusicTrack,
} from '../../../server/musicObjects.ts';
import type { TablePoint } from '../../../table/tableItems.ts';
import { SearchResultList } from '../SearchResultList.tsx';
import {
  NcmSetupPanel,
  OnlineNoResults,
  OnlineSearchFailed,
  OnlineUnavailable,
} from './OnlineEmpty.tsx';
import {
  useBlockedTrack,
  OnlineCompactRow,
  OnlineTrackHeader,
  OnlineTrackRow,
  useUnblock,
} from './OnlineItems.tsx';
import { ONLINE_KIND_LABELS, ONLINE_KIND_OF as KIND_OF } from './onlineCategories.ts';
import { OnlineKindGrid } from './OnlineKindGrid.tsx';
import { OnlineOverview } from './OnlineOverview.tsx';
import { PLATFORM_LABELS } from '../../../playback/musicPlatforms.ts';
import { PlatformMark } from '../../../playback/PlatformMark.tsx';
import { ResultZone } from '../overview/Overview.tsx';
import { TrackColumns } from '../overview/TrackColumns.tsx';
import { onlinePlayKey, onlineSearchSource } from './onlinePlay.ts';
import type { OnlineCategory, OnlineKindState, OnlineSearch } from './onlineSearch.ts';
import { onlineSourcesKey } from './onlineSources.ts';
import { OnlineMore } from './OnlineMore.tsx';
import { OnlineObjectMenu } from './OnlineObjectMenu.tsx';
import { useOnlineTileActions } from './useOnlineTileActions.ts';
import { OnlineTrackMenu } from './OnlineTrackMenu.tsx';
import { usePreviewOnlineTrack } from './usePreviewOnlineTrack.ts';
import { PageNotice } from '../../../kit/PageNotice.tsx';
import {
  OnlineFilterConditions,
  OnlineFilterEmpty,
  OnlineFilterSurface,
  OnlineFilterTools,
} from './OnlineFilter.tsx';
import { ONLINE_FILTER_CODEC, useOnlineFilter, type OnlineFilterView } from './useOnlineFilter.ts';
import { useOnlineFilterSurface } from './useOnlineFilterSurface.ts';
import styles from './OnlineResults.module.css';
import { AlbumsWithElsewhere } from './ElsewhereAlbums.tsx';
import { elsewhereHeadings } from './ElsewhereMark.tsx';
import { useOpenElsewhere } from './useElsewhere.ts';
import { useAlbumSupplement, useSearchSupplement } from './useSearchSupplement.ts';
import { usePlayMv } from './usePlayMv.ts';
import { useScrollBack } from '../useScrollBack.ts';
import { useTabsTier } from '../useTabsTier.ts';
import { useWatchMv } from './useWatchMv.ts';

const TRACK_CELL = { width: null, height: 40, stretch: true } as const;
const keyOfTrack = (track: MusicTrack) => onlineKey(track.ref);
const playsOnEnter = () => true;
/** 字段▾与筛选两枚键的宽度，像素：带文字与只留图标 */
const TOOLS_WIDTH = { labelled: 220, icons: 72 };
/** 筛选时预取到的曲目数：分面与筛选结果按取到的曲目算，只按第一页算太少，取光又太多 */
const FILTER_PREFETCH = 100;

interface OnlineSnapshot {
  readonly category: OnlineCategory;
  /** 离开时看的来源：回来时一起恢复 */
  readonly platform: MusicPlatform;
  readonly top: number;
  readonly active: string | null;
  readonly loaded: number;
  /** 字段与筛选条件 */
  readonly filtering: OnlineFilterView;
}
const SLOT = createSnapshotSlot<OnlineSnapshot>({
  name: 'onlineResults',
  codec: {
    encode: (saved) => ({ ...saved, filtering: ONLINE_FILTER_CODEC.encode(saved.filtering) }),
    decode(value) {
      const saved = recordOf(value);
      const category = choice(SEARCH_CATEGORIES, saved.category);
      const platform = choice(MUSIC_PLATFORMS, saved.platform);
      const top = finite(saved.top);
      const loaded = finite(saved.loaded);
      const active = textOrNull(saved.active);
      const filtering = ONLINE_FILTER_CODEC.decode(saved.filtering);
      return category &&
        platform &&
        top !== undefined &&
        loaded !== undefined &&
        active !== undefined &&
        filtering
        ? { category, platform, top, loaded, active, filtering }
        : undefined;
    },
  },
});

const NO_TRACKS: readonly MusicTrack[] = [];

/** 切到媒体库范围时记下的在线范围现场，切回来照它恢复；只对同一个查询词有效 */
export interface OnlineResume {
  readonly text: string;
  readonly view: OnlineSnapshot;
}

export interface OnlineResultsProps {
  readonly text: string;
  readonly search: OnlineSearch;
  /** 此刻的分类，要是这个来源搜得了的，见 `searchableCategory`；媒体库与在线音乐共用一行页签 */
  readonly category: OnlineCategory;
  onCategory(category: OnlineCategory): void;
  /** 分类页签，`narrow` 时收成下拉；`measure` 挂在页签的外层上，量它占多宽 */
  renderTabs(narrow: boolean, measure: RefCallback<HTMLElement>): ReactNode;
  /** 上方写平台名，点它只看这个平台；页头的来源已写明是哪一家时不给 */
  readonly titled?: boolean;
  /** 进来时选中并滚到这首曲目（平台内的 ID） */
  readonly focus?: string;
  /** 范围切换之间保留现场：卸载时写入，挂上时有同一查询词、同一分类的现场就盖过 `focus` */
  readonly resume: { current: OnlineResume | null };
}

/**
 * 只看一个在线平台时的结果页内容：分类页签兼作命令栏，下面是「全部」的总览或一个分类的全部结果。
 * 平台在页头的来源菜单里换，各平台已取到的结果留着，换回来不重搜
 */
export function OnlineResults({
  text,
  search,
  category,
  onCategory,
  renderTabs,
  titled = false,
  focus,
  resume,
}: OnlineResultsProps) {
  const t = useAtomValueRawSync(translateAtom);
  const { active: locale } = useAtomValueRawSync(localeAtom);
  const player = useService(onlinePlayKey);
  const status = useService(musicStatusKey);
  const sources = useService(onlineSourcesKey);
  const videos = useAtomValueRawSync(sources.videos);
  const options = useAtomValueRawSync(sources.options);
  const platform = useAtomValueRawSync(search.platform);
  const searchable = useAtomValueRawSync(search.searchable);
  const unblock = useUnblock();
  const blocked = useBlockedTrack(unblock);
  const playing = useAtomValueRawSync(playingOnlineKeyAtom);
  const audible = useAtomValueRawSync(playingAudibleAtom);
  const kinds = {
    track: useAtomValueRawSync(search.kinds.track),
    album: useAtomValueRawSync(search.kinds.album),
    artist: useAtomValueRawSync(search.kinds.artist),
    playlist: useAtomValueRawSync(search.kinds.playlist),
    mv: useAtomValueRawSync(search.kinds.mv),
  };
  const [resumed] = useState(() =>
    resume.current?.text === text && resume.current.view.category === category
      ? resume.current.view
      : null,
  );
  const [active, setActive] = useState<string | null>(
    resumed ? resumed.active : focus ? onlineKey({ platform, id: focus }) : null,
  );
  const focusing = useRef(resumed ? undefined : focus);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const { restore: restoreScroll, cancel: cancelRestore } = useScrollBack();
  const [menu, setMenu] = useState<{
    readonly at: TablePoint;
    readonly tracks: readonly MusicTrack[];
    readonly modal?: boolean;
  } | null>(null);
  const [notice, setNotice] = useState<MessageKey | null>(null);
  const playMv = usePlayMv(setNotice);
  const watchMv = useWatchMv(setNotice);
  const preview = usePreviewOnlineTrack();
  const { tileActions, menu: objectMenu, closeMenu } = useOnlineTileActions(setNotice);
  const pending = useRef<OnlineSnapshot | null>(resumed);
  const tracks = kinds.track.items;
  // 字段或条件一变，选中项和菜单作废，列表回到顶上
  const filtering = useOnlineFilter(tracks, text, unblock, {
    initial: resumed?.filtering,
    onRefine: () => {
      setMenu(null);
      setActive(null);
      if (scroller) scroller.scrollTop = 0;
    },
  });
  const { tier, row: controlsRow, tabs: tabsRef } = useTabsTier(TOOLS_WIDTH);
  const surface = useOnlineFilterSurface(tier === 'narrow');
  // 筛选面板开着或筛选生效时往下预取到上限，到了就停，再要靠「更多」键
  const trackState = kinds.track;
  const prefetching =
    category === 'tracks' &&
    (surface.open || filtering.active) &&
    trackState.status === 'ready' &&
    trackState.cursor !== null &&
    !trackState.loadingMore &&
    !trackState.moreFailed &&
    tracks.length < FILTER_PREFETCH;
  useEffect(() => {
    if (prefetching) void search.more('track');
  }, [prefetching, tracks.length, search]);
  // 只有「曲目」分类按字段与条件筛；「全部」里的预览仍是取到的原样
  const queue = category === 'tracks' ? filtering.shown : tracks;
  const found = useSearchSupplement(
    text,
    platform,
    tracks,
    kinds.track.status === 'ready' &&
      tracks.length > 0 &&
      !videos &&
      (category === 'all' || category === 'tracks'),
  );
  // 筛选只管这个平台的结果，筛着时不混进别的平台的歌
  const elsewhere = category === 'tracks' && filtering.active ? NO_TRACKS : found;
  const listed = useMemo(() => [...elsewhere, ...filtering.shown], [elsewhere, filtering.shown]);
  const openElsewhere = useOpenElsewhere();
  const elsewhereAlbums = useAlbumSupplement(
    text,
    platform,
    kinds.album.items,
    kinds.album.status === 'ready' && !videos && (category === 'all' || category === 'albums'),
  );
  // 「全部」只取这个平台搜得了的类；平台搜不了的分类选不上
  const wanted = useMemo(
    () => (category === 'all' ? searchable : [KIND_OF[category]]),
    [category, searchable],
  );
  const reload = useCallback(() => search.load(wanted), [search, wanted]);
  useEffect(() => status.refresh(), [status]);
  useEffect(() => reload(), [reload]);

  const states: OnlineKindState<MusicSearchKind>[] = wanted.map((kind) => kinds[kind]);
  const failures = states.flatMap((state) => (state.status === 'failed' ? [state.failure] : []));
  const failedKinds = wanted.filter((kind) => kinds[kind].status === 'failed');
  const pendingKinds = wanted.filter(
    (kind) => kinds[kind].status === 'idle' || kinds[kind].status === 'loading',
  );
  const loading = pendingKinds.length > 0;
  // 已有结果时不整页转圈：「全部」里还在取的类别只在自己那一节显示忙碌，重试也不让已显示的结果消失
  const shown = states.some((state) => state.items.length > 0);
  const ready = !loading && failures.length < states.length;
  const focusKind = category === 'all' ? null : KIND_OF[category];
  const focusState = focusKind ? kinds[focusKind] : null;

  const capture = (): OnlineSnapshot => ({
    category,
    platform,
    top: scroller?.scrollTop ?? 0,
    active,
    loaded: focusState?.items.length ?? 0,
    filtering: { scope: filtering.scope, filter: filtering.filter },
  });
  usePageSnapshot(
    SLOT,
    {
      capture,
      restore: (snapshot) => {
        pending.current = snapshot;
        shownView.current = `${snapshot.platform}:${snapshot.category}`;
        filtering.restore(snapshot.filtering);
        sources.restore(snapshot.platform);
      },
    },
    ready && !!scroller,
  );
  // 卸载时滚动区还在文档里，布局阶段的清理读得到滚动位置
  const latestCapture = useRef(capture);
  useLayoutEffect(() => {
    latestCapture.current = capture;
  });
  useLayoutEffect(
    () => () => {
      resume.current = { text, view: latestCapture.current() };
    },
    [resume, text],
  );
  // 排在恢复现场的 effect 之前：同一次提交里恢复会先清掉 pending，排在后面就看不到它，返回时会误播切分类的上滑
  const view = `${platform}:${category}`;
  useViewSwitch({ current: scroller }, view, () => pending.current !== null);
  // 返回时先补回离开时已加载的条数，再恢复滚动与焦点项
  useLayoutEffect(() => {
    const saved = pending.current;
    if (!saved || saved.category !== category || !scroller || !ready) return;
    if (focusKind && focusState && saved.loaded > focusState.items.length) {
      if (focusState.loadingMore) return;
      if (focusState.cursor !== null && !focusState.moreFailed) {
        void search.more(focusKind);
        return;
      }
    }
    pending.current = null;
    setActive(saved.active);
    restoreScroll(scroller, saved.top);
  }, [category, scroller, ready, focusKind, focusState, search, restoreScroll]);

  // 列表按选中项保证那一行已画出；画出后滚过去一次
  useLayoutEffect(() => {
    const id = focusing.current;
    const row = id && scroller?.querySelector(`[data-online-track="${CSS.escape(id)}"]`);
    if (!row) return;
    focusing.current = undefined;
    row.scrollIntoView({ block: 'center' });
  });

  // 分类与平台由页面换过来时关菜单与筛选浮层、清选中、回到顶上；后退恢复现场时不清
  const shownView = useRef(view);
  const closeFilter = surface.setOpen;
  useLayoutEffect(() => {
    if (shownView.current === view) return;
    shownView.current = view;
    setMenu(null);
    closeFilter(false);
    setActive(null);
    cancelRestore();
    if (scroller) scroller.scrollTop = 0;
  }, [view, scroller, closeFilter, cancelRestore]);

  const play = useCallback(
    (track: MusicTrack): unknown => {
      setNotice(null);
      if (watchMv(track)) return undefined;
      const index = queue.indexOf(track);
      // 别的平台的歌不在这一批结果里，单独放
      const playing =
        index < 0
          ? player.play([track], 0, onlineSearchSource(text))
          : player.play(queue, index, onlineSearchSource(text));
      return playing.then((ok) => {
        if (!ok) setNotice('songs.playFailed');
      });
    },
    [player, queue, text, watchMv],
  );
  const activate = useCallback(
    (track: MusicTrack): unknown => {
      setActive(keyOfTrack(track));
      const foreign = elsewhere.includes(track);
      return foreign || blocked(track) ? openElsewhere(track, foreign) : play(track);
    },
    [play, blocked, elsewhere, openElsewhere],
  );
  const openMenu = useCallback(
    (track: MusicTrack, at: TablePoint, selection: readonly MusicTrack[] = [track]) => {
      setActive(keyOfTrack(track));
      setMenu({ at, tracks: selection });
    },
    [],
  );
  /** 最佳匹配、视频与 MV 画成卡片，菜单是模态的 */
  const openCardMenu = useCallback((track: MusicTrack, at: TablePoint) => {
    setActive(keyOfTrack(track));
    setMenu({ at, tracks: [track], modal: true });
  }, []);
  // 「曲目」分类的列头放在滚动区外面，滚动时不跟着走；「全部」里的预览照本地结果页不带列头
  const headed = category === 'tracks' && shown && !videos;
  const rowProps = (track: MusicTrack) => ({
    track,
    playing: onlineKey(track.ref) === playing,
    paused: !audible,
    unblock,
    onPlayMv: playMv,
  });
  const listProps = {
    keyOf: keyOfTrack,
    label: t('search.tracks'),
    view: 'online-tracks',
    scroller,
    active,
    onActive: setActive,
    onLand: preview,
    onActivate: activate,
    onMenu: openMenu,
  };

  const body = () => {
    if (failures.includes('not-installed')) return <NcmSetupPanel onReady={reload} />;
    if (failures.includes('backend-unavailable')) return <OnlineUnavailable onRetry={reload} />;
    if (!loading && failures.length === states.length)
      return <OnlineSearchFailed platform={platform} onRetry={reload} />;
    if (!shown && !loading) return <OnlineNoResults platform={platform} text={text} />;
    // 「全部」的版式已知，还在取的各节画骨架
    if (!shown && category !== 'all')
      return <Spinner className={styles.spinner} size="small" aria-label={t('album.loading')} />;
    if (category === 'all')
      return (
        <ResultZone>
          <OnlineOverview
            text={text}
            pending={pendingKinds}
            artists={kinds.artist.items}
            albums={kinds.album.items}
            tracks={tracks}
            playlists={kinds.playlist.items}
            mvs={kinds.mv.items}
            elsewhere={elsewhere}
            elsewhereAlbums={elsewhereAlbums}
            onChoose={onCategory}
            onPlay={activate}
            tileActions={tileActions}
            renderTracks={(items, foreign = false) => (
              <TrackColumns
                {...listProps}
                items={items}
                renderItem={(track, props) => (
                  <OnlineCompactRow {...props} {...rowProps(track)} foreign={foreign} />
                )}
              />
            )}
            videos={videos}
            onTrackMenu={openCardMenu}
          />
        </ResultZone>
      );
    if (category === 'tracks' && filtering.active && filtering.shown.length === 0)
      return (
        <OnlineFilterEmpty
          filtering={filtering}
          loaded={tracks.length}
          available={trackState.total}
        />
      );
    if (category === 'tracks' && !videos)
      return (
        <div className={styles.table}>
          <SearchResultList
            {...listProps}
            items={listed}
            headings={elsewhereHeadings(t, platform, elsewhere, filtering.shown)}
            cell={TRACK_CELL}
            playsOnEnter={playsOnEnter}
            renderItem={(track, props) => (
              <OnlineTrackRow {...props} {...rowProps(track)} foreign={elsewhere.includes(track)} />
            )}
            onAll={async () => filtering.shown}
          />
        </div>
      );
    const grid = (
      <OnlineKindGrid
        category={category}
        artists={kinds.artist}
        albums={kinds.album.items}
        playlists={kinds.playlist.items}
        tracks={category === 'mvs' ? kinds.mv.items : filtering.shown}
        videos={videos}
        scroller={scroller}
        tileActions={tileActions}
        onPlay={activate}
        onTrackMenu={openCardMenu}
      />
    );
    if (category !== 'albums') return grid;
    return (
      <ResultZone>
        <AlbumsWithElsewhere platform={platform} albums={elsewhereAlbums} tileActions={tileActions}>
          {grid}
        </AlbumsWithElsewhere>
      </ResultZone>
    );
  };

  return (
    <>
      <div ref={controlsRow} className={styles.controls} data-online-controls>
        {renderTabs(tier === 'narrow', tabsRef)}
        {category === 'tracks' && (
          <div className={styles.tools}>
            <OnlineFilterTools filtering={filtering} surface={surface} labelled={tier === 'wide'} />
          </div>
        )}
      </div>
      {category === 'tracks' && (
        <>
          <OnlineFilterSurface
            filtering={filtering}
            surface={surface}
            loaded={tracks.length}
            available={trackState.total}
          />
          <OnlineFilterConditions filtering={filtering} />
        </>
      )}
      {/* 提示放在列表上方：放在列表末尾时，滚得较深就看不到 */}
      {((ready && failures.length > 0) || notice) && (
        <div className={styles.notices}>
          {ready && failures.length > 0 && (
            <PageNotice
              className={styles.notice}
              intent="warning"
              action={{ label: t('album.retry'), run: reload }}
            >
              {t('online.partialFailed', {
                kinds: new Intl.ListFormat(locale, { type: 'conjunction' }).format(
                  failedKinds.map((kind) => t(ONLINE_KIND_LABELS[kind])),
                ),
              })}
            </PageNotice>
          )}
          {notice && (
            <PageNotice
              className={styles.notice}
              intent="warning"
              onDismiss={() => setNotice(null)}
            >
              {t(notice)}
            </PageNotice>
          )}
        </div>
      )}
      {headed && (
        <div className={styles.head}>
          <OnlineTrackHeader />
        </div>
      )}
      <div
        ref={setScroller}
        className={styles.scroller}
        tabIndex={-1}
        data-online-results
        data-headed={headed || undefined}
        aria-busy={loading}
      >
        {titled ? (
          <ResultZone
            title={t(PLATFORM_LABELS[platform])}
            mark={
              <PlatformMark
                logo={options.find((option) => option.platform === platform)?.logo ?? null}
              />
            }
            onOpen={() => onCategory(category)}
          >
            {body()}
          </ResultZone>
        ) : (
          body()
        )}
        {ready && focusKind && focusState && (
          <OnlineMore
            more={focusState.cursor !== null}
            loadingMore={focusState.loadingMore}
            moreFailed={focusState.moreFailed}
            scroller={scroller}
            // 开着筛选时，每页筛剩几首撑不满一屏，末尾一直露着；按露出就取会一页接一页把整个搜索取光。
            // 所以改成往下滚一次取一页，预取见 `FILTER_PREFETCH`
            trigger={category === 'tracks' && filtering.active ? 'scroll' : 'visible'}
            onMore={() => void search.more(focusKind)}
          />
        )}
      </div>
      <OnlineTrackMenu
        menu={menu}
        onClose={() => setMenu(null)}
        onPlay={(picked) => {
          if (picked.length === 1 && picked[0]) play(picked[0]);
          else
            void player.play(picked, 0, onlineSearchSource(text)).then((ok) => {
              if (!ok) setNotice('songs.playFailed');
            });
        }}
        onQueued={(ok) => setNotice(ok ? null : 'online.queueFailed')}
        onFailed={setNotice}
      />
      <OnlineObjectMenu menu={objectMenu} onClose={closeMenu} onFailed={setNotice} />
    </>
  );
}
