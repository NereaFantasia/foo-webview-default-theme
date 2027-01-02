import type { PositioningVirtualElement } from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { createHoverReveal } from '../../playback/seek/hoverReveal.ts';
import { currentTrackAtom } from '../../playback/playback.ts';
import { playbackCanSeekAtom, playbackDurationAtom } from '../../playback/playerAtoms.ts';
import styles from './ScrubSeek.module.css';
import { SEEK_FOCUS } from '../../playback/controls/playerFocus.ts';
import type { ScrubState } from '../../playback/now-playing/NowPlayingDisplay.tsx';
import { SeekBar } from '../../playback/seek/SeekBar.tsx';
import { liveTransitionAtom } from '../../playback/song-transition/transitionCue.ts';
import { seekDecorAtom } from '../../playback/seek/seekDecor.ts';
import { clockText, endClockText } from '../../playback/seekDraft.ts';
import { playerBarDisplayAtom } from '../../theme/playerBarDisplay.ts';
import { usePointerPresence } from './usePointerPresence.ts';
import { SeekLyrics } from '../../lyrics/SeekLyrics.tsx';

/** 紧凑进度条悬停到展开前的等待，毫秒 */
const SCRUB_OPEN_MS = 50;
/** 指针离开之后收回前等多久，毫秒：从线上滑过边缘的一两像素不算离开 */
const SCRUB_CLOSE_MS = 100;
/** 触屏点开之后多久没动作就收回，毫秒 */
const TOUCH_IDLE_MS = 3000;

export interface ScrubSeekProps {
  /** 放在哪一种形态里：几何不同（`ScrubSeek.module.css`） */
  readonly form: 'lcd' | 'capsule';
  /** 胶囊的档位：小档封面 44，进度线的左右缘跟着变；缺省中档 */
  readonly size?: 'medium' | 'small';
  onScrubChange(state: ScrubState): void;
}

/** 指针停在线上的哪里：横坐标（CSS 像素）与它在线上的比例。存比例不存秒数，换了一首时长变了照样对 */
interface Hover {
  readonly fraction: number;
  readonly x: number;
}

/** 按此刻命中区的位置量指针在线上的比例；量不到答 null */
function hoverAt(root: HTMLElement | null, x: number): Hover | null {
  const box = root?.querySelector('[role="slider"]')?.getBoundingClientRect();
  if (!box || !(box.width > 0)) return null;
  return { fraction: Math.min(1, Math.max(0, (x - box.left) / box.width)), x };
}

/**
 * 正在播放条与胶囊的紧凑进度线：悬停后轻抬并加粗，两端时间覆盖在轨道上方，鼠标位置用竖条标出
 * 命中区与轨道宽度不随显隐改变，时间和预览装饰不接指针；周围内容由外面按 `onScrubChange` 模糊变淡
 *
 * 起拖与按键立即展开、显示时间，拖动时竖条随目标位置移动。键盘只聚焦时不展开，只画焦点框；按键展开的寻轨态
 * 与进度条的键盘预览同开同收，最后一次按键后约 1.5 秒收起。焦点在线上时 Esc 收起，焦点不动。触屏点一下只展开、不跳，之后点哪跳哪，
 * 3 s 没动作收回，拖着的时候不收。不能跳转时显示已播与说明，不画预览竖条
 *
 * 有视频的进度装饰（`seekDecorAtom`）时，指针处的时间写在装饰的预览里，不另出提示
 */
export function ScrubSeek({ form, size = 'medium', onScrubChange }: ScrubSeekProps) {
  const t = useAtomValueRawSync(translateAtom);
  const track = useAtomValueRawSync(currentTrackAtom);
  const duration = useAtomValueRawSync(playbackDurationAtom);
  const canSeek = useAtomValueRawSync(playbackCanSeekAtom);
  const decor = useAtomValueRawSync(seekDecorAtom);
  const { remaining } = useAtomValueRawSync(playerBarDisplayAtom);
  const root = useRef<HTMLDivElement>(null);
  const [scrub, setScrub] = useState<ScrubState | undefined>(undefined);
  const [hover, setHover] = useState<Hover | null>(null);
  const [keyboard, setKeyboard] = useState(false);
  const [reveal] = useState(() =>
    createHoverReveal({
      openMs: SCRUB_OPEN_MS,
      closeMs: SCRUB_CLOSE_MS,
      onChange: (open) => setScrub(open ? 'on' : 'off'),
    }),
  );
  const touchIdle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Esc 收起时指针可能还停在线上：下一次移动重新算作进入，悬停照常展开
  const rearm = useRef(false);
  const pointerType = useRef('');
  // 最近一次指针在线上的横坐标：没进悬停态时也记着，进来那一刻指针没动也能写出提示
  const lastX = useRef<number | null>(null);
  const on = scrub === 'on';

  // 没有曲目时清掉交互态，新挂上的进度线从常态开始
  if (!track && scrub !== undefined) setScrub(undefined);

  const latest = useRef(onScrubChange);
  useEffect(() => {
    latest.current = onScrubChange;
  });
  const told = useRef(false);
  useEffect(() => {
    if (!on && !told.current) return;
    told.current = true;
    latest.current(on ? 'on' : 'off');
  }, [on]);
  useEffect(
    () => () => {
      reveal.dispose();
      clearTimeout(touchIdle.current);
    },
    [reveal],
  );
  useEffect(() => {
    if (!track) reveal.dismiss();
  }, [track, reveal]);
  // 指针停着不动也要在悬停展开时显示预览位置
  useLayoutEffect(() => {
    if (on && lastX.current !== null) setHover(hoverAt(root.current, lastX.current));
  }, [on]);

  // 触屏不悬停：点开后按住不收，3 s 没动作再放开，放开时没有别的理由按着就收
  const touched = () => {
    clearTimeout(touchIdle.current);
    reveal.hold('touch', true);
    touchIdle.current = setTimeout(() => reveal.hold('touch', false), TOUCH_IDLE_MS);
  };
  const onPointerDownCapture = (event: PointerEvent<HTMLDivElement>) => {
    pointerType.current = event.pointerType;
    lastX.current = event.clientX;
    setKeyboard(false);
    reveal.hold('focus', false);
    if (event.pointerType !== 'touch') return;
    const opening = !reveal.open;
    touched();
    if (!opening) return;
    // 头一下只进悬停态，不交给进度线去跳：进度线不接已经 preventDefault 的按下。不拦传播，页面上
    // 轻关浮层的监听照样收得到
    event.preventDefault();
    reveal.show();
  };
  const onDragChange = (dragging: boolean) => {
    reveal.hold('drag', dragging);
    if (dragging) reveal.show();
    else if (pointerType.current === 'touch') touched();
    else if (lastX.current !== null && root.current?.matches(':hover')) {
      setHover(hoverAt(root.current, lastX.current));
    }
  };
  const onKeyPreview = (open: boolean) => {
    setKeyboard(open);
    reveal.hold('focus', open);
    if (open) reveal.show();
  };
  const onDismiss = () => {
    setKeyboard(false);
    reveal.dismiss();
    rearm.current = true;
  };
  usePointerPresence(root, {
    enter: (event) => {
      if (event.pointerType !== 'touch') {
        lastX.current = event.clientX;
        reveal.enter();
      }
    },
    leave: (event) => {
      if (event.pointerType !== 'touch') reveal.leave();
      rearm.current = false;
      lastX.current = null;
      setHover(null);
    },
  });
  // 提示出在显示屏或胶囊的外沿、横向跟着指针。只避开进度线的话，栏在窗口底部时提示翻到上方，会盖住歌词
  const target: PositioningVirtualElement | undefined = hover
    ? {
        getBoundingClientRect: () => {
          const box = root.current?.offsetParent?.getBoundingClientRect();
          return new DOMRect(hover.x, box?.top ?? 0, 0, box?.height ?? 0);
        },
      }
    : undefined;
  const seekable = canSeek && duration > 0;
  const live = track !== null && !(track.duration > 0);
  const lit = useAtomValueRawSync(liveTransitionAtom) !== null;
  return (
    <Tooltip
      content={hover ? clockText(hover.fraction * duration) : ''}
      relationship="inaccessible"
      visible={on && seekable && hover !== null && !decor}
      positioning={{ position: 'below', target }}
      // 显示着的 Tooltip 先接走 Esc，转给这里收起寻轨态
      onVisibleChange={(_, data) => {
        if (data.documentKeyboardEvent) onDismiss();
      }}
    >
      <div
        ref={root}
        className={styles.root}
        data-form={form}
        data-size={size}
        data-scrub={scrub}
        onPointerDownCapture={onPointerDownCapture}
        onPointerMoveCapture={(event) => {
          lastX.current = event.clientX;
          if (rearm.current && event.pointerType !== 'touch') {
            rearm.current = false;
            reveal.enter();
          }
        }}
      >
        <SeekBar
          interactive
          thickness={6}
          {...SEEK_FOCUS}
          className={styles.hit}
          {...decor}
          onDragChange={onDragChange}
          dismissible={on}
          onDismiss={onDismiss}
          onKeyPreview={onKeyPreview}
          onHover={(seconds, x) => {
            // 指针处的时间只在悬停态里写，平时不跟着指针重画
            if (seconds === null) setHover(null);
            else {
              lastX.current = x;
              if (reveal.open) setHover(hoverAt(root.current, x));
            }
          }}
        >
          {(display) => {
            const marker =
              display.preview?.fraction ??
              (display.dragging
                ? display.fraction
                : (hover?.fraction ?? (keyboard ? display.fraction : undefined)));
            // 指针停在线上时竖条跟指针，其余时候跟播到或拖到的位置
            const following = display.dragging || hover === null || display.preview?.keyboard;
            const digits = Math.max(
              clockText(display.position).length,
              endClockText(0, display.duration, remaining).length,
            );
            return (
              <div className={styles.display}>
                <div
                  className={styles.lyrics}
                  style={{
                    left: `calc(var(--scrub-pad, 0px) + ${digits}ch + var(--spacingHorizontalS))`,
                    right: `calc(var(--scrub-pad, 0px) + ${digits}ch + var(--spacingHorizontalS))`,
                  }}
                >
                  <SeekLyrics target={on ? display.preview : null} />
                </div>
                <div className={styles.clocks} aria-hidden="true">
                  <span data-seek-clock="position" data-dragging={display.dragging || undefined}>
                    {clockText(display.position)}
                  </span>
                  <span className={styles.total} data-seek-clock="duration">
                    {seekable ? endClockText(display.position, display.duration, remaining) : ''}
                  </span>
                  {!seekable && (
                    <span className={styles.note}>
                      {t(live ? 'player.seekLive' : 'player.seekUnavailable')}
                    </span>
                  )}
                </div>
                <div
                  className={styles.line}
                  data-seek-track
                  data-lit={lit || undefined}
                  aria-hidden="true"
                >
                  {display.track}
                </div>
                <div
                  className={styles.follow}
                  data-seek-follow={following || undefined}
                  style={{
                    transform: `translateX(${following ? 'calc(var(--seek-indicator, 0) * 100%)' : `${(marker ?? display.fraction) * 100}%`})`,
                  }}
                  aria-hidden="true"
                >
                  <span
                    className={styles.marker}
                    data-seek-preview
                    data-visible={(on && seekable && marker !== undefined) || undefined}
                  />
                </div>
              </div>
            );
          }}
        </SeekBar>
      </div>
    </Tooltip>
  );
}
