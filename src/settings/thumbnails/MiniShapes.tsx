import styles from './MiniWindow.module.css';

export type Tone = 'hard' | 'mid' | 'soft' | 'accent' | 'field' | 'elevated';

interface BlockProps {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly tone: Tone;
  readonly r?: number;
}

/** 缩略图通用圆角矩形色块，示意文本、图标与控件 */
export function Block({ x, y, w, h, tone, r = h / 2 }: BlockProps) {
  return <rect x={x} y={y} width={w} height={h} rx={r} className={styles[tone]} />;
}

export function Dot({ x, y, r, tone }: { x: number; y: number; r: number; tone: Tone }) {
  return <circle cx={x} cy={y} r={r} className={styles[tone]} />;
}
