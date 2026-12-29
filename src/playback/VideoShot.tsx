import { FadeImage } from '../kit/FadeImage.tsx';
import type { MusicVideoShots } from '../server/musicVideo.ts';

/** 拼图里的一格：在第几列、第几行，拼图共几列几行，每格的像素宽高 */
export interface ShotTile {
  readonly sheet: string;
  readonly column: number;
  readonly row: number;
  readonly columns: number;
  readonly rows: number;
  readonly width: number;
  readonly height: number;
}

/** `seconds` 那一刻或之前最近的一格；早于第一格时取第一格 */
export function shotAt(shots: MusicVideoShots, seconds: number): ShotTile | null {
  let found = 0;
  let low = 0;
  let high = shots.times.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if ((shots.times[middle] ?? Infinity) <= seconds) {
      found = middle;
      low = middle + 1;
    } else high = middle - 1;
  }
  const perSheet = shots.columns * shots.rows;
  const sheet = shots.sheets[Math.floor(found / perSheet)];
  if (!sheet) return null;
  const cell = found % perSheet;
  return {
    sheet,
    column: cell % shots.columns,
    row: Math.floor(cell / shots.columns),
    columns: shots.columns,
    rows: shots.rows,
    width: shots.width,
    height: shots.height,
  };
}

/**
 * 拼图缩小显示、屏幕缩放不是整数倍时，格子边缘的像素会混进相邻格，底边常露出下一行的一条。
 * 所以这一格放大这么多倍、裁掉四边
 */
const EDGE_CROP_SCALE = 1.04;

/** 拼图里的一格，按 `className` 给的宽度等比缩放 */
export function VideoShot({ tile, className }: { tile: ShotTile; className?: string }) {
  return (
    <div
      className={className}
      style={{ aspectRatio: `${tile.width} / ${tile.height}`, overflow: 'hidden' }}
    >
      <div style={{ height: '100%', transform: `scale(${EDGE_CROP_SCALE})` }}>
        <FadeImage
          src={tile.sheet}
          alt=""
          draggable={false}
          style={{
            display: 'block',
            width: `${tile.columns * 100}%`,
            height: `${tile.rows * 100}%`,
            transform: `translate(${(-100 * tile.column) / tile.columns}%, ${(-100 * tile.row) / tile.rows}%)`,
          }}
        />
      </div>
    </div>
  );
}
