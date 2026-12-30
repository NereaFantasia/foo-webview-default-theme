import type { Track } from 'foo-webview-sdk';
import styles from './FormatBadge.module.css';
import { formatBadge, isHiRes, type FormatReading } from './trackFormat.ts';

export interface FormatBadgeProps {
  readonly track: Pick<Track, 'codec' | 'sampleRate' | 'bitrate'>;
  readonly reading: FormatReading;
  /** `small` 用在播放栏（标题栏、底部通栏、胶囊），`medium` 用在沉浸视图的曲目信息 */
  readonly size: 'small' | 'medium';
  /** 为假时只留编码框，位深、采样率与 Hi-Res 块都收起，高解析度由编码框的金色描边表示 */
  readonly showDetail?: boolean;
  /** 为假时框后不写位深、采样率与比特率，Hi-Res 块照出 */
  readonly showSpec?: boolean;
  /** 给出时框内只写这段文字，不写格式 */
  readonly label?: string | undefined;
  /** 在所在行里的位置，如靠行尾、与曲名的间距，由使用方给 */
  readonly className?: string;
}

/**
 * 曲目的格式标记：编码框，其后是位深与采样率，有损时是比特率。在线曲目的音质键也用它
 *
 * 高解析度无损（`isHiRes`）时，编码框的描边改为金色，框内右半多一块斜切的金色「Hi-Res」
 */
export function FormatBadge({
  track,
  reading,
  size,
  showDetail = true,
  showSpec = true,
  label,
  className,
}: FormatBadgeProps) {
  const badge = label === undefined ? formatBadge(track, reading) : { codec: label, detail: '' };
  if (!badge) return null;
  const hiRes = label === undefined && isHiRes(track, reading);
  return (
    <span
      className={className ? `${styles.badge} ${className}` : styles.badge}
      data-format-badge
      data-size={size}
      data-hires={hiRes || undefined}
    >
      <span className={styles.tag}>
        <span className={styles.codec}>{badge.codec}</span>
        {showDetail && hiRes && <span className={styles.tier}>Hi-Res</span>}
      </span>
      {showDetail && showSpec && badge.detail && (
        <span className={styles.detail}>{badge.detail}</span>
      )}
    </span>
  );
}
