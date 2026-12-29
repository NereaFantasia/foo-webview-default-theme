import { useAtomValueRawSync } from 'jotai/react';
import type { ComponentType, ReactNode } from 'react';
import { useCoverLoad } from '../../covers/useCoverLoad.ts';
import type { Album } from '../../host/libraryContract.ts';
import { AlbumIcon48 } from '../../kit/albumIcons.ts';
import { useService } from '../../kit/useService.ts';
import { albumCoversVersionAtom, type AlbumCoversService } from '../albumCovers.ts';
import { albumsKey } from '../albumServices.ts';
import { TILE_SIZE_MAX } from '../albums/browserPrefs.ts';
import { TileArt } from './TileArt.tsx';

/**
 * 专辑图块封面容器：URL 请求、并发配额与缺图判定均代理至专辑封面服务，与封面墙共享缓存
 * 固定按尺寸上限请求封面，以稳定命中缩放缓存与悬停取色档案
 * 角标与悬停操作按钮通过 `children` 叠加；边长由外部 CSS 变量 `--tile-size` 控制
 * `covers` 换成同类的另一份服务（如按专辑取 artist 图的那份），缺省用专辑封面服务
 */
export function AlbumTileArt({
  album,
  selected,
  focused,
  covers: given,
  placeholder = AlbumIcon48,
  children,
}: {
  readonly album: Album;
  readonly selected?: boolean;
  /** 同 `TileArt` 的 `focused` */
  readonly focused?: boolean;
  readonly covers?: AlbumCoversService;
  readonly placeholder?: ComponentType<{ className?: string }>;
  readonly children?: ReactNode;
}) {
  const albums = useService(albumsKey);
  const covers = given ?? albums.covers;
  useAtomValueRawSync(albumCoversVersionAtom);
  const cover = covers.coverOf(album, TILE_SIZE_MAX);
  const ready = cover?.status === 'ready';
  const image = useCoverLoad(ready ? cover.url : '', (ready && cover.previous) || '', {
    acquire: () => covers.acquire(album),
    settle: (outcome) => covers.settle(album, outcome),
    wait: (retry) => covers.wait(retry),
  });
  return (
    <TileArt
      src={image.src}
      placeholder={placeholder}
      seen={() => covers.shown(album)}
      onLoad={image.onLoad}
      onError={image.onError}
      selected={selected}
      focused={focused}
    >
      {children}
    </TileArt>
  );
}
