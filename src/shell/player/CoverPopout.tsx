import { useAtomValueRawSync } from 'jotai/react';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatedCoverImage } from '../../covers/AnimatedCoverImage.tsx';
import { useHoverPanel } from '../../kit/useHoverPanel.ts';
import { reducedMotionAtom } from '../../motion/reducedMotion.ts';
import styles from './CoverPopout.module.css';
import { NowPlayingCover } from './now-playing/NowPlayingCover.tsx';
import { useOpenNowPlaying } from './now-playing/useOpenNowPlaying.ts';

/** 大图的边长，CSS 像素；窗口矮到放不下时不弹出 */
const SIZE = 280;
const MIN_WINDOW_HEIGHT = 380;
/** 停多久弹出、离开多久收回，毫秒 */
const OPEN_MS = 300;
const CLOSE_MS = 120;

const SOURCE_ATTR = 'data-cover-popout-source';

/** 飞出与飞回的时长（毫秒）与曲线，取自微软商店卡片悬停放大的实测值；曲线是 Windows 合成动画的缺省曲线 */
const FLY_OUT_MS = 500;
const FLY_BACK_MS = 400;
const FLY_EASING = 'cubic-bezier(0.41,0.52,0,0.94)';

/** 从 `box` 看过去，`target` 要怎样平移与缩放才和它重合；缩放以左上角为准 */
function placed(box: DOMRect, target: DOMRect): Keyframe {
  return {
    translate: `${box.left - target.left}px ${box.top - target.top}px`,
    scale: box.width / target.width,
  };
}

/** 大图不计动画时的位置：动画只叠在平移与缩放上，盒子本身不动 */
function restingBox(element: HTMLElement): DOMRect {
  const host = element.offsetParent?.getBoundingClientRect();
  return new DOMRect(
    (host?.left ?? 0) + element.offsetLeft,
    (host?.top ?? 0) + element.offsetTop,
    element.offsetWidth,
    element.offsetHeight,
  );
}

export interface CoverPopoutProps {
  /** 长条收着、有曲目时才弹出；展开成卡片时大图收回并淡出 */
  readonly enabled: boolean;
  /** 长条里的封面 */
  readonly children: ReactNode;
}

/**
 * 指针在长条的封面上停一会儿，封面从原位飞到长条下方放大，原位留一个空框；指针可以移到大图上，点它进沉浸视图，
 * 离开后飞回原位。飞到一半反悔时从画面上的位置折回。只有鼠标与笔触发，键盘与读屏用长条里的封面键
 *
 * 大图挂在播放栏外面的那一段上（播放栏裁剪自己的内容），按组件树仍算播放栏里面
 */
export function CoverPopout({ enabled, children }: CoverPopoutProps) {
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const immersive = useOpenNowPlaying();
  const source = useRef<HTMLDivElement>(null);
  const zone = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLButtonElement>(null);
  const [wanted, setWanted] = useState(false);
  const out = wanted && enabled;
  // 飞回原位期间大图还挂着
  const [place, setPlace] = useState<{ readonly host: Element; readonly left: number } | null>(
    null,
  );
  const [state] = useState(() => ({ running: null as Animation | null }));
  const hover = useHoverPanel({
    enabled,
    open: out,
    trigger: `[${SOURCE_ATTR}]`,
    panel: zone,
    openMs: OPEN_MS,
    closeMs: CLOSE_MS,
    onOpen: () => {
      if (window.innerHeight < MIN_WINDOW_HEIGHT) return;
      const host = source.current?.closest('[data-overhead-player]')?.parentElement;
      const cover = source.current?.getBoundingClientRect();
      if (!host || !cover) return;
      // 与封面同一条竖中线
      const left = cover.left + cover.width / 2 - SIZE / 2 - host.getBoundingClientRect().left;
      setPlace({ host, left: Math.round(left) });
      setWanted(true);
    },
    onClose: () => setWanted(false),
  });

  useLayoutEffect(() => {
    const element = picture.current;
    const from = source.current;
    if (!element || !from) return;
    const target = restingBox(element);
    const start = state.running ? element.getBoundingClientRect() : from.getBoundingClientRect();
    state.running?.cancel();
    const end: Keyframe = out
      ? { translate: '0 0', scale: 1, opacity: 1 }
      : // 长条正在换成卡片时，原位的封面也在淡出
        { ...placed(from.getBoundingClientRect(), target), opacity: enabled ? 1 : 0 };
    const animation = element.animate([{ ...placed(start, target), opacity: 1 }, end], {
      duration: reduced ? 1 : out ? FLY_OUT_MS : FLY_BACK_MS,
      easing: FLY_EASING,
      fill: 'both',
    });
    state.running = animation;
    // 飞行途中大图不接指针：指针在不在里面由不动的 `.zone` 判断
    element.dataset['flying'] = '';
    animation.finished.then(
      () => {
        delete element.dataset['flying'];
        if (out) return;
        state.running = null;
        setPlace(null);
      },
      () => undefined,
    );
  }, [out, place, enabled, reduced, state]);

  return (
    <>
      <div
        ref={source}
        className={styles.source}
        data-out={place ? true : undefined}
        {...{ [SOURCE_ATTR]: true }}
      >
        {children}
      </div>
      {place &&
        createPortal(
          <div
            ref={zone}
            className={styles.zone}
            style={{ left: place.left }}
            data-out={out || undefined}
            onPointerEnter={hover.onPointerEnter}
            onPointerLeave={hover.onPointerLeave}
          >
            <button
              ref={picture}
              type="button"
              className={styles.picture}
              tabIndex={-1}
              aria-hidden
              disabled={!immersive}
              onClick={() => {
                setWanted(false);
                immersive?.();
              }}
            >
              <NowPlayingCover size={SIZE} shape="bar" />
              <AnimatedCoverImage layout="tile" fit="cover" />
            </button>
          </div>,
          place.host,
        )}
    </>
  );
}
