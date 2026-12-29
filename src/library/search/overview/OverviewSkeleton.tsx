import { useState } from 'react';
import { Bone, boneOrder } from '../../../kit/Bone.tsx';
import { useElementWidth } from '../../../kit/useElementWidth.ts';
import { VIDEO_GRID_SHAPE } from '../../cover-tile/VideoTile.tsx';
import { HomeRow } from '../../home/HomeRow.tsx';
import { TileSkeleton } from '../../home/HomeSkeleton.tsx';
import { TRACK_ROWS, trackColumns } from './columnOrder.ts';
import { ArtistFaces, TileRail } from './Overview.tsx';
import styles from './OverviewSkeleton.module.css';

const count = (n: number) => Array.from({ length: n }, (_, index) => index);
const keyOf = (index: number) => `skeleton:${index}`;
/** 各行文字的宽度，百分比；长短不一，像真的曲名 */
const TITLES = [52, 38, 61, 44, 57, 35, 48, 64];
const BYLINES = [34, 46, 28, 39, 31, 42, 26, 36];
const pick = (widths: readonly number[], at: number) => `${widths[at % widths.length] ?? 50}%`;

/** 封面与两行字的占位；`round` 时封面是头像 */
export function RowSkeleton({ order, round = false }: { order: number; round?: boolean }) {
  return (
    <div className={styles.row} style={boneOrder(order)} aria-hidden>
      <Bone width="40px" height="40px" radius={round ? '50%' : 'var(--borderRadiusMedium)'} />
      <span className={styles.lines}>
        <Bone width={pick(TITLES, order)} height="12px" />
        <Bone width={pick(BYLINES, order)} height="10px" />
      </span>
    </div>
  );
}

/** 最佳匹配卡的占位：框与读到后的卡片同大 */
export function BestSkeleton({ id, title }: { readonly id: string; readonly title: string }) {
  return (
    <HomeRow section={id} title={title} loading>
      <div className={styles.best} aria-hidden>
        <Bone width="var(--best-art)" height="var(--best-art)" radius="var(--radius-card)" />
        <span className={styles.lines}>
          <Bone width="58%" height="16px" />
          <Bone width="40%" height="10px" />
        </span>
      </div>
    </HomeRow>
  );
}

/** 曲目的占位：列数照读到后的排 */
export function TracksSkeleton({ id, title }: { readonly id: string; readonly title: string }) {
  const [width, setWidth] = useState(700);
  const measure = useElementWidth<HTMLDivElement>(setWidth);
  const columns = trackColumns(width, Infinity);
  return (
    <HomeRow section={id} title={title} loading>
      <div
        ref={measure}
        className={styles.tracks}
        style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
      >
        {count(columns * TRACK_ROWS).map((at) => (
          <RowSkeleton key={at} order={at} />
        ))}
      </div>
    </HomeRow>
  );
}

/** 两排头像的占位 */
export function FacesSkeleton({ id, title }: { readonly id: string; readonly title: string }) {
  return (
    <ArtistFaces
      id={id}
      title={title}
      loading
      items={count(8)}
      keyOf={keyOf}
      render={(at) => (
        <div className={styles.face} style={boneOrder(at)}>
          <Bone height="var(--tile-size)" radius="50%" />
          <span className={styles.name}>
            <Bone width="60%" height="10px" />
          </span>
        </div>
      )}
    />
  );
}

/** 封面横排的占位；`video` 时是 16:9 的画面 */
export function TilesSkeleton({
  id,
  title,
  video = false,
}: {
  readonly id: string;
  readonly title: string;
  readonly video?: boolean;
}) {
  return (
    <TileRail
      id={id}
      title={title}
      loading
      {...(video ? { size: VIDEO_GRID_SHAPE.size } : {})}
      items={count(12)}
      keyOf={keyOf}
      render={(at) => (
        <div style={boneOrder(at)}>
          <TileSkeleton {...(video ? { ratio: 16 / 9 } : {})} />
        </div>
      )}
    />
  );
}
