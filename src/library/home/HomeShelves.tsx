import { useAtomValueRawSync } from 'jotai/react';
import type { ReactNode } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { shelfObject, type MusicShelfItem } from '../../server/musicPersonal.ts';
import type { ObjectTileActions } from '../cover-tile/ObjectTile.tsx';
import {
  OnlineAlbumTile,
  OnlinePlaylistTile,
  OnlineStationTile,
} from '../search/online/OnlineTiles.tsx';
import { useHomeServices } from './homeContext.ts';
import { HomeCardRow } from './HomeForYou.tsx';
import { HomeTileRow } from './HomeOnlineTiles.tsx';
import { TILE_SHAPE } from './HomeRail.tsx';

/** 平台的一组里的一项：专辑、歌单或电台图块；`mark` 是所在平台的角标，电台图块不标 */
export function renderShelfItem(
  item: MusicShelfItem,
  actions: ObjectTileActions,
  mark?: ReactNode,
) {
  return item.kind === 'album' ? (
    <OnlineAlbumTile album={item.album} live size={TILE_SHAPE.max} mark={mark} {...actions} />
  ) : item.kind === 'station' ? (
    <OnlineStationTile station={item.station} size={TILE_SHAPE.max} {...actions} />
  ) : (
    <OnlinePlaylistTile
      playlist={item.playlist}
      live
      size={TILE_SHAPE.max}
      detail={item.playlist.creator?.name}
      mark={mark}
      {...actions}
    />
  );
}

/** 账号里最近播放的专辑与歌单；几家混在一起时标出平台 */
export function HomeRecentPlayed({ rowWidth }: { readonly rowWidth: number }) {
  const t = useAtomValueRawSync(translateAtom);
  const read = useAtomValueRawSync(useHomeServices().online.recentPlayed);
  return (
    <HomeTileRow
      section="recent-played"
      title={t('home.recentPlayed')}
      rowWidth={rowWidth}
      read={read}
      refOf={shelfObject}
      render={renderShelfItem}
    />
  );
}

/** 平台自己编排的各组推荐，一组一行，次序与标题照平台给的。读取时先占一行 */
export function HomeShelves({ rowWidth }: { readonly rowWidth: number }) {
  const t = useAtomValueRawSync(translateAtom);
  const read = useAtomValueRawSync(useHomeServices().online.shelves);
  if (read.status === 'failed') return null;
  if (read.status === 'loading')
    return (
      <HomeTileRow
        section="shelf:loading"
        title={t('home.shelves')}
        rowWidth={rowWidth}
        read={read}
        refOf={shelfObject}
        render={renderShelfItem}
      />
    );
  return read.items.map(({ id, title, items, about, cards }) =>
    cards ? (
      <HomeCardRow
        key={id}
        section={`shelf:${id}`}
        title={title}
        rowWidth={rowWidth}
        read={{ status: 'ready', items: cards }}
      />
    ) : (
      <HomeTileRow
        key={id}
        section={`shelf:${id}`}
        title={title}
        rowWidth={rowWidth}
        read={{ status: 'ready', items }}
        about={about}
        refOf={shelfObject}
        render={renderShelfItem}
      />
    ),
  );
}
