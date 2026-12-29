import { MusicNote2Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useRef, useState } from 'react';
import { CoverImage } from '../../covers/CoverImage.tsx';
import { trackAlbumKeyOf } from '../../host/libraryContract.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { useService } from '../../kit/useService.ts';
import { PLAYER_KEY_ATTR } from '../../playback/controls/playerFocus.ts';
import { useTextSwap } from '../../playback/now-playing/useTextSwap.ts';
import { playbackKey } from '../../playback/playbackContract.ts';
import { nextTrackOf } from '../../playback/queue/nextTrack.ts';
import { queueViewAtom } from '../../playback/queue/queueState.ts';
import { upNextAtom } from '../../playback/queue/upNext.ts';
import { useQueueCover } from '../../playback/queue/useQueueCover.ts';
import { useDisplayTrack } from '../../track/displayTrack.ts';
import styles from './OverheadNext.module.css';

/** 封面的边长，CSS 像素；取图按 64 的倍数要，与队列行共用缓存 */
const COVER = 48;
const coverSize = () => Math.ceil((COVER * window.devicePixelRatio) / 64) * 64;

/** 换曲后「接下来」重读期间沿用读到过的那一首，免得这一块消失又出现 */
function useNextTrack() {
  const queue = useAtomValueRawSync(queueViewAtom);
  const upNext = useAtomValueRawSync(upNextAtom);
  const live = nextTrackOf(queue, upNext);
  const [held, setHeld] = useState(live);
  const pending = queue.entries.length === 0 && upNext.refreshing;
  if (pending || held === live) return held;
  setHeld(live);
  return live;
}

/** 顶部悬浮栏的卡片右上角显示的下一首，点一下切到它。推算不出下一首时不出现 */
export function OverheadNext() {
  const t = useAtomValueRawSync(translateAtom);
  const playback = useService(playbackKey);
  const text = useRef<HTMLSpanElement>(null);
  const { track, title } = useDisplayTrack(useTextSwap(useNextTrack(), [text], true));
  const cover = useQueueCover(
    track ? track.handle || track.path : '',
    coverSize(),
    undefined,
    track && trackAlbumKeyOf(track),
  );
  const [failed, setFailed] = useState<string | null>(null);
  if (!track) return null;
  return (
    <button
      type="button"
      className={styles.root}
      data-up-next
      {...{ [PLAYER_KEY_ATTR]: 'up-next' }}
      onClick={() => void playback.next()}
    >
      <span className={styles.label}>{t('queue.upNext')}</span>
      <span className={styles.cover}>
        {cover && cover !== failed ? (
          <CoverImage fade src={cover} alt="" draggable={false} onError={() => setFailed(cover)} />
        ) : (
          <MusicNote2Regular />
        )}
      </span>
      <span ref={text} className={styles.text}>
        <span className={styles.title}>{title}</span>
        <span className={styles.artist}>{track.artist}</span>
      </span>
    </button>
  );
}
