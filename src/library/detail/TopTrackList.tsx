import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from 'react';
import { ObjectLink } from '../../nav/ObjectLink.tsx';
import type { ObjectRef } from '../../nav/objectRef.ts';
import styles from './TopTrackList.module.css';

const NONE_ADDED: ReadonlySet<number> = new Set();

/** 没展开时一共露几行：到自己的第 `own` 首为止，夹在中间的补进来的都算上 */
export function previewRows(count: number, added: ReadonlySet<number>, own: number): number {
  let rows = 0;
  for (let left = own; rows < count && left > 0; rows += 1) if (!added.has(rows)) left -= 1;
  return rows;
}

/**
 * 艺人页热门曲目列表：
 * - 依据外部容器 `artist-detail` 宽度自适应分栏排布：单栏默认展示前 5 首，≥720px 两栏展示前 10 首，≥1080px 三栏展示前 12 首
 * - `expanded` 为 true 时展开全部曲目；本地与在线艺人详情共用网格骨架与行样式
 * - `added` 是从别的平台补进来的那几行的位置，从 0 起；它们夹在中间照样露出，不占上面的名额
 */
export function TopTrackList({
  count,
  added = NONE_ADDED,
  label,
  expanded = false,
  children,
}: {
  /** 曲目总数，用于计算各栏分配的行数 */
  readonly count: number;
  readonly added?: ReadonlySet<number>;
  readonly label: string;
  readonly expanded?: boolean;
  readonly children: ReactNode;
}) {
  // 多栏纵向排列，露出的行均分到各栏
  const shown = (own: number) => (expanded ? count : previewRows(count, added, own));
  const vars = {
    '--top-rows-2': Math.ceil(shown(10) / 2),
    '--top-rows-3': Math.ceil(shown(12) / 3),
  } as CSSProperties;
  return (
    <ol
      className={styles.list}
      aria-label={label}
      style={vars}
      data-expanded={expanded || undefined}
      data-artist-top-tracks
    >
      {children}
    </ol>
  );
}

/** 单曲条目容器：包含曲目交互行与行末更多操作按钮，悬停与按下反馈覆盖整行 */
export function TopTrackItem({
  row,
  more,
  added = false,
}: {
  readonly row: ReactNode;
  readonly more?: ReactNode;
  /** 从别的平台补进来的一行，见 `TopTrackList` */
  readonly added?: boolean;
}) {
  return (
    <li className={styles.item} data-play-row data-added={added || undefined}>
      {row}
      {more}
    </li>
  );
}

/**
 * 曲目主交互按钮：包含封面、文本信息与右侧附加项
 *
 * - `dimmed`：不可播放曲目，置灰显示
 * - `reachable`：置灰的曲目在别的平台上有，字比不可播放的清楚一档
 * - `playing`：当前播放曲目，曲名高亮为品牌色
 */
export function TopTrackButton({
  dimmed = false,
  reachable = false,
  playing = false,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  readonly dimmed?: boolean;
  readonly reachable?: boolean;
  readonly playing?: boolean;
}) {
  return (
    <button
      type="button"
      {...props}
      className={styles.row}
      data-press="parent"
      data-dimmed={dimmed || undefined}
      data-reachable={reachable || undefined}
      data-playing={playing || undefined}
    />
  );
}

/** 曲名与副标题文本容器，超出单行自动截断；`badge` 跟在曲名后面，曲名再长也不被挤掉 */
export function TopTrackText({
  title,
  to,
  sub,
  badge,
}: {
  readonly title: string;
  /** 点曲名去的地方；不给时曲名不可点 */
  readonly to?: ObjectRef | null | undefined;
  readonly sub?: ReactNode;
  readonly badge?: ReactNode;
}) {
  return (
    <span className={styles.text}>
      <span className={styles.heading}>
        <span className={styles.title} data-tip={title}>
          {to ? (
            <ObjectLink to={to} tabIndex={-1}>
              {title}
            </ObjectLink>
          ) : (
            title
          )}
        </span>
        {badge}
      </span>
      {sub ? <span className={styles.album}>{sub}</span> : null}
    </span>
  );
}

/** 曲目行末附加信息：播放次数、时长或外链图标 */
export function TopTrackEnd({ children }: { readonly children: ReactNode }) {
  return <span className={styles.end}>{children}</span>;
}
