import type { Track } from 'foo-webview-sdk';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { useEffect } from 'react';
import { currentTrackAtom } from '../playback/playback.ts';
import { trackKeyOf } from '../playback/playbackContract.ts';
import { animatedCoverAtom, coverPausedAtom, wantAnimatedCover } from './animatedCover.ts';
import styles from './AnimatedCoverImage.module.css';
import { MotionVideo } from './MotionCover.tsx';
import { playingMotionAtom, wantPlayingMotion } from './motionCover.ts';

/**
 * 正在播放的这一首有动态封面时，叠在静态封面上播放：本地曲目是动图，在线曲目是所属专辑的短片。
 * 没有、没读到或还在读时什么也不画，静态封面照旧
 * 暂停时短片停在当前画面；动图停不下来，只能撤掉，恢复播放从第一帧重放
 * 挂上就登记要动态封面，服务才会去读，卸载即撤销
 *
 * - `fill`：绝对定位铺满外框，外框要有定位
 * - `stack`：落在外框的网格第一格，与静态封面叠在一起，外框没有定位时用
 * - `tile`：铺满有定位的外框但不设层级，外框的描边与压在封面上的层照常盖在它上面
 *
 * `track` 缺省取正在播放的；给了别的曲目就不画，动态封面只读正在播放的那一首
 */
export function AnimatedCoverImage({
  track,
  layout,
  fit,
}: {
  readonly track?: Pick<Track, 'path' | 'subsong'> | null;
  readonly layout: 'fill' | 'stack' | 'tile';
  readonly fit: 'cover' | 'contain';
}) {
  const store = useStore();
  useEffect(() => wantAnimatedCover(store), [store]);
  useEffect(() => wantPlayingMotion(store), [store]);
  const playing = useAtomValueRawSync(currentTrackAtom);
  const cover = useAtomValueRawSync(animatedCoverAtom);
  const motion = useAtomValueRawSync(playingMotionAtom);
  const paused = useAtomValueRawSync(coverPausedAtom);
  const key = trackKeyOf(track === undefined ? playing : track);
  if (motion && key === trackKeyOf(playing))
    return <MotionVideo key={motion} src={motion} paused={paused} layout={layout} fit={fit} />;
  if (paused || !cover || cover.key !== key) return null;
  return (
    <img
      className={styles.image}
      data-layout={layout}
      data-fit={fit}
      src={cover.url}
      alt=""
      draggable={false}
      data-animated-cover
    />
  );
}
