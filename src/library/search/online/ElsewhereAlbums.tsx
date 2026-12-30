import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../../../i18n/locale.ts';
import type { MusicAlbum } from '../../../server/musicObjects.ts';
import type { ObjectTileActions } from '../../cover-tile/ObjectTile.tsx';
import { TileRail } from '../overview/Overview.tsx';
import { albumKey, OnlineAlbumTile } from './OnlineTiles.tsx';

/** 搜索结果里当前平台没有、别的平台有的专辑，横排一行；没有时不出 */
export function ElsewhereAlbums({
  albums,
  tileActions,
}: {
  readonly albums: readonly MusicAlbum[];
  tileActions(album: MusicAlbum): ObjectTileActions;
}) {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <TileRail
      id="online-elsewhere-albums"
      title={t('online.elsewhereAlbums')}
      items={albums}
      keyOf={albumKey}
      render={(album, side) => (
        <OnlineAlbumTile album={album} foreign size={side} {...tileActions(album)} />
      )}
    />
  );
}
