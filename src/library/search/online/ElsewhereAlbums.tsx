import { useAtomValueRawSync } from 'jotai/react';
import type { ReactNode } from 'react';
import { translateAtom } from '../../../i18n/locale.ts';
import { platformName } from '../../../playback/musicPlatforms.ts';
import type { MusicAlbum, MusicPlatform } from '../../../server/musicObjects.ts';
import type { ObjectTileActions } from '../../cover-tile/ObjectTile.tsx';
import { HomeRow } from '../../home/HomeRow.tsx';
import { TileRail } from '../overview/Overview.tsx';
import { albumKey, OnlineAlbumTile } from './OnlineTiles.tsx';

interface ElsewhereAlbumsProps {
  readonly albums: readonly MusicAlbum[];
  /** 下面紧接着铺满整行的专辑网格，各列与它对齐 */
  readonly aligned?: boolean;
  tileActions(album: MusicAlbum): ObjectTileActions;
}

/** 搜索结果里当前平台没有、别的平台有的专辑，横排一行；没有时不出 */
export function ElsewhereAlbums({ albums, aligned = false, tileActions }: ElsewhereAlbumsProps) {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <TileRail
      id="online-elsewhere-albums"
      title={t('online.elsewhereAlbums')}
      items={albums}
      aligned={aligned}
      keyOf={albumKey}
      render={(album, side) => (
        <OnlineAlbumTile album={album} foreign size={side} {...tileActions(album)} />
      )}
    />
  );
}

/** 「专辑」分类：别的平台上的专辑在前，`children` 是当前平台自己的结果。没有补进来的专辑时不分段 */
export function AlbumsWithElsewhere({
  platform,
  albums,
  tileActions,
  children,
}: Omit<ElsewhereAlbumsProps, 'aligned'> & {
  readonly platform: MusicPlatform;
  readonly children: ReactNode;
}) {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <>
      <ElsewhereAlbums aligned albums={albums} tileActions={tileActions} />
      <HomeRow
        section="online-own-albums"
        title={platformName(t, platform)}
        hideTitle={!albums.length}
      >
        {children}
      </HomeRow>
    </>
  );
}
