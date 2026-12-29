import { useAtomValueRawSync } from 'jotai/react';
import { useLayoutEffect, useRef, useState } from 'react';
import styles from './AlbumDropdownArt.module.css';
import { albumCoversVersionAtom } from '../../albumCovers.ts';
import type { Album } from '../../../host/libraryContract.ts';
import { AlbumIcon48 } from '../../../kit/albumIcons.ts';
import { FadeImage } from '../../../kit/FadeImage.tsx';
import { useService } from '../../../kit/useService.ts';
import { albumsKey } from '../../albumServices.ts';
import { TILE_SIZE_MAX } from '../../albums/browserPrefs.ts';
import { colorSchemeAtom } from '../../../theme/colorScheme.ts';
import type { ColorScheme } from '../../../theme/themes.ts';
import { DROPDOWN_COVER } from '../albumDropdown.ts';

/** 底的 canvas 边长，像素：画一次，样式里拉满整条 */
const BED_SIZE = 128;
/** 模糊半径，canvas 像素；图往四边多画出两倍，边上不被模糊吃成透明 */
const BED_BLUR = 16;
/** 先提饱和、调亮度再模糊，颜色才不发灰 */
const BED_FILTER: Readonly<Record<ColorScheme, string>> = {
  dark: `blur(${BED_BLUR}px) saturate(1.7) brightness(0.62)`,
  light: `blur(${BED_BLUR}px) saturate(1.6) brightness(1.25)`,
};
/** 整条很扁：只取封面中间这么高的一段，颜色才不会挤成横纹 */
const BED_BAND = 0.6;

/** 这张专辑的封面地址，图块画的也是它；还没有时为空串 */
function useCoverUrl(album: Album, width: number): string {
  const albums = useService(albumsKey);
  useAtomValueRawSync(albumCoversVersionAtom);
  const cover = albums.covers.coverOf(album, width);
  return cover?.status === 'ready' ? cover.url : '';
}

function paintBed(
  target: HTMLCanvasElement | null,
  source: HTMLImageElement,
  scheme: ColorScheme,
): void {
  const context = target?.getContext('2d');
  const side = Math.min(source.naturalWidth, source.naturalHeight);
  if (!context || side <= 0) return;
  const spill = 2 * BED_BLUR;
  context.filter = BED_FILTER[scheme];
  context.drawImage(
    source,
    (source.naturalWidth - side) / 2,
    (source.naturalHeight - side * BED_BAND) / 2,
    side,
    side * BED_BAND,
    -spill,
    -spill,
    BED_SIZE + 2 * spill,
    BED_SIZE + 2 * spill,
  );
}

/**
 * 墙上正显示着这张图的元素。新建的图片即使有缓存也要异步加载，底会晚于展开画出来，停稳后又变一次色；
 * 用现成的就能赶在第一帧之前画好
 */
function shownImage(inside: Element | null, url: string): HTMLImageElement | undefined {
  const images = inside?.closest('[data-album-wall]')?.querySelectorAll('img') ?? [];
  return [...images].find(
    (image) => image.getAttribute('src') === url && image.complete && image.naturalWidth > 0,
  );
}

/** 整条的底：封面模糊后铺满，取图块那张图来画。没有封面时只剩底色 */
export function DropdownBed({ album, enter }: { readonly album: Album; readonly enter: boolean }) {
  const url = useCoverUrl(album, TILE_SIZE_MAX);
  const scheme = useAtomValueRawSync(colorSchemeAtom);
  const canvas = useRef<HTMLCanvasElement>(null);
  // 画了才显示。图来晚了才淡入
  const [lit, setLit] = useState<'at-once' | 'late' | null>(null);
  useLayoutEffect(() => {
    if (!url) return;
    const shown = shownImage(canvas.current, url);
    if (shown) {
      paintBed(canvas.current, shown, scheme);
      setLit('at-once');
      return;
    }
    const image = new Image();
    image.onload = () => {
      paintBed(canvas.current, image, scheme);
      setLit((before) => before ?? 'late');
    };
    image.src = url;
    return () => {
      image.onload = null;
    };
  }, [url, scheme]);
  return (
    <div className={styles.bed} data-swap={enter ? 'bed' : undefined} data-scheme={scheme}>
      <canvas ref={canvas} width={BED_SIZE} height={BED_SIZE} data-lit={lit ?? undefined} />
    </div>
  );
}

/** 封面。与图块用同一条记录：图块已经画出来的图第一帧就有，要更大一档时由封面服务原地换上 */
export function DropdownCover({
  album,
  enter,
}: {
  readonly album: Album;
  readonly enter: boolean;
}) {
  const url = useCoverUrl(album, DROPDOWN_COVER);
  return (
    <div
      className={styles.cover}
      data-swap={enter ? 'cover' : undefined}
      data-dropdown-cover
      aria-hidden
    >
      {url ? (
        <FadeImage
          steady
          className={styles.image}
          src={url}
          decoding="sync"
          alt=""
          draggable={false}
        />
      ) : (
        <AlbumIcon48 className={styles.placeholder} />
      )}
    </div>
  );
}
