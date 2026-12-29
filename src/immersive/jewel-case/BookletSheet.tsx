import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import type { Leaf, Rect, Sheet, View } from './booklet.ts';
import type { PageImages } from './bookletImages.ts';
import styles from './BookletSheet.module.css';
import { smooth } from './springs.ts';

/** 版面一半在页图中的取图区域（像素） */
function sourceOf(bitmap: ImageBitmap, half: Leaf['half']) {
  const width = half === 'whole' ? bitmap.width : bitmap.width / 2;
  return { x: half === 'right' ? width : 0, width, height: bitmap.height };
}

/** 将页图绘制到 canvas 上，可以是整张，或跨页图的左半、右半。图片尚未读取或无法读取时不绘制，显示下方的素色纸 */
export function LeafImage({ images, leaf }: { images: PageImages; leaf: Leaf }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const bitmap = images.bitmap(leaf.page);
  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element || !bitmap) return;
    const source = sourceOf(bitmap, leaf.half);
    element.width = Math.max(1, Math.round(source.width));
    element.height = source.height;
    element
      .getContext('2d')
      ?.drawImage(
        bitmap,
        source.x,
        0,
        source.width,
        source.height,
        0,
        0,
        element.width,
        element.height,
      );
  }, [bitmap, leaf.half]);
  return bitmap ? <canvas ref={canvas} className={styles.image} /> : null;
}

/**
 * 翻开的一页或单独显示的一页，在素色纸上显示页图。`crease` 是书脊一侧折痕的浓度，合着的封面与封底为 0。
 * `cast` 是翻动的纸张投在该页上的阴影浓度
 */
function Page({
  images,
  leaf,
  side,
  crease = 0,
  cast = 0,
}: {
  images: PageImages;
  leaf: Leaf | null;
  side: 'left' | 'right' | 'loose';
  crease?: number;
  cast?: number;
}) {
  if (!leaf) return null;
  return (
    <div className={styles.page} data-side={side}>
      <LeafImage images={images} leaf={leaf} />
      {crease > 0.002 && (
        <div className={styles.crease} data-side={side} style={{ opacity: crease }} />
      )}
      {cast > 0.002 && <div className={styles.cast} data-side={side} style={{ opacity: cast }} />}
    </div>
  );
}

/** 正在翻动的纸张。正面为当前版面的右页，背面为下一个版面的左页。`progress` 为 0 时平放在右侧，为 1 时平放在左侧 */
export interface TurningLeaf {
  readonly front: Leaf;
  readonly back: Leaf;
  readonly progress: number;
}

/** 翻动的纸张竖起时投影的最大浓度，书脊处为其一半 */
const CAST = 0.6;
/** 纸张竖起时纸面背光的最大压暗程度 */
const SHADE = 0.32;

export interface BookProps {
  readonly rect: Rect;
  readonly view: View;
  readonly images: PageImages;
  /** 翻开的左右两页。单独显示的一页使用 `loose` */
  readonly left?: Leaf | null;
  readonly right?: Leaf | null;
  readonly loose?: Leaf | null;
  readonly leaf?: TurningLeaf | null;
  readonly opacity?: number;
  /** 外封展开的程度。为 0 时左页（封底）叠在右页背后，为 1 时已绕书脊翻到左侧并展平。竖起时背光变暗，书脊折痕随之淡入 */
  readonly unfold?: number;
}

/**
 * 一个版面。缩放与平移作用于整个版面。翻页时纸张与投影随进度连续变化，纸张平放时与版面中的对应页相同，
 * 因此切换到下一个版面时画面连续
 */
export function Book({
  rect,
  view,
  images,
  left = null,
  right = null,
  loose = null,
  leaf = null,
  opacity = 1,
  unfold = 1,
}: BookProps) {
  const style: CSSProperties = {
    left: rect.x,
    top: rect.y,
    width: rect.width,
    height: rect.height,
    transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
    opacity,
  };
  const progress = leaf?.progress ?? 0;
  const rise = Math.sin(Math.PI * progress);
  if (loose)
    return (
      <div className={styles.book} style={style}>
        <Page images={images} leaf={loose} side="loose" />
      </div>
    );
  return (
    <div className={styles.book} style={style}>
      {/* 书脊另一侧有页，或正在翻动纸张时，才显示折痕 */}
      {unfold < 1 && left ? (
        // 封底从右页下方绕书脊向后翻，超过一半后从左侧露出。它在右页之前绘制，翻动时由右页遮挡
        <div className={styles.turn} style={{ transform: `rotateY(${180 * unfold}deg)` }}>
          <div className={styles.face} data-back data-fold>
            <LeafImage images={images} leaf={left} />
            <div className={styles.crease} data-side="left" style={{ opacity: unfold }} />
            <div
              className={styles.shade}
              style={{ opacity: SHADE * (1 - smooth(0.5, 1, unfold)) }}
            />
          </div>
        </div>
      ) : (
        <Page
          images={images}
          leaf={left}
          side="left"
          crease={right || leaf ? unfold : 0}
          cast={CAST * rise * progress}
        />
      )}
      <Page
        images={images}
        leaf={right}
        side="right"
        crease={left || leaf ? unfold : 0}
        cast={CAST * rise * (1 - progress)}
      />
      {/* 下方没有页的一侧，翻动的纸张平放时的落影，随纸张离开与落下淡出、淡入 */}
      {leaf && !left && (
        <div
          className={styles.bed}
          data-side="left"
          style={{ opacity: smooth(0.5, 1, progress) }}
        />
      )}
      {leaf && !right && (
        <div
          className={styles.bed}
          data-side="right"
          style={{ opacity: 1 - smooth(0, 0.5, progress) }}
        />
      )}
      {leaf && (
        <div className={styles.turn} style={{ transform: `rotateY(${-180 * progress}deg)` }}>
          <div className={styles.face}>
            <LeafImage images={images} leaf={leaf.front} />
            {left && (
              <div className={styles.crease} data-side="right" style={{ opacity: unfold }} />
            )}
            <div className={styles.shade} style={{ opacity: SHADE * smooth(0, 0.5, progress) }} />
          </div>
          <div className={styles.face} data-back>
            <LeafImage images={images} leaf={leaf.back} />
            {right && (
              <div className={styles.crease} data-side="left" style={{ opacity: unfold }} />
            )}
            <div
              className={styles.shade}
              style={{ opacity: SHADE * (1 - smooth(0.5, 1, progress)) }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

export interface MinimapProps {
  readonly sheet: Sheet;
  readonly images: PageImages;
  /** 版面的宽高比 */
  readonly ratio: number;
  /** 版面的可见区域，按版面宽高归一化（见 `visiblePart`） */
  readonly part: Rect;
  readonly className: string;
  readonly style?: CSSProperties;
  /** 拖动小地图中的方框时调用，参数为本次移动的距离占版面宽、高的比例 */
  readonly onDrag: (dx: number, dy: number) => void;
}

/** 小地图的宽度（CSS 像素），高度按版面比例计算 */
const MAP_WIDTH = 200;

/** 版面中的图片，以及各自在小地图中的横向起点（占版面宽度的比例） */
function mapLeaves(sheet: Sheet): [Leaf | null, number][] {
  if (sheet.kind === 'loose') return [[{ page: sheet.page, half: 'whole' }, 0]];
  return [
    [sheet.left, 0],
    [sheet.right, 0.5],
  ];
}

/** 放大时显示的小地图，以方框标出当前可见的范围，拖动可以平移 */
export function Minimap({ sheet, images, ratio, part, className, style, onDrag }: MinimapProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const height = Math.round(MAP_WIDTH / ratio);
  const [first = null, second = null] = mapLeaves(sheet).map(([leaf]) =>
    leaf ? images.bitmap(leaf.page) : null,
  );
  useLayoutEffect(() => {
    const element = canvas.current;
    const context = element?.getContext('2d');
    if (!element || !context) return;
    const scale = window.devicePixelRatio || 1;
    element.width = Math.round(MAP_WIDTH * scale);
    element.height = Math.round(height * scale);
    const share = sheet.kind === 'loose' ? 1 : 0.5;
    const bitmaps = [first, second];
    mapLeaves(sheet).forEach(([leaf, at], k) => {
      const bitmap = bitmaps[k];
      if (!leaf || !bitmap) return;
      const source = sourceOf(bitmap, leaf.half);
      context.drawImage(
        bitmap,
        source.x,
        0,
        source.width,
        source.height,
        at * element.width,
        0,
        share * element.width,
        element.height,
      );
    });
  }, [height, sheet, first, second]);
  const drag = useRef<{ x: number; y: number } | null>(null);
  return (
    <div
      className={className}
      style={style}
      data-booklet-control
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, y: event.clientY };
      }}
      onPointerMove={(event) => {
        const from = drag.current;
        if (!from) return;
        drag.current = { x: event.clientX, y: event.clientY };
        onDrag((event.clientX - from.x) / MAP_WIDTH, (event.clientY - from.y) / height);
      }}
      onPointerUp={() => {
        drag.current = null;
      }}
      onPointerCancel={() => {
        drag.current = null;
      }}
    >
      <div className={styles.map} style={{ width: MAP_WIDTH, height }}>
        <canvas ref={canvas} className={styles.image} />
        <div
          className={styles.frame}
          style={{
            left: `${part.x * 100}%`,
            top: `${part.y * 100}%`,
            width: `${part.width * 100}%`,
            height: `${part.height * 100}%`,
          }}
        />
      </div>
    </div>
  );
}
