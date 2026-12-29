import { useAtomValueRawSync } from 'jotai/react';
import type { ReactNode } from 'react';
import { pluralAtom } from '../../i18n/plural.ts';
import { localeAtom, translateAtom } from '../../i18n/locale.ts';
import type { MusicChart } from '../../server/musicDiscover.ts';
import type { MusicAlbum, MusicPlaylist } from '../../server/musicObjects.ts';
import type { MusicShelf, MusicStation } from '../../server/musicPersonal.ts';
import type { ObjectTileActions } from '../cover-tile/ObjectTile.tsx';
import { OnlineObjectMenu } from '../search/online/OnlineObjectMenu.tsx';
import {
  OnlineAlbumTile,
  OnlineArt,
  OnlinePlaylistTile,
  refKey,
} from '../search/online/OnlineTiles.tsx';
import { useOnlineTileActions } from '../search/online/useOnlineTileActions.ts';
import { useHomeServices } from './homeContext.ts';
import { HomeRail, TILE_SHAPE, TILE_VARS } from './HomeRail.tsx';
import { HomeAreaTabs, HomeRow } from './HomeRow.tsx';
import { SkeletonRail, TileSkeleton } from './HomeSkeleton.tsx';
import { PlatformBadge, useRowMarks, useRowSource } from './HomeSourceMenu.tsx';
import { useStationTiles } from './HomeStations.tsx';
import type { OnlineRead } from './onlineRead.ts';

/** 标题前那张专辑封面的边长，像素；与 `HomeRow` 样式里的一致 */
const ABOUT_ART = 40;

type Tiled = MusicAlbum | MusicPlaylist | MusicStation;

/**
 * 在线对象图块的一行：点图块打开（电台是播放），悬停起播，右键用在线对象菜单。读取中先占骨架，取不到或没有条目时整行不出。
 * `refOf` 取条目对应的对象，`render` 画一张图块；这一行混了几家时 `mark` 是所在平台的角标，否则为 null
 */
export function HomeTileRow<T>({
  section,
  title,
  rowWidth,
  read,
  refOf,
  extra,
  about,
  onOpen,
  render,
}: {
  readonly section: string;
  readonly title: string;
  readonly rowWidth: number;
  readonly read: OnlineRead<readonly T[]>;
  refOf(item: T): Tiled;
  readonly extra?: ReactNode;
  /** 这一行按哪张专辑推荐：标题改写它的名字并进它的页面，见 `HomeRow` */
  readonly about?: MusicShelf['about'];
  readonly onOpen?: () => void;
  render(item: T, actions: ObjectTileActions, mark: ReactNode): ReactNode;
}) {
  const home = useHomeServices();
  const { tileActions, menu, closeMenu } = useOnlineTileActions(home.notify);
  const { stationActions, stationMenu } = useStationTiles();
  const actionsOf = (item: Tiled) =>
    item.kind === 'station' ? stationActions(item) : tileActions(item);
  const items = read.status === 'ready' ? read.items : [];
  const platforms = items.map((item) => refOf(item).ref.platform);
  const source = useRowSource(platforms);
  const marks = useRowMarks(platforms);
  if (read.status === 'failed' || (read.status === 'ready' && !items.length)) return null;
  return (
    <HomeRow
      section={section}
      title={title}
      source={source}
      loading={read.status === 'loading'}
      extra={extra}
      onOpen={about ? tileActions(about.album).onOpen : onOpen}
      {...(about
        ? {
            overline: about.label,
            subject: about.album.title,
            art: <OnlineArt cover={about.album.artwork} size={ABOUT_ART} round={false} />,
          }
        : {})}
    >
      {read.status === 'loading' ? (
        <SkeletonRail
          id={section}
          label={title}
          rowWidth={rowWidth}
          shape={TILE_SHAPE}
          items={TILE_SHAPE.per + 1}
        >
          <TileSkeleton />
        </SkeletonRail>
      ) : (
        <HomeRail
          id={section}
          label={title}
          rowWidth={rowWidth}
          shape={TILE_SHAPE}
          items={items}
          keyOf={(item) => refKey(refOf(item))}
          render={(item) => {
            const { ref } = refOf(item);
            const mark = marks && <PlatformBadge mark={marks(ref.platform)} />;
            return <div style={TILE_VARS}>{render(item, actionsOf(refOf(item)), mark)}</div>;
          }}
        />
      )}
      <OnlineObjectMenu menu={menu} onClose={closeMenu} onFailed={home.notify} />
      {stationMenu}
    </HomeRow>
  );
}

const same = <T,>(item: T) => item;

/** 推荐歌单：平台的公共推荐，副标题写播放量，没有播放量的写创建者 */
export function HomePlaylists({ rowWidth }: { readonly rowWidth: number }) {
  const t = useAtomValueRawSync(translateAtom);
  const locale = useAtomValueRawSync(localeAtom).active;
  const read = useAtomValueRawSync(useHomeServices().online.playlists);
  const compact = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 });
  return (
    <HomeTileRow
      section="playlists"
      title={t('home.playlists')}
      rowWidth={rowWidth}
      read={read}
      refOf={same}
      render={(playlist, actions, mark) => (
        <OnlinePlaylistTile
          playlist={playlist}
          live
          size={TILE_SHAPE.max}
          mark={mark}
          detail={
            playlist.playCount === null
              ? playlist.creator?.name
              : t('home.onlinePlays', { plays: compact.format(playlist.playCount) })
          }
          {...actions}
        />
      )}
    />
  );
}

/** 雷达歌单：标题是雷达名，副标题写当日文案，没有文案时写首数。平台在封面上自带水印，不另标平台 */
export function HomeRadar({ rowWidth }: { readonly rowWidth: number }) {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const read = useAtomValueRawSync(useHomeServices().online.radar);
  return (
    <HomeTileRow
      section="radar"
      title={t('home.radar')}
      rowWidth={rowWidth}
      read={read}
      refOf={(radar) => radar.playlist}
      render={({ playlist, note }, actions) => {
        const count = playlist.trackCount;
        const detail =
          note ??
          (count === null
            ? undefined
            : t(plural(count, 'home.chartTracksOne', 'home.chartTracks'), { count }));
        return (
          <OnlinePlaylistTile
            playlist={playlist}
            live
            size={TILE_SHAPE.max}
            detail={detail}
            {...actions}
          />
        );
      }}
    />
  );
}

/** 发行日期写成「11月8日」这样，年份不写：这几行都是近期发行的 */
function releaseDay(date: string | null, locale: string): string | null {
  const match = date ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(date) : null;
  if (!match) return null;
  const day = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return new Intl.DateTimeFormat(locale, { month: 'long', day: 'numeric' }).format(day);
}

/** 专辑图块的一行，副标题先写发行日期再写艺人 */
function AlbumRow({
  section,
  title,
  rowWidth,
  read,
  extra,
}: {
  readonly section: string;
  readonly title: string;
  readonly rowWidth: number;
  readonly read: OnlineRead<readonly MusicAlbum[]>;
  readonly extra?: ReactNode;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const locale = useAtomValueRawSync(localeAtom).active;
  const detailOf = (album: MusicAlbum) => {
    const artists = album.artists.map((artist) => artist.name).join(t('album.nameSeparator'));
    const day = releaseDay(album.releaseDate, locale);
    return day ? t('home.releaseDetail', { date: day, artists }) : artists;
  };
  return (
    <HomeTileRow
      section={section}
      title={title}
      rowWidth={rowWidth}
      read={read}
      refOf={same}
      extra={extra}
      render={(album, actions, mark) => (
        <OnlineAlbumTile
          album={album}
          live
          size={TILE_SHAPE.max}
          detail={detailOf(album)}
          mark={mark}
          {...actions}
        />
      )}
    />
  );
}

/** 最新发布：平台按地区给的新碟，标题后可换地区 */
export function HomeReleases({ rowWidth }: { readonly rowWidth: number }) {
  const t = useAtomValueRawSync(translateAtom);
  const home = useHomeServices();
  const read = useAtomValueRawSync(home.online.newAlbums);
  const area = useAtomValueRawSync(home.online.albumArea);
  const areas = useAtomValueRawSync(home.online.albumAreas);
  return (
    <AlbumRow
      section="releases"
      title={t('home.releases')}
      rowWidth={rowWidth}
      read={read}
      extra={
        <HomeAreaTabs
          label={t('home.releasesArea')}
          areas={areas}
          value={area}
          onChange={home.online.setAlbumArea}
        />
      }
    />
  );
}

/** 关注艺人的新发行：登录了的平台上关注的艺人各自最新的一张 */
export function HomeArtistNew({ rowWidth }: { readonly rowWidth: number }) {
  const t = useAtomValueRawSync(translateAtom);
  const read = useAtomValueRawSync(useHomeServices().online.artistNew);
  return (
    <AlbumRow section="artist-new" title={t('home.artistNew')} rowWidth={rowWidth} read={read} />
  );
}

/** 推荐专辑：登录了的平台给这位用户的专辑，副标题写艺人 */
export function HomeAlbumPicks({ rowWidth }: { readonly rowWidth: number }) {
  const t = useAtomValueRawSync(translateAtom);
  const read = useAtomValueRawSync(useHomeServices().online.albumPicks);
  return (
    <HomeTileRow
      section="album-picks"
      title={t('home.albumPicks')}
      rowWidth={rowWidth}
      read={read}
      refOf={same}
      render={(album, actions, mark) => (
        <OnlineAlbumTile album={album} live size={TILE_SHAPE.max} mark={mark} {...actions} />
      )}
    />
  );
}

/** 榜单画成封面图块，副标题写曲目数；读取与没有内容时同别的图块行 */
export function HomeChartCovers({
  rowWidth,
  charts,
  loading,
  onOpen,
}: {
  readonly rowWidth: number;
  readonly charts: readonly MusicChart[];
  readonly loading: boolean;
  readonly onOpen?: () => void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <HomeTileRow
      section="charts"
      title={t('home.charts')}
      rowWidth={rowWidth}
      read={loading ? { status: 'loading' } : { status: 'ready', items: charts }}
      refOf={({ chart }) => chart}
      onOpen={onOpen}
      render={({ chart }, actions, mark) => (
        <OnlinePlaylistTile playlist={chart} live size={TILE_SHAPE.max} mark={mark} {...actions} />
      )}
    />
  );
}
