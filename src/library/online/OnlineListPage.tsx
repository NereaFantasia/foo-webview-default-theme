import { Spinner } from '@fluentui/react-components';
import { Search48Regular, Subtract16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { useContext, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { EmptyState } from '../../kit/EmptyState.tsx';
import { CoverTheme } from '../../covers/CoverTheme.tsx';
import { motionCoverOnAtom } from '../../covers/motionCover.ts';
import type { MessageKey } from '../../i18n/en.ts';
import { localeAtom, translateAtom } from '../../i18n/locale.ts';
import { choice, finite, textOrNull } from '../../kit/jsonRead.ts';
import { recordOf } from '../../kit/localPref.ts';
import { useService } from '../../kit/useService.ts';
import { createSnapshotSlot, readSnapshot } from '../../nav/navHistory.ts';
import { readOnlineListSubject, type OnlineListSubject, type PageProps } from '../../nav/places.ts';
import { PageEntryContext, usePageSnapshot } from '../../nav/usePageSnapshot.ts';
import { accountFavoritesKey } from '../../playback/accountFavorites.ts';
import { musicStatusKey } from '../../playback/musicStatus.ts';
import { onlineListKey, onlineListsKey, ownerCover } from '../../playback/onlineLists.ts';
import { onlineCoverUrl, onlineKey } from '../../playback/onlineTracks.ts';
import { playingOnlineKeyAtom } from '../../playback/playback.ts';
import { playbackKey } from '../../playback/playbackContract.ts';
import { playbackSourceAtom } from '../../playback/playbackSource.ts';
import type { MusicListKind } from '../../server/musicProtocol.ts';
import { platformName } from '../../playback/musicPlatforms.ts';
import type { MusicTrack } from '../../server/musicObjects.ts';
import { discTrackText, trackNumberText } from '../../table/cellText.ts';
import type { TablePoint } from '../../table/tableItems.ts';
import { DETAIL_TRACK_HEIGHT, DETAIL_TRACK_HEIGHT_COVER } from '../detail/DetailTrackLine.tsx';
import { DetailFrame } from '../detail/DetailFrame.tsx';
import { DetailTools } from '../detail/DetailTools.tsx';
import { playbackPausedAtom } from '../playingAlbum.ts';
import { SearchResultList } from '../search/SearchResultList.tsx';
import {
  ONLINE_COLUMN_LABELS,
  ONLINE_TRACK_LAYOUTS,
  type OnlineTrackSort,
} from '../search/online/onlineColumns.ts';
import { useBlockedTrack, useUnblock } from '../search/online/OnlineItems.tsx';
import { OnlineObjectMenu, objectTargetOf } from '../search/online/OnlineObjectMenu.tsx';
import { onlineListSource, onlinePlayKey } from '../search/online/onlinePlay.ts';
import { OnlineMore } from '../search/online/OnlineMore.tsx';
import { OnlineTrackMenu } from '../search/online/OnlineTrackMenu.tsx';
import { usePreviewOnlineTrack } from '../search/online/usePreviewOnlineTrack.ts';
import { OnlineAlbumTail } from './OnlineAlbumTail.tsx';
import { OnlineListTrackRow } from './OnlineListTrackRow.tsx';
import { OnlineArtistPage } from './OnlineArtistPage.tsx';
import { AlbumCredits } from '../detail/AlbumCredits.tsx';
import {
  OnlineListHeader,
  ownerCredit,
  ownerMotion,
  ownerName,
  releaseDay,
} from './OnlineListHeader.tsx';
import { OnlineFailureView, OnlineNotice } from './OnlineListStatus.tsx';
import {
  allInstrumental,
  commonQuality,
  discCountOf,
  discGroups,
  discPositions,
  onlineListRows,
  onlineSort,
  onlineSortFields,
  shuffled,
  totalSeconds,
  type OnlineSortField,
} from './onlineListRows.ts';
import styles from './OnlineListPage.module.css';
import { useOpenElsewhere } from '../search/online/useElsewhere.ts';
import { usePlayMv } from '../search/online/usePlayMv.ts';
import { removeFromPlaylist } from '../../track/playlistWrites.ts';
import { usePartlySaved } from '../../track/useAppleLibrary.ts';

const ORDER_LABELS = {
  album: 'albumDetail.albumOrder',
  playlist: 'onlineList.order.playlist',
  artist: 'onlineList.order.artist',
  daily: 'onlineList.order.daily',
} as const satisfies Record<MusicListKind, MessageKey>;
const MISSING = {
  album: 'onlineList.missing.album',
  playlist: 'onlineList.missing.playlist',
  artist: 'onlineList.missing.artist',
  daily: 'onlineList.missing.daily',
} as const satisfies Record<MusicListKind, MessageKey>;
const FAILED = {
  album: 'onlineList.failed.album',
  playlist: 'onlineList.failed.playlist',
  artist: 'onlineList.failed.artist',
  daily: 'onlineList.failed.daily',
} as const satisfies Record<MusicListKind, MessageKey>;
const COVER_CELL = { width: null, height: DETAIL_TRACK_HEIGHT_COVER, stretch: true } as const;
const PLAIN_CELL = { width: null, height: DETAIL_TRACK_HEIGHT, stretch: true } as const;
const NO_TRACKS: readonly MusicTrack[] = [];
const keyOfTrack = (track: MusicTrack) => track.ref.id;
const playingKeyOf = (track: MusicTrack) => onlineKey(track.ref);
const playsOnEnter = () => true;

interface ListSnapshot {
  readonly top: number;
  readonly active: string | null;
  readonly sort: OnlineTrackSort | null;
  readonly query: string;
  /** 离开时已取到的曲目数：歌单的缓存被丢掉时，回来先补到这么多再恢复滚动 */
  readonly loaded: number;
}

/** 读回一份排序；`null` 是列表本来的顺序，认不出的列答 undefined */
function readSort(value: unknown): OnlineTrackSort | null | undefined {
  if (value === null) return null;
  const { column, descending } = recordOf(value);
  const known = choice(ONLINE_TRACK_LAYOUTS.localFavorites, column);
  return known && typeof descending === 'boolean' ? { column: known, descending } : undefined;
}

const SLOT = createSnapshotSlot<ListSnapshot>({
  name: 'onlineList',
  codec: {
    encode: (saved) => saved,
    decode(value) {
      const saved = recordOf(value);
      const top = finite(saved.top);
      const loaded = finite(saved.loaded);
      const active = textOrNull(saved.active);
      const sort = readSort(saved.sort);
      const { query } = saved;
      return top !== undefined &&
        loaded !== undefined &&
        active !== undefined &&
        sort !== undefined &&
        typeof query === 'string'
        ? { top, loaded, active, sort, query }
        : undefined;
    },
  },
});

/**
 * 在线列表页：在线专辑、歌单（含榜单）与艺人的热门曲目共用。页头照本地专辑详情页，工具行的查找与排序只作用于
 * 已取到的曲目；歌单滚到底接着取。数据由在线列表服务按列表缓存，后退、前进回来不必重取
 */
export function OnlineListPage({ place }: PageProps) {
  const list = useMemo(() => readOnlineListSubject(place.subject ?? ''), [place.subject]);
  // 主体只由地点表写入；读不出时（存下的来源被改坏）不画内容，后退照常可用
  if (!list) return null;
  // 艺人页的骨架与专辑、歌单页不同（单栏、没有页签与曲目表），单独一个页面
  if (list.kind === 'artist') return <OnlineArtistPage key={onlineListKey(list)} list={list} />;
  return <OnlineList key={onlineListKey(list)} list={list} />;
}

function OnlineList({ list }: { readonly list: OnlineListSubject }) {
  const t = useAtomValueRawSync(translateAtom);
  const { active: locale } = useAtomValueRawSync(localeAtom);
  const lists = useService(onlineListsKey);
  const player = useService(onlinePlayKey);
  const playback = useService(playbackKey);
  const status = useService(musicStatusKey);
  const unblock = useUnblock();
  const blocked = useBlockedTrack(unblock);
  const openElsewhere = useOpenElsewhere();
  const state = useAtomValueRawSync(lists.lists).get(onlineListKey(list));
  const playing = useAtomValueRawSync(playingOnlineKeyAtom);
  const source = useAtomValueRawSync(playbackSourceAtom);
  const paused = useAtomValueRawSync(playbackPausedAtom);
  useEffect(() => lists.want(list), [lists, list]);
  useEffect(() => status.refresh(), [status]);

  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  // 量到宽度之前是 null：头部的高随宽窄变，交还的滚动要等它定下来
  const [narrow, setNarrow] = useState<boolean | null>(null);
  const [sort, setSort] = useState<OnlineTrackSort | null>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState<string | null>(null);
  const [notice, setNotice] = useState<MessageKey | null>(null);
  const playMv = usePlayMv(setNotice);
  const store = useStore();
  const accounts = useService(accountFavoritesKey);
  const editable = useAtomValueRawSync(accounts.editable(list.ref.platform, list.ref.id));
  const preview = usePreviewOnlineTrack();
  const [trackMenu, setTrackMenu] = useState<{
    readonly at: TablePoint;
    readonly tracks: readonly MusicTrack[];
  } | null>(null);
  const [objectMenu, setObjectMenu] = useState<TablePoint | null>(null);
  const [restoring, setRestoring] = useState<ListSnapshot | null>(null);
  // 带进来的那一首只在第一次进来时定位，后退、前进回来按快照
  const entry = useContext(PageEntryContext);
  const [focus, setFocus] = useState(() =>
    entry && readSnapshot(SLOT, entry) ? null : (list.focus ?? null),
  );
  const [reveal, setReveal] = useState<string | null>(null);

  const loaded = state?.owner ?? null;
  // 每日推荐的名字由界面按语言写，不用包给的
  const owner =
    loaded && list.kind === 'daily'
      ? { ...loaded, title: t('onlineList.kind.daily'), description: null }
      : loaded;
  const items = state?.items ?? NO_TRACKS;
  const ready = state?.phase === 'ready';
  const isAlbum = list.kind === 'album';
  // 专辑与多 P 视频的各首同属一件作品：封面与页头相同，一次取全，共同的音质写到页头。
  // 其余列表分页取，共同的音质会随取到的曲目变
  const whole = isAlbum || (owner !== null && 'cover' in owner && owner.video !== undefined);
  const quality = useMemo(() => (whole ? commonQuality(items) : null), [whole, items]);
  const seconds = useMemo(() => (whole ? totalSeconds(items) : null), [whole, items]);
  // 整张都是纯音乐时页头写一次、行里不标；还有没取到的页时不能下这个结论
  const instrumental = useMemo(
    () => state?.cursor === null && allInstrumental(items),
    [state?.cursor, items],
  );
  const partly = usePartlySaved(items, list.library === true);
  const showAlbum = useMemo(
    () => !isAlbum && items.some((track) => track.album !== null),
    [isAlbum, items],
  );
  const collator = useMemo(
    () => new Intl.Collator(locale, { numeric: true, sensitivity: 'base' }),
    [locale],
  );
  const rows = useMemo(
    () => onlineListRows(items, query, sort, collator),
    [items, query, sort, collator],
  );
  const positions = useMemo(() => discPositions(items), [items]);
  const discCount = useMemo(() => (isAlbum ? discCountOf(items) : 1), [isAlbum, items]);
  // 与本地专辑页相同：按专辑顺序时分碟，按别的字段排时平铺，序号写成「碟.曲」
  const byDisc = discCount > 1 && (sort === null || sort.column === 'number');
  const numberOf = (track: MusicTrack) => {
    const trackNumber = positions.get(track) ?? 0;
    return discCount > 1 && !byDisc
      ? discTrackText({ trackNumber, discNumber: track.disc ?? 1 }, discCount)
      : trackNumberText({ trackNumber });
  };
  // 只有一首的专辑，标热门没有意义
  const popular = items.length > 1 ? state?.about?.popular : undefined;
  const playedHere = (() => {
    if (!playing || !source || source.kind !== onlineListSource(list).kind) return false;
    const from = readOnlineListSubject(source.subject);
    return from?.ref.platform === list.ref.platform && from.ref.id === list.ref.id;
  })();
  // 动态封面与静态封面可能不是同一张图：播放动态封面时，页面的颜色跟着它走
  const motionOn = useAtomValueRawSync(motionCoverOnAtom);
  const frame = owner && motionOn ? ownerMotion(owner)?.frame : null;
  const cover = frame ?? (owner ? ownerCover(owner) : null);

  // 起播来源写此刻的名字：进来时带的名字可能是搜索结果里的旧写法。来源不带要定位的曲目
  const start = (tracks: readonly MusicTrack[], index: number): unknown => {
    setNotice(null);
    const named = { kind: list.kind, ref: list.ref, title: owner ? ownerName(owner) : list.title };
    return player.play(tracks, index, onlineListSource(named)).then((ok) => {
      if (!ok) setNotice('songs.playFailed');
    });
  };

  usePageSnapshot(
    SLOT,
    {
      capture: () => ({
        top: scroller?.scrollTop ?? 0,
        active,
        sort,
        query,
        loaded: items.length,
      }),
      restore: (snapshot) => {
        setRestoring(snapshot);
        setSort(snapshot.sort);
        setQuery(snapshot.query);
      },
    },
    ready && scroller !== null && narrow !== null,
  );
  // 返回时先补回离开时已取到的条数，再恢复滚动与焦点行
  useLayoutEffect(() => {
    if (!restoring || state?.phase !== 'ready' || !scroller) return;
    if (restoring.loaded > state.items.length && state.cursor !== null && !state.moreFailed) {
      if (!state.loadingMore) void lists.more(list);
      return;
    }
    setRestoring(null);
    setActive(restoring.active);
    scroller.scrollTop = restoring.top;
  }, [restoring, state, scroller, lists, list]);

  // 要定位的那一首还没取到就接着取下一页，取到最后一页或续页失败为止
  useEffect(() => {
    if (!focus || state?.phase !== 'ready') return;
    if (state.items.some((track) => track.ref.id === focus)) {
      setActive(focus);
      setReveal(focus);
      setFocus(null);
    } else if (state.cursor === null || state.moreFailed) setFocus(null);
    else if (!state.loadingMore) void lists.more(list);
  }, [focus, state, lists, list]);

  const headings = byDisc
    ? new Map(
        [...discGroups(rows)].map(([disc, tracks]) => [
          keyOfTrack(tracks[0]),
          <div
            key={disc}
            className={styles.disc}
            data-online-disc={disc}
            onDoubleClick={() => start(rows, rows.indexOf(tracks[0]))}
            onContextMenu={(event) => {
              event.preventDefault();
              setTrackMenu({ at: { x: event.clientX, y: event.clientY }, tracks });
            }}
          >
            {t('albumDetail.disc', { disc })}
          </div>,
        ]),
      )
    : undefined;

  const failure = state?.phase === 'failed' ? state.failure : null;
  const retry = () => lists.retry(list);
  const sortField: OnlineSortField =
    sort &&
    sort.column !== 'cover' &&
    sort.column !== 'menu' &&
    sort.column !== 'favorite' &&
    sort.column !== 'platform'
      ? sort.column
      : 'number';
  const orderLabel = t(ORDER_LABELS[list.kind]);

  return (
    <CoverTheme url={cover ? onlineCoverUrl(cover, 256) : ''}>
      <DetailFrame
        label={owner ? ownerName(owner) : list.title}
        page="onlineList"
        glow={owner !== null}
        intro={
          owner ? (
            <>
              <OnlineListHeader
                owner={owner}
                about={state?.about ?? null}
                daily={list.kind === 'daily'}
                loaded={items.length}
                quality={quality}
                seconds={seconds}
                instrumental={instrumental}
                saved={partly?.saved ?? null}
                narrow={narrow === true}
                playing={playedHere}
                paused={paused}
                usable={items.length > 0}
                onPlay={() => (playedHere ? void playback.playOrPause() : start(items, 0))}
                onShuffle={() => start(shuffled(items), 0)}
                onMenu={setObjectMenu}
              />
              {notice && <OnlineNotice notice={notice} onDismiss={() => setNotice(null)} />}
              <DetailTools
                query={query}
                onQuery={setQuery}
                fields={onlineSortFields(isAlbum ? 'album' : 'list')}
                field={sortField}
                descending={sort?.descending ?? false}
                sorted={sort !== null}
                label={(field) =>
                  field === 'number' ? orderLabel : t(ONLINE_COLUMN_LABELS[field])
                }
                onSort={(field, descending) => setSort(onlineSort(field, descending))}
              />
            </>
          ) : failure ? (
            <OnlineFailureView
              failure={failure}
              retry={retry}
              title={t(FAILED[list.kind])}
              missing={t(MISSING[list.kind], { platform: platformName(t, list.ref.platform) })}
              platform={list.ref.platform}
            />
          ) : (
            <Spinner className={styles.spinner} aria-label={t('album.loading')} />
          )
        }
        overlay={
          <>
            <OnlineTrackMenu
              menu={trackMenu}
              onClose={() => setTrackMenu(null)}
              onPlay={(picked) => {
                const only = picked.length === 1 ? picked[0] : undefined;
                if (only) start(rows, rows.indexOf(only));
                else start(picked, 0);
              }}
              onQueued={(ok) => setNotice(ok ? null : 'online.queueFailed')}
              library={list.library}
              {...(editable && list.kind === 'playlist' && trackMenu
                ? {
                    extra: [
                      {
                        kind: 'command',
                        id: 'remove-from-playlist',
                        label: t('favoriteTo.remove'),
                        icon: <Subtract16Regular />,
                        onSelect: () =>
                          void removeFromPlaylist(
                            { store, accounts, lists },
                            list.ref,
                            trackMenu.tracks.map((track) => track.ref.id),
                          ),
                      },
                    ],
                  }
                : {})}
            />
            <OnlineObjectMenu
              menu={
                owner && objectMenu
                  ? {
                      at: objectMenu,
                      target:
                        list.kind === 'daily'
                          ? { list: { ...list, title: ownerName(owner) }, tracks: items }
                          : { ...objectTargetOf(owner), tracks: items },
                    }
                  : null
              }
              here
              onClose={() => setObjectMenu(null)}
              onFailed={setNotice}
            />
          </>
        }
        onScroller={setScroller}
        onNarrow={setNarrow}
      >
        {owner && (
          <>
            <SearchResultList
              items={rows}
              keyOf={keyOfTrack}
              cell={whole ? PLAIN_CELL : COVER_CELL}
              playsOnEnter={playsOnEnter}
              renderItem={(track, props) => {
                const current = onlineKey(track.ref) === playing;
                return (
                  <OnlineListTrackRow
                    {...props}
                    track={track}
                    number={numberOf(track)}
                    popular={popular?.includes(track.ref.id) ?? false}
                    playing={current ? (paused ? 'paused' : 'active') : 'none'}
                    unblock={unblock}
                    headCredit={ownerCredit(owner)}
                    showCover={!whole}
                    showAlbum={showAlbum}
                    showQuality={quality === null}
                    markInstrumental={!instrumental}
                    inAlbum={isAlbum}
                    notSaved={partly?.missing.has(track.ref.id) ?? false}
                    onPlayMv={playMv}
                  />
                );
              }}
              headings={headings}
              label={t('albumDetail.table')}
              view="online-list"
              scroller={scroller}
              active={active}
              reveal={reveal}
              onActive={setActive}
              onLand={preview}
              onActivate={(track) => {
                if (blocked(track)) openElsewhere(track);
                else start(rows, rows.indexOf(track));
              }}
              onMenu={(_, at, picked) => setTrackMenu({ at, tracks: picked })}
              onAll={async () => rows}
              locate={{ playing: playing ?? '', playingKeyOf }}
            />
            {rows.length === 0 && query.trim() !== '' && (
              <EmptyState
                data-online-list-no-matches
                icon={<Search48Regular />}
                title={t('albumDetail.noMatches')}
              />
            )}
            {state && (
              <OnlineMore
                more={state.cursor !== null}
                loadingMore={state.loadingMore}
                moreFailed={state.moreFailed}
                scroller={scroller}
                onMore={() => void lists.more(list)}
              />
            )}
            {ready && items.length > 0 && 'releaseDate' in owner && (
              <AlbumCredits
                date={releaseDay(owner.releaseDate, locale)}
                count={owner.trackCount ?? items.length}
                seconds={(owner.trackCount ?? items.length) === items.length ? seconds : null}
                label={state.about?.label}
                copyright={state.about?.copyright}
              />
            )}
            {state?.about && 'releaseDate' in owner && (
              <OnlineAlbumTail album={owner} about={state.about} setNotice={setNotice} />
            )}
          </>
        )}
      </DetailFrame>
    </CoverTheme>
  );
}
