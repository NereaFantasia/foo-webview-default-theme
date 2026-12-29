import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useRef, useState } from 'react';
import { useService } from '../kit/useService.ts';
import type { MusicMotion } from '../server/musicObjects.ts';
import styles from './AnimatedCoverImage.module.css';
import { motionCoverOnAtom, motionCoversKey, type MotionSize } from './motionCover.ts';

/**
 * 叠在静态封面上循环播放的无声短片：能播放时淡入，移出视野或窗口被遮住时暂停，出错时露出静态封面
 * `layout` 与 `fit` 同 `AnimatedCoverImage`；`tile` 铺满图块的封面框，画在图块的描边与角标下面
 */
export function MotionVideo({
  src,
  paused = false,
  layout,
  fit,
  skipTop = 0,
}: {
  readonly src: string;
  /** 停在当前画面 */
  readonly paused?: boolean;
  readonly layout: 'fill' | 'stack' | 'tile';
  readonly fit: 'cover' | 'contain';
  /** 同 `MusicMotion.skipTop` */
  readonly skipTop?: number | undefined;
}) {
  const clip = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [seen, setSeen] = useState(true);
  const [hidden, setHidden] = useState(document.visibilityState === 'hidden');
  useEffect(() => {
    const element = clip.current;
    if (!element || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setSeen(entry?.isIntersecting === true));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const update = () => setHidden(document.visibilityState === 'hidden');
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  const playing = seen && !hidden && !paused;
  useEffect(() => {
    const element = clip.current;
    if (!element) return;
    if (playing) void element.play().catch(() => {});
    else element.pause();
  }, [playing]);
  if (failed) return null;
  return (
    <video
      ref={clip}
      className={`${styles.image} ${styles.video}`}
      src={src}
      style={skipTop ? { clipPath: `inset(${skipTop * 100}% 0 0)` } : undefined}
      data-layout={layout}
      data-fit={fit}
      data-ready={ready || undefined}
      data-motion-cover
      muted
      loop
      playsInline
      preload="auto"
      disablePictureInPicture
      disableRemotePlayback
      aria-hidden
      tabIndex={-1}
      onCanPlay={() => setReady(true)}
      onError={() => setFailed(true)}
    />
  );
}

/** 解析出来的短片地址；没有、关掉、`wanted` 为假或解析不出时为 null */
function useMotionUrl(
  motion: MusicMotion | undefined,
  size: MotionSize,
  wanted: boolean,
): string | null {
  const covers = useService(motionCoversKey);
  const on = useAtomValueRawSync(motionCoverOnAtom) && wanted;
  const [found, setFound] = useState<{ readonly of: string; readonly url: string } | null>(null);
  useEffect(() => {
    if (!on || !motion) return;
    let live = true;
    void covers.videoOf(motion, size).then((url) => {
      if (live && url) setFound({ of: motion.video, url });
    });
    return () => {
      live = false;
    };
  }, [covers, motion, size, on]);
  return on && motion && found?.of === motion.video ? found.url : null;
}

/** 专辑或歌单自己的动态封面，铺满有定位的外框；没有、关掉或解析不出时什么也不画 */
export function MotionCover({
  motion,
  size = 'page',
  paused = false,
}: {
  readonly motion: MusicMotion | undefined;
  readonly size?: MotionSize;
  /** 停在当前画面 */
  readonly paused?: boolean;
}) {
  const url = useMotionUrl(motion, size, true);
  return (
    url && (
      <MotionVideo
        key={url}
        src={url}
        paused={paused}
        layout="fill"
        fit="cover"
        skipTop={motion?.skipTop}
      />
    )
  );
}

/** 图块上的动态封面，放进 `TileArt`。一页里可能有几十张，只有露在视野里的才解析与播放，移出后卸下 */
export function TileMotion({ motion }: { readonly motion: MusicMotion }) {
  const probe = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const element = probe.current;
    if (!element || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setSeen(entry?.isIntersecting === true));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const url = useMotionUrl(motion, 'tile', seen);
  return (
    <>
      <span ref={probe} className={styles.probe} />
      {url && (
        <MotionVideo key={url} src={url} layout="tile" fit="cover" skipTop={motion.skipTop} />
      )}
    </>
  );
}
