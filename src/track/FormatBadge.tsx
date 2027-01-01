import type { Track } from 'foo-webview-sdk';
import styles from './FormatBadge.module.css';
import { formatBadge, measuredQuality, type FormatReading } from './trackFormat.ts';

export interface FormatBadgeProps {
  readonly track: Pick<Track, 'codec' | 'sampleRate' | 'bitrate'>;
  readonly reading: FormatReading;
  /** `small` 用在播放栏（标题栏、底部通栏、胶囊），`medium` 用在沉浸视图的曲目信息 */
  readonly size: 'small' | 'medium';
  /** 为假时只留字标，不写位深、采样率与比特率 */
  readonly showDetail?: boolean;
  /** 给出时只写这段文字，不写格式 */
  readonly label?: string | undefined;
  /** 在所在行里的位置，如靠行尾、与曲名的间距，由使用方给 */
  readonly className?: string;
}

/**
 * 曲目的格式标记：编码名的字标，其后是位深与采样率，有损时是比特率。没有平台徽章的在线曲目也用它
 *
 * 无损的字标前面带三道由淡到实的斜条，高解析度无损（`isHiRes`）时字标为金色；低于高音质档的有损
 * 字标退到次级色（分档见 `measuredQuality`）
 */
export function FormatBadge({
  track,
  reading,
  size,
  showDetail = true,
  label,
  className,
}: FormatBadgeProps) {
  const badge = label === undefined ? formatBadge(track, reading) : { codec: label, detail: '' };
  if (!badge) return null;
  const grade = label === undefined ? measuredQuality(track, reading) : null;
  const [first, second] = badge.detail.split('/');
  return (
    <span
      className={className ? `${styles.badge} ${className}` : styles.badge}
      data-format-badge
      data-size={size}
      data-grade={grade ?? undefined}
      data-label={label === undefined ? undefined : true}
    >
      <span className={styles.mark} data-menu-anchor>
        {(grade === 'flac' || grade === 'flac24bit') && (
          <span className={styles.stripes} data-lead={badge.codec[0]}>
            <span />
            <span />
            <span />
          </span>
        )}
        <span className={styles.name}>{badge.codec}</span>
      </span>
      {showDetail && first && (
        <span className={styles.detail}>
          <span>{first}</span>
          {second && (
            <>
              <span className={styles.slash}>/</span>
              <span>{second}</span>
            </>
          )}
        </span>
      )}
    </span>
  );
}
