import { useLayoutEffect, useRef, type Ref } from 'react';
import styles from './TrackPage.module.css';

export interface PageRow {
  readonly key: string;
  readonly title: string;
  /** 时长文字，未知时为空串 */
  readonly length: string;
  /** 是否为正在播放的曲目 */
  readonly current: boolean;
}

export interface TrackPageProps {
  readonly ref: Ref<HTMLDivElement>;
  readonly title: string;
  readonly byline: string;
  readonly summary: string;
  readonly rows: readonly PageRow[];
  /** 展开的盒子的键。盒子或行数改变时，将键相同的一行滚动到中间，没有时为正在播放的一行 */
  readonly box: string | undefined;
  readonly onPlay: (key: string) => void;
}

/**
 * 展开后覆盖在内页上的曲目表
 *
 * 变换与不透明度由舞台逐帧设置，使其与内页重合。盒盖完全打开后舞台设置 `data-live`，此时可以点击与滚动
 */
export function TrackPage({ ref, title, byline, summary, rows, box, onPlay }: TrackPageProps) {
  const list = useRef<HTMLOListElement>(null);
  const count = rows.length;
  // 直接设置列表的滚动位置：`scrollIntoView` 会同时滚动外层的舞台
  useLayoutEffect(() => {
    const view = list.current;
    if (!view || count === 0) return;
    const buttons = [...view.querySelectorAll<HTMLElement>('[data-key]')];
    const row =
      buttons.find((button) => button.dataset.key === box) ??
      buttons.find((button) => 'current' in button.dataset);
    view.scrollTop = row
      ? row.offsetTop - view.offsetTop - (view.clientHeight - row.offsetHeight) / 2
      : 0;
  }, [box, count]);
  return (
    <div ref={ref} className={styles.page} data-jewel-page>
      <h2 className={styles.title}>{title}</h2>
      <div className={styles.sub}>
        <span>{byline}</span>
        <span>{summary}</span>
      </div>
      <ol ref={list} className={styles.list}>
        {rows.map((row, index) => (
          <li key={row.key}>
            <button
              type="button"
              className={styles.row}
              data-key={row.key}
              data-current={row.current || undefined}
              aria-current={row.current || undefined}
              onClick={() => onPlay(row.key)}
            >
              <span className={styles.number}>
                {row.current ? (
                  <span className={styles.bars} aria-hidden>
                    <i />
                    <i />
                    <i />
                  </span>
                ) : (
                  index + 1
                )}
              </span>
              <span className={styles.name}>{row.title}</span>
              <span className={styles.length}>{row.length}</span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}
