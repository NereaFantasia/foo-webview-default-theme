import { useAtomValueRawSync } from 'jotai/react';
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { usePresence } from '../../kit/usePresence.ts';
import { reducedMotionAtom } from '../../motion/reducedMotion.ts';
import { STEADY_SCALE } from '../../motion/steadyText.ts';
import { CURVE, DURATION_MS } from '../../motion/timing.ts';
import { LyricsColumn } from '../lyrics-column/LyricsColumn.tsx';
import { QueuePage } from '../queue-page/QueuePage.tsx';
import { heightTierOf } from '../scene/heightTier.ts';
import { useSceneFrame } from '../scene/sceneContext.ts';
import styles from './JewelCaseSideBody.module.css';

/** 侧栏的页：只看歌词、只看队列，或两者同时显示 */
export type SidePage = 'lyrics' | 'queue' | 'pair';

/** 歌词与队列同时显示时，歌词占的高度比例与两段的间距；内容区不到 `least` 高时放不下两段（CSS 像素） */
const PAIR = { lyrics: 0.42, gap: 32, least: 440 };

/** 这样高的内容区放得下歌词与队列两段 */
export const fitsPair = (height: number): boolean => height >= PAIR.least;

interface SlotProps {
  readonly open: boolean;
  /** 在内容区里的上沿与高度（CSS 像素），`open` 为假时不用 */
  readonly top: number;
  readonly height: number;
  /** 进场的起点与退场的终点相对原位的偏移，写成 CSS 的 `translate` */
  readonly from: string;
  readonly to: string;
  /** 挂上后等这么久才淡入，毫秒 */
  readonly wait?: number;
  readonly children: (height: number) => ReactNode;
}

/**
 * 内容区里的一段。打开与关闭时小幅移动并淡变；开着时上沿改变则从原处滑到新位置，内容不重新挂载
 */
function Slot({ open, top, height, from, to, wait = 0, children }: SlotProps) {
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const presence = usePresence(open, reduced ? 0 : DURATION_MS.fast);
  // 退场期间留在原来的位置。下移时先保持原高，滑到位再收短，否则下半截内容当帧就消失
  const [box, setBox] = useState({ top, height, moving: false });
  if (open && (box.top !== top || (box.height !== height && !box.moving))) {
    const moving = box.top !== top && presence.mounted && !reduced;
    setBox({ top, height: moving ? Math.max(height, box.height) : height, moving });
  }
  useEffect(() => {
    if (!box.moving) return;
    const timer = setTimeout(
      () => setBox((last) => ({ ...last, height, moving: false })),
      DURATION_MS.slow,
    );
    return () => clearTimeout(timer);
  }, [box.moving, box.top, height]);
  const element = useRef<HTMLDivElement>(null);
  const before = useRef<number | null>(null);
  const { mounted } = presence;
  useLayoutEffect(() => {
    const moved = before.current === null ? 0 : before.current - box.top;
    before.current = mounted ? box.top : null;
    if (moved === 0 || reduced || !mounted) return;
    element.current?.animate(
      [
        { translate: `0 ${moved}px`, scale: STEADY_SCALE },
        { translate: '0 0', scale: STEADY_SCALE },
      ],
      { duration: DURATION_MS.slow, easing: CURVE.pointToPoint.timing },
    );
  }, [box.top, mounted, reduced]);
  if (!mounted) return null;
  const style: CSSProperties & Record<`--${string}`, string> = {
    top: box.top,
    height: box.height,
    '--slot-from': from,
    '--slot-to': to,
    '--slot-wait': `${reduced ? 0 : wait}ms`,
  };
  return (
    <div
      ref={element}
      className={styles.slot}
      style={style}
      data-phase={presence.phase === 'idle' ? undefined : presence.phase}
      data-moving={box.moving || undefined}
      inert={presence.phase === 'leave'}
    >
      {children(box.height)}
    </div>
  );
}

/** 队列的滚动区向下多伸出一条渐隐带，内容区随之加高（CSS 像素） */
const FADE = 56;
/** 换页签时两页同向移动的距离，与同时显示时新加的一段移入的距离（CSS 像素） */
const TURN = 24;
const RISE = 20;
/**
 * 歌词挂上后等多久才淡入，毫秒：播放器刚挂上时从曲首滚到当前行，各行会叠在一起。
 * 换页签时正文占满全高，行间有余地，等得短，与旧页的淡出衔接；同时显示时先等队列让出位置
 */
const LYRICS_WAIT = { turn: 90, pair: 380 };

export interface JewelCaseSideBodyProps {
  readonly page: SidePage;
  /** 当前曲目有歌词 */
  readonly sung: boolean;
  /** 内容区的高（CSS 像素） */
  readonly height: number;
}

/** 内容区：歌词、队列各占满，或歌词在上、队列在下。没有歌词时队列占满 */
export function JewelCaseSideBody({ page, sung, height }: JewelCaseSideBodyProps) {
  const frame = useSceneFrame();
  const both = page === 'pair' && sung && fitsPair(height);
  const shape = both ? 'both' : page === 'lyrics' ? 'lyrics' : 'queue';
  // 1 为换到右边的页签，-1 为换到左边的，0 为进出同时显示
  const [turn, setTurn] = useState({ shape, way: 0 });
  if (turn.shape !== shape) {
    const swapped = turn.shape !== 'both' && shape !== 'both';
    setTurn({ shape, way: swapped ? (shape === 'queue' ? 1 : -1) : 0 });
  }
  const { way } = turn;
  const lyricsHeight = both ? Math.round(height * PAIR.lyrics) : height;
  const queueTop = both ? lyricsHeight + PAIR.gap : 0;
  const moves = (rise: number) =>
    way === 0
      ? { from: `0 ${rise}px`, to: `0 ${rise}px` }
      : { from: `${way * TURN}px 0`, to: `${-way * TURN}px 0` };
  return (
    <div className={styles.body} style={{ height: height + FADE }}>
      <Slot
        open={shape !== 'queue'}
        top={0}
        height={lyricsHeight}
        wait={way === 0 ? LYRICS_WAIT.pair : LYRICS_WAIT.turn}
        {...moves(-RISE)}
      >
        {() => (
          <LyricsColumn
            size={heightTierOf(frame.height)}
            active={frame.visible}
            showStatus
            toolbarTop={0}
            tilted
          />
        )}
      </Slot>
      <Slot open={shape !== 'lyrics'} top={queueTop} height={height - queueTop} {...moves(RISE)}>
        {(room) => <QueuePage top={0} height={room} />}
      </Slot>
    </div>
  );
}
