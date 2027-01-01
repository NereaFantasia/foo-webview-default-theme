import {
  ArrowDownload24Regular,
  ChevronRight16Regular,
  List24Regular,
  Mic24Regular,
  MusicNote224Regular,
  Star48Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
} from 'react';
import { windowReturnsAtom } from '../../host/windowActivity.ts';
import { localeAtom, translateAtom } from '../../i18n/locale.ts';
import { AlbumIcon24 } from '../../kit/albumIcons.ts';
import { Bone } from '../../kit/Bone.tsx';
import { EmptyState } from '../../kit/EmptyState.tsx';
import { useElementWidth } from '../../kit/useElementWidth.ts';
import { useService } from '../../kit/useService.ts';
import { useChangeFade } from '../../motion/useChangeFade.ts';
import { accountFavoritesKey } from '../../playback/accountFavorites.ts';
import { onlineCoverUrl } from '../../playback/onlineTracks.ts';
import {
  FAVORITE_KINDS,
  type AccountFavoriteEntry,
  type FavoriteKind,
} from '../../server/musicFavorites.ts';
import type { MusicAlbum, MusicPlatform, MusicPlaylist } from '../../server/musicObjects.ts';
import type { MusicForYouCard } from '../../server/musicPersonal.ts';
import { CoverGrid, type CoverGridShape } from '../cover-tile/CoverGrid.tsx';
import type { ObjectTileActions } from '../cover-tile/ObjectTile.tsx';
import { HomeContext, type HomeServices } from '../home/homeContext.ts';
import { HomePlaylistCard } from '../home/HomeForYou.tsx';
import type { RailShape } from '../home/homeRail.ts';
import { HomeRail } from '../home/HomeRail.tsx';
import { TileSkeleton } from '../home/HomeSkeleton.tsx';
import { OnlineAlbumTile, OnlinePlaylistTile, refKey } from '../search/online/OnlineTiles.tsx';
import { recentlyAdded } from './favoritesRows.ts';
import { KeptTile } from './FavoritesWall.tsx';
import { TAB_KINDS, TAB_LABELS, type FavoriteCategory } from './favoritesText.ts';
import styles from './LibraryHome.module.css';
import type { AccountFavoritesReads } from './useAccountFavorites.ts';

/** 右边一排竖卡的尺寸 */
const CARD_SHAPE: RailShape = { min: 168, max: 208, per: 4 };
/** 翻页键的中线对着封面的中间 */
const CARD_ARROWS = 'calc(var(--rail-item) * 2 / 3)';
/** 载入时占几块封面 */
const SKELETON_TILES = Array.from({ length: 12 }, (_, index) => index);
/** 竖卡一排没读全时占到几张：比一屏多一张，宽度与读到后会翻页时一致 */
const CARD_SLOTS = Array.from({ length: CARD_SHAPE.per + 1 }, (_, index) => index);

type PlaylistCard = Extract<MusicForYouCard, { readonly kind: 'playlist' }>;
/** 平台给这位用户编的歌单：每周更新的专属歌单与年度回忆，按 ID 前缀与其余推荐分开 */
const isMix = (card: MusicForYouCard): card is PlaylistCard =>
  card.kind === 'playlist' && /^pl\.(pm|rp)-/.test(card.playlist.ref.id);

const isAlbum = (item: MusicAlbum | MusicPlaylist): item is MusicAlbum => 'artists' in item;

/**
 * 平台自带的「喜爱歌曲」歌单。它的名称随语言变，所以按特征认：资料库里只有它既不是账号自己建的，
 * 也没有对应的目录歌单（ID 仍是资料库的 `p.` 开头）
 */
const likedPlaylist = (entries: readonly AccountFavoriteEntry<'playlist'>[]) =>
  entries.find((entry) => !entry.created && entry.item.ref.id.startsWith('p.'))?.item;

/** 资料库首页取色的封面，没有「喜爱歌曲」时是空串 */
export function libraryLead(entries: readonly AccountFavoriteEntry<'playlist'>[]): string {
  const cover = likedPlaylist(entries)?.cover;
  return cover ? onlineCoverUrl(cover, CARD_SHAPE.max * (globalThis.devicePixelRatio || 1)) : '';
}

const ICONS = {
  tracks: <MusicNote224Regular />,
  albums: <AlbumIcon24 />,
  artists: <Mic24Regular />,
  playlists: <List24Regular />,
} as const satisfies Record<FavoriteCategory, ReactElement>;
const CATEGORIES = ['tracks', 'albums', 'artists', 'playlists'] as const;

function Entry({
  icon,
  name,
  count,
  onOpen,
}: {
  readonly icon: ReactElement;
  readonly name: string;
  readonly count: number | undefined;
  onOpen(): void;
}) {
  const { active: locale } = useAtomValueRawSync(localeAtom);
  const figure = useRef<HTMLSpanElement>(null);
  const counted = count === undefined ? null : new Intl.NumberFormat(locale).format(count);
  useChangeFade(figure, counted);
  return (
    <button type="button" className={styles.row} onClick={onOpen}>
      <span className={styles.icon}>{icon}</span>
      <span className={styles.label}>
        {name}
        <span ref={figure} className={styles.count}>
          {counted}
        </span>
        <ChevronRight16Regular aria-hidden />
      </span>
    </button>
  );
}

interface CardsProps {
  readonly platform: MusicPlatform;
  readonly reads: AccountFavoritesReads;
  tileActions(item: MusicAlbum | MusicPlaylist): ObjectTileActions;
}

/** 平台自带的「喜爱歌曲」与给这位用户编的歌单，各一张竖卡，名称与封面都用平台的；都没有时不占位置 */
function Cards({
  home,
  platform,
  reads,
  tileActions,
}: CardsProps & { readonly home: HomeServices }) {
  const t = useAtomValueRawSync(translateAtom);
  const [width, setWidth] = useState(0);
  const measure = useElementWidth<HTMLDivElement>(setWidth);
  const { online } = home;
  const returns = useAtomValueRawSync(windowReturnsAtom);
  useEffect(() => online.loadForYou(platform), [online, platform, returns]);
  const read = useAtomValueRawSync(online.forYouOf(platform));
  // 平台不报这张歌单的首数，按身份表算
  const likedCount = useAtomValueRawSync(
    useService(accountFavoritesKey).keys(platform, 'track'),
  )?.size;
  const { phase, entries } = reads.playlist;
  const liked = likedPlaylist(entries);
  const cards: readonly PlaylistCard[] = [
    ...(liked
      ? [
          {
            kind: 'playlist' as const,
            playlist: { ...liked, trackCount: likedCount ?? liked.trackCount },
            reason: '',
          },
        ]
      : []),
    ...(read.status === 'ready' ? read.items.filter(isMix) : []),
  ];
  // 两路分开读：「喜爱歌曲」排最前，它没读到时整排占位；专属歌单没读到时占位接在它后面
  const unlisted = !liked && (phase === 'idle' || phase === 'loading');
  const loading = unlisted || read.status === 'loading';
  const shown = unlisted ? [] : cards;
  const items = [...shown, ...(loading ? CARD_SLOTS.slice(shown.length) : [])];
  if (items.length === 0) return null;
  return (
    <div ref={measure} className={styles.cards} aria-busy={loading || undefined}>
      {width > 0 && (
        <HomeRail
          id="library-cards"
          label={t('home.forYou')}
          rowWidth={width}
          shape={CARD_SHAPE}
          sideArrows={CARD_ARROWS}
          items={items}
          keyOf={(card) => (typeof card === 'number' ? `skeleton:${card}` : card.playlist.ref.id)}
          render={(card) =>
            typeof card === 'number' ? (
              <Bone
                width="var(--rail-item)"
                height="calc(var(--rail-item) * 4 / 3)"
                radius="var(--radius-card)"
              />
            ) : (
              <HomePlaylistCard
                item={card.playlist.ref.id}
                card={card}
                actions={tileActions(card.playlist)}
              />
            )
          }
        />
      )}
    </div>
  );
}

/**
 * 平台资料库的首页：左边是各类的入口，右边是平台自带与专属的歌单，下面整页是最近添加的专辑与歌单。
 * 首页的服务还没建好时先不出右边一排
 */
export function LibraryHome({
  platform,
  reads,
  counts,
  downloaded,
  shape,
  scroller,
  songsOf,
  tileActions,
  onOpen,
}: CardsProps & {
  readonly counts: Readonly<Partial<Record<FavoriteKind, number>>>;
  /** 资料库里已下载的首数；下载功能关着时为 null，不出这一项 */
  readonly downloaded: number | null;
  readonly shape: CoverGridShape;
  readonly scroller: HTMLElement | null;
  /** 专辑图块右端写的首数 */
  songsOf(album: MusicAlbum): { readonly aside?: string };
  /** 去一类；`saved` 为真时到了那里只看已下载的 */
  onOpen(tab: FavoriteCategory, saved?: boolean): void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const home = useContext(HomeContext);
  const { album, playlist } = reads;
  const recent = useMemo(
    () => recentlyAdded<MusicAlbum | MusicPlaylist>(album.entries, playlist.entries),
    [album.entries, playlist.entries],
  );
  const loading = !recent.length && [album, playlist].some((read) => read.phase !== 'ready');
  const added = useRef<HTMLDivElement>(null);
  // 第一项换了，是后台同步带来了新收藏或添加的内容，整块淡一下。按第一项认，分页续读不重播
  useChangeFade(added, loading ? null : recent[0] ? refKey(recent[0]) : '');
  if (FAVORITE_KINDS.every((kind) => counts[kind] === 0))
    return (
      <EmptyState data-online-empty icon={<Star48Regular />} title={t('favorites.libraryEmpty')} />
    );
  return (
    <div className={styles.root} data-library-home>
      <div className={styles.lead}>
        <nav className={styles.list} aria-label={t('favorites.tabs')}>
          {CATEGORIES.map((tab) => (
            <Entry
              key={tab}
              icon={ICONS[tab]}
              name={t(TAB_LABELS[tab])}
              count={counts[TAB_KINDS[tab]]}
              onOpen={() => onOpen(tab)}
            />
          ))}
          {downloaded !== null && (
            <Entry
              icon={<ArrowDownload24Regular />}
              name={t('download.saved')}
              count={downloaded}
              onOpen={() => onOpen('tracks', true)}
            />
          )}
        </nav>
        {home && <Cards home={home} platform={platform} reads={reads} tileActions={tileActions} />}
      </div>
      {(loading || recent.length > 0) && (
        <section aria-busy={loading || undefined}>
          <h2 className={styles.heading}>{t('home.added')}</h2>
          <div ref={added}>
            {loading ? (
              <CoverGrid
                shape={shape}
                items={SKELETON_TILES}
                keyOf={String}
                render={(_, size) => (
                  <div style={{ '--rail-item': `${size}px` } as CSSProperties}>
                    <TileSkeleton />
                  </div>
                )}
              />
            ) : (
              <CoverGrid
                shape={shape}
                items={recent}
                keyOf={refKey}
                scroller={scroller}
                label={t('home.added')}
                render={(item, size) => (
                  <KeptTile item={item} library>
                    {isAlbum(item) ? (
                      <OnlineAlbumTile
                        album={item}
                        size={size}
                        {...songsOf(item)}
                        {...tileActions(item)}
                      />
                    ) : (
                      <OnlinePlaylistTile playlist={item} size={size} {...tileActions(item)} />
                    )}
                  </KeptTile>
                )}
              />
            )}
          </div>
        </section>
      )}
    </div>
  );
}
