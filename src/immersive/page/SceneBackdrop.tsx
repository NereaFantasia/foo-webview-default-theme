import { useAtomValueRawSync } from 'jotai/react';
import { useLayoutEffect, useState, type RefObject } from 'react';
import { useService } from '../../kit/useService.ts';
import { lyricsDisplayKey } from '../../lyrics/lyricsDisplay.ts';
import {
  Backdrop,
  backdropBeatsAtom,
  backdropEagerAtom,
  backdropRegionsAtom,
  type BackdropProps,
} from '../backdrop/Backdrop.tsx';
import type { BeatFeed } from '../scene/beatFeed.ts';
import { lyricsShownAtom } from '../scene/lyricsShown.ts';
import { useBackdropRegions } from './useBackdropRegions.ts';
import { useBeatFeed } from './useBeatFeed.ts';
import { useViewServices } from './viewServices.ts';
import styles from './SceneBackdrop.module.css';

/** 挂着时借用整轨分析并交出拍点，卸下时归还 */
function BeatSource({ onFeed }: { readonly onFeed: (feed: BeatFeed | null) => void }) {
  const feed = useBeatFeed();
  useLayoutEffect(() => {
    onFeed(feed);
    return () => onFeed(null);
  }, [feed, onFeed]);
  return null;
}

export interface SceneBackdropProps extends Omit<BackdropProps, 'active' | 'beats' | 'regions'> {
  /** 场景外框，背景铺满它，元素的位置相对它计算 */
  readonly scene: RefObject<HTMLElement | null>;
  /** 进场是否已放行背景 */
  readonly released: boolean;
}

/**
 * 预设场景的背景，显示歌词时按偏好压暗。背景可见，且用得到节拍或元素位置时，才分析曲目或读取位置。
 * 放行之前只有可提前绘制的背景开始绘制；整轨分析开销较大，始终等到放行
 */
export function SceneBackdrop({ scene, released, ...props }: SceneBackdropProps) {
  const active = useAtomValueRawSync(useViewServices().active);
  const eager = useAtomValueRawSync(backdropEagerAtom);
  const visible = props.visible && (released || eager);
  const wanted = useAtomValueRawSync(backdropBeatsAtom) && props.visible && released;
  const regions = useBackdropRegions(scene, useAtomValueRawSync(backdropRegionsAtom) && visible);
  const [feed, setFeed] = useState<BeatFeed | null>(null);
  const { backdropDim } = useAtomValueRawSync(useService(lyricsDisplayKey).views.immersive);
  const dim = useAtomValueRawSync(lyricsShownAtom) ? backdropDim : 0;
  return (
    <>
      {wanted && <BeatSource onFeed={setFeed} />}
      <Backdrop {...props} active={active} visible={visible} beats={feed} regions={regions} />
      <div
        className={styles.dim}
        style={{ opacity: dim / 100 }}
        data-backdrop-dim={dim}
        aria-hidden
      />
    </>
  );
}
