import { Person48Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useMemo, useState, type DragEvent, type ReactElement, type ReactNode } from 'react';
import { CoverTheme } from '../../../covers/CoverTheme.tsx';
import { TileMotion } from '../../../covers/MotionCover.tsx';
import { translateAtom } from '../../../i18n/locale.ts';
import { pluralAtom } from '../../../i18n/plural.ts';
import { AlbumIcon48 } from '../../../kit/albumIcons.ts';
import { onlineCoverUrl, onlineKey } from '../../../playback/onlineTracks.ts';
import type {
  MusicAlbum,
  MusicArtist,
  MusicMotion,
  MusicPlaylist,
  MusicPlatform,
} from '../../../server/musicObjects.ts';
import type { MusicStation } from '../../../server/musicPersonal.ts';
import {
  ARTIST_TILE_SIZE,
  ObjectTile,
  type ObjectTileActions,
} from '../../cover-tile/ObjectTile.tsx';
import { TileArt } from '../../cover-tile/TileArt.tsx';
import { STANDARD_TILE_SIZE } from '../../cover-tile/tileGeometry.ts';
import { FavoriteStarMark } from '../../../track/TitleMarks.tsx';
import { LinkedArtists } from '../../../track/TrackCredits.tsx';
import { musicArtistLinks } from '../../../track/trackLinks.ts';
import { PlatformBadge } from '../../home/HomeSourceMenu.tsx';
import { platformName } from '../../../playback/musicPlatforms.ts';
import { usePlatformLogo } from './ElsewhereMark.tsx';
import { useOnlineDrag } from './useOnlineDrag.ts';

/** 网格条目稳定唯一键：映射在线对象的平台 ID */
export const refKey = (item: { readonly ref: { readonly id: string } }) => item.ref.id;

/** 几个平台的专辑混在一个网格里时的键 */
export const albumKey = ({ ref }: MusicAlbum) => onlineKey(ref);

/** 按图块边长与像素比向图床要的封面地址；图块的图与悬停按钮取色读的是同一个，取色用浏览器已有的那份 */
const coverSrc = (cover: string, size: number) =>
  onlineCoverUrl(cover, size * (globalThis.devicePixelRatio || 1));

/** 在线封面：按图块边长与像素比向图床要图，加载失败画占位 */
export function OnlineArt({
  cover,
  size,
  round,
  motion,
}: {
  readonly cover: string | null;
  readonly size: number;
  readonly round: boolean;
  /** 叠在封面上播放的动态封面 */
  readonly motion?: MusicMotion | undefined;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const src = cover && failed !== cover ? coverSrc(cover, size) : '';
  return (
    <TileArt
      src={src}
      placeholder={round ? Person48Regular : AlbumIcon48}
      seen={() => false}
      lazy
      onLoad={() => {}}
      onError={() => setFailed(cover)}
    >
      {motion && <TileMotion motion={motion} />}
    </TileArt>
  );
}

/** 在线对象的图块：封面配合双行文字，艺人是圆形头像与居中单行名字 */
function Tile({
  cover,
  size,
  round = false,
  themed = false,
  motion,
  dataset,
  ...props
}: {
  readonly cover: string | null;
  readonly size: number;
  readonly motion?: MusicMotion | undefined;
  readonly round?: boolean;
  /** 悬停按钮按这张卡自己的封面取色；缺省沿用所在页面的取色 */
  readonly themed?: boolean;
  readonly title: string;
  readonly detail?: string;
  readonly detailContent?: ReactNode;
  readonly aside?: string;
  readonly titleMark?: ReactNode;
  readonly mark?: ReactNode;
  readonly dataset?: Readonly<Record<`data-${string}`, string>>;
  onDragStart?(event: DragEvent<HTMLElement>): void;
} & ObjectTileActions) {
  return (
    <ObjectTile
      {...props}
      art={<OnlineArt cover={cover} size={size} round={round} motion={motion} />}
      round={round}
      dataset={{ 'data-online-tile': true, ...dataset }}
      {...(themed
        ? {
            keysTheme: (keys: ReactElement) => (
              <CoverTheme url={cover ? coverSrc(cover, size) : ''} reuse>
                {keys}
              </CoverTheme>
            ),
          }
        : {})}
    />
  );
}

/**
 * 专辑图块：副标题缺省展示署名艺人，每位各自可点（超过三位整串弹菜单）；`firstArtistOnly` 只写第一署名（艺人页里
 * 「参与的专辑」一节）；`detail` 换成纯文字的自定义信息（如年份与类型），不再是艺人，`aside` 是右端的短字。
 * `foreign` 为真时是从别的平台补进来的：封面变淡，压上那个平台的标识
 */
export function OnlineAlbumTile({
  album,
  detail,
  aside,
  firstArtistOnly = false,
  mark,
  foreign = false,
  size = STANDARD_TILE_SIZE,
  live = false,
  ...actions
}: {
  readonly album: MusicAlbum;
  readonly foreign?: boolean;
  readonly detail?: string;
  readonly aside?: string;
  readonly firstArtistOnly?: boolean;
  /** 压在封面上的标识，如所在平台 */
  readonly mark?: ReactNode;
  /** 按这个边长取图；边长由用户调的网格给此刻的边长 */
  readonly size?: number;
  /** 有动态封面时在图块上播放 */
  readonly live?: boolean;
} & ObjectTileActions) {
  const drag = useOnlineDrag();
  const credits = useMemo(() => {
    const links = musicArtistLinks(album.artists);
    return firstArtistOnly ? links.slice(0, 1) : links;
  }, [album.artists, firstArtistOnly]);
  const names = credits.map((artist) => artist.text).join(', ');
  const t = useAtomValueRawSync(translateAtom);
  const tip = [
    album.title,
    detail ?? names,
    t('online.openOn', { platform: platformName(t, album.ref.platform) }),
  ];
  return (
    <Tile
      {...actions}
      {...(foreign
        ? { dataset: { 'data-foreign': '', 'data-tip': tip.filter(Boolean).join('\n') } }
        : {})}
      onDragStart={(event) => drag.list(event, album)}
      cover={album.artwork}
      motion={live ? album.motion : undefined}
      size={size}
      themed
      title={album.title}
      titleMark={<FavoriteStarMark kind="album" target={album.ref} />}
      detail={detail ?? names}
      detailContent={
        detail === undefined && credits.length > 0 ? (
          <LinkedArtists artists={credits} tabIndex={-1} />
        ) : undefined
      }
      aside={aside}
      mark={foreign ? <ForeignBadge platform={album.ref.platform} /> : mark}
    />
  );
}

function ForeignBadge({ platform }: { readonly platform: MusicPlatform }) {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <PlatformBadge mark={{ name: platformName(t, platform), logo: usePlatformLogo(platform) }} />
  );
}

/** 平台编好的电台的图块；电台没有页面，单击由调用方定为播放 */
export function OnlineStationTile({
  station,
  size = STANDARD_TILE_SIZE,
  ...actions
}: {
  readonly station: MusicStation;
  /** 同 `OnlineAlbumTile` 的 `size` */
  readonly size?: number;
} & ObjectTileActions) {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <Tile
      {...actions}
      cover={station.artwork}
      motion={station.motion}
      size={size}
      themed
      title={station.title}
      detail={t('player.source.radio')}
    />
  );
}

/** 歌单图块：副标题缺省写曲目数，`detail` 换成别的文字（如播放量） */
export function OnlinePlaylistTile({
  playlist,
  detail,
  mark,
  size = STANDARD_TILE_SIZE,
  live = false,
  ...actions
}: {
  readonly playlist: MusicPlaylist;
  readonly detail?: string;
  /** 压在封面上的标识，如所在平台 */
  readonly mark?: ReactNode;
  /** 同 `OnlineAlbumTile` 的 `size` */
  readonly size?: number;
  /** 同 `OnlineAlbumTile` 的 `live` */
  readonly live?: boolean;
} & ObjectTileActions) {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const drag = useOnlineDrag();
  const count = playlist.trackCount;
  return (
    <Tile
      {...actions}
      onDragStart={(event) => drag.list(event, playlist)}
      cover={playlist.cover}
      motion={live ? playlist.motion : undefined}
      size={size}
      mark={mark}
      title={playlist.title}
      titleMark={<FavoriteStarMark kind="playlist" target={playlist.ref} />}
      detail={
        detail ??
        (count === null
          ? ''
          : t(plural(count, 'album.menuTracksOne', 'album.menuTracks'), { count }))
      }
    />
  );
}

export function OnlineArtistTile({
  artist,
  ...actions
}: { readonly artist: MusicArtist } & ObjectTileActions) {
  return (
    <Tile
      onOpen={actions.onOpen}
      onMenu={actions.onMenu}
      cover={artist.avatar}
      size={ARTIST_TILE_SIZE}
      round
      title={artist.name}
      titleMark={<FavoriteStarMark kind="artist" target={artist.ref} />}
    />
  );
}
