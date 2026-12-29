import { Person48Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { atom } from 'jotai/vanilla';
import { useContext, useState } from 'react';
import { albumKeyOf } from '../../host/libraryContract.ts';
import { albumCoversVersionAtom } from '../albumCovers.ts';
import { albumsAtom } from '../albums.ts';
import { TILE_SIZE_MAX } from '../albums/browserPrefs.ts';
import { applePhotoUrl } from '../biography/online/fetchApplePhoto.ts';
import { AlbumTileArt } from '../cover-tile/AlbumTileArt.tsx';
import { TileArt } from '../cover-tile/TileArt.tsx';
import { newestFirst } from './albumOrder.ts';
import type { ArtistRow } from './artistIndex.ts';
import { isCompilation } from './artistNames.ts';
import { ArtistsContext } from './artistsContext.ts';
import type { ArtistsServices } from './artistsServices.ts';

const noop = () => {};

const albumsByKeyAtom = atom(
  (get) => new Map(get(albumsAtom).albums.map((album) => [albumKeyOf(album), album])),
);

interface ArtistArtProps {
  readonly artist: Pick<ArtistRow, 'name' | 'albums'>;
  /** 同 `TileArt` */
  readonly selected?: boolean;
  readonly focused?: boolean;
}

/**
 * 媒体库艺人的头像，艺人墙与搜索结果共用；边长与圆角由外面的 `--tile-size`、`--tile-radius` 给。依次取：
 * 1. 名下最新一张专辑的内嵌或本地 artist 图（通过宿主封面设置匹配）
 * 2. 缓存中的 Apple 艺术照
 * 3. 这张专辑的封面
 *
 * 合辑或未指定艺人的条目不取艺人图与 Apple 艺术照。艺人服务还没挂上时画占位
 */
export function ArtistArt(props: ArtistArtProps) {
  const services = useContext(ArtistsContext);
  return services ? <LoadedArtistArt {...props} services={services} /> : <NoArt {...props} />;
}

function NoArt({ selected, focused }: Omit<ArtistArtProps, 'artist'>) {
  return (
    <TileArt
      src=""
      placeholder={Person48Regular}
      seen={() => false}
      onLoad={noop}
      onError={noop}
      selected={selected}
      focused={focused}
    />
  );
}

function LoadedArtistArt({
  artist,
  services,
  selected,
  focused,
}: ArtistArtProps & { readonly services: ArtistsServices }) {
  const [failed, setFailed] = useState('');
  useAtomValueRawSync(albumCoversVersionAtom);
  const albums = useAtomValueRawSync(albumsByKeyAtom);
  const marked = useAtomValueRawSync(services.tidy.compilations);
  const applePhotoOf = useAtomValueRawSync(services.biography.wallPhoto);
  const compilation = !artist.name || isCompilation(artist.name, marked);
  const album = newestFirst(
    artist.albums.flatMap((key) => albums.get(key) ?? []),
    (item) => item,
  )[0];
  const apple = compilation ? null : applePhotoOf(artist.name);
  const missing =
    !album || compilation || services.art.coverOf(album, TILE_SIZE_MAX)?.status === 'missing';
  const url = apple ? applePhotoUrl(apple) : '';
  if (missing && url && url !== failed)
    return (
      <TileArt
        key="apple"
        src={url}
        placeholder={Person48Regular}
        seen={() => false}
        lazy
        onLoad={noop}
        onError={() => setFailed(url)}
        selected={selected}
        focused={focused}
      />
    );
  if (!album) return <NoArt selected={selected} focused={focused} />;
  return (
    <AlbumTileArt
      key={missing ? 'front' : 'artist'}
      album={album}
      covers={missing ? undefined : services.art}
      placeholder={Person48Regular}
      selected={selected}
      focused={focused}
    />
  );
}
