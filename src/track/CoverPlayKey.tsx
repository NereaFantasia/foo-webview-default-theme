import { Play16Filled } from '@fluentui/react-icons';
import type { ReactNode } from 'react';
import styles from './CoverPlayKey.module.css';
import { useTrackPlayKey, type TrackPlayKeyProps } from './TrackPlayKey.tsx';

type CoverPlayKeyProps = Pick<TrackPlayKeyProps, 'playing' | 'onPlay' | 'opens'>;

/**
 * 缩略图上的播放键，指针停在所在行（带 `data-play-row` 的元素）上时露出。单击只播放，不传给行
 *
 * 用拿不到焦点的 `span`：按下不拦默认行为，可拖的行仍能从缩略图上拖起，焦点照点图片处理
 */
export function CoverPlayKey({ playing, onPlay, opens }: CoverPlayKeyProps) {
  const key = useTrackPlayKey(playing, onPlay, opens);
  return (
    <span
      role="button"
      aria-label={key.label}
      aria-busy={key.opening || undefined}
      className={styles.key}
      data-opening={key.opening || undefined}
      data-press="parent"
      onClick={(event) => {
        event.stopPropagation();
        key.run(event.detail);
      }}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      {key.icon}
    </span>
  );
}

/** 缩略图连同只作提示的播放标记，单击整行就起播的行用它 */
export function CoverPlayHint({ children }: { readonly children: ReactNode }) {
  return (
    <span className={styles.host}>
      {children}
      <span className={styles.key} aria-hidden>
        <Play16Filled />
      </span>
    </span>
  );
}

/** 缩略图连同盖在它上面的播放键 */
export function CoverPlay({
  children,
  ...key
}: CoverPlayKeyProps & { readonly children: ReactNode }) {
  return (
    <span className={styles.host}>
      {children}
      <CoverPlayKey {...key} />
    </span>
  );
}
