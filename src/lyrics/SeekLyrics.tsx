import { makeStyles, shorthands, tokens, Tooltip } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { lyricsFontStyle } from './lyricsDisplay.ts';
import type { LyricsView } from './lyricsSettings.ts';
import type { LyricsCue } from './lyricsTimeline.ts';
import { useLyricsTimeline } from './useLyricsTimeline.ts';
import { playbackAtom } from '../playback/playback.ts';
import { clockText } from '../playback/seekDraft.ts';
import { reducedMotionAtom } from '../motion/reducedMotion.ts';
import { CURVE, durationVar } from '../motion/timing.ts';
import { roleVar } from '../theme/roles.ts';
import { textSwapMotion, type MotionTrack } from '../playback/now-playing/swapMotion.ts';
import type { SeekPreview } from '../playback/seek/useSeekPreview.ts';
import styles from './SeekLyrics.module.css';

function useLyricsPreview(target: SeekPreview | null, view: LyricsView) {
  const { lyrics, content, subject, offset, display, timeline } = useLyricsTimeline(view);
  const playback = useAtomValueRawSync(playbackAtom);
  const scope = useMemo(
    () => ({ content, subject, offset, display, generation: playback.trackGeneration }),
    [content, subject, offset, display, playback.trackGeneration],
  );
  const visible = target !== null && target.generation === playback.trackGeneration;
  const lastTarget = useRef<SeekPreview | null>(null);
  useLayoutEffect(() => {
    if (visible) lastTarget.current = target;
  }, [visible, target]);
  useEffect(() => {
    if (visible) lyrics.requestPreview();
  }, [lyrics, visible, subject, playback.trackGeneration]);
  const retained =
    lastTarget.current?.generation === playback.trackGeneration ? lastTarget.current : null;
  const seconds = visible ? target.seconds : (retained?.seconds ?? 0);
  return {
    cue: visible ? (timeline?.at((seconds - offset) * 1000) ?? null) : null,
    scope,
    seconds,
    anchor: (visible ? target : retained)?.anchor,
    visible,
    synced: timeline !== null,
    hasSub: timeline?.hasSub ?? false,
    font: lyricsFontStyle(display.fontFamily, display.fontWeight),
  };
}

interface PreviewContent {
  /** 换了就当作另一首歌词，不从上一句接着切换 */
  readonly scope: object;
  readonly cue: LyricsCue | null;
  readonly seconds: number;
  readonly font: ReturnType<typeof lyricsFontStyle>;
}

interface TextFrame {
  readonly scope: object;
  readonly cue: LyricsCue | null;
  readonly old: LyricsCue | null;
  readonly seconds: number;
  readonly serial: number;
  readonly direction: 'next' | 'previous' | 'none';
}

/** 两行作为一组切换。连续跨越多句时，从当前画面接着切换，不依次播放经过的句子 */
export function PreviewText({ content }: { readonly content: PreviewContent }) {
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const [frame, setFrame] = useState<TextFrame>({
    scope: content.scope,
    cue: content.cue,
    old: null,
    seconds: content.seconds,
    serial: 0,
    direction: 'none',
  });
  const changed = frame.scope !== content.scope || frame.cue?.id !== content.cue?.id;
  if (changed || frame.seconds !== content.seconds) {
    const same = frame.scope === content.scope;
    setFrame({
      scope: content.scope,
      cue: content.cue,
      old: changed ? (same ? frame.cue : null) : frame.old,
      seconds: content.seconds,
      serial: frame.serial + (changed ? 1 : 0),
      direction: !changed
        ? frame.direction
        : same && frame.cue && content.cue
          ? content.seconds >= frame.seconds
            ? 'next'
            : 'previous'
          : 'none',
    });
  }
  const incoming = useRef<HTMLDivElement>(null);
  const outgoing = useRef<HTMLDivElement>(null);
  const running = useRef<Animation[]>([]);
  const handled = useRef({ serial: -1, reduced });
  useLayoutEffect(() => {
    if (handled.current.serial === frame.serial && handled.current.reduced === reduced) return;
    handled.current = { serial: frame.serial, reduced };
    const node = incoming.current;
    const busy = running.current.some((animation) => animation.playState === 'running');
    const current = node ? getComputedStyle(node) : null;
    const from = { translate: current?.translate ?? '0 0', opacity: current?.opacity ?? '1' };
    for (const animation of running.current) animation.cancel();
    running.current = [];
    if (reduced || document.hidden) {
      if (frame.old) setFrame((value) => ({ ...value, old: null }));
      return;
    }
    const motion = textSwapMotion({
      kind: frame.direction === 'none' ? 'enter' : 'track',
      direction: frame.direction,
    });
    const play = (element: HTMLElement | null, tracks: readonly MotionTrack[], resume: boolean) => {
      if (!element) return [];
      return tracks.map(([frames, timing]) => {
        const first = frames[0] ?? {};
        const start = resume
          ? {
              ...first,
              ...('translate' in first ? { translate: from.translate } : {}),
              ...('opacity' in first ? { opacity: from.opacity } : {}),
            }
          : first;
        return element.animate([start, ...frames.slice(1)], { ...timing, fill: 'both' });
      });
    };
    const animations = [
      ...play(frame.cue ? node : null, motion.enter, busy && frame.direction !== 'none'),
      ...play(frame.old ? outgoing.current : null, motion.exit, busy),
    ];
    running.current = animations;
    void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
      if (running.current !== animations) return;
      animations.forEach((animation) => animation.cancel());
      running.current = [];
      setFrame((value) =>
        value.serial === frame.serial && value.old ? { ...value, old: null } : value,
      );
    });
  }, [frame, reduced]);
  useLayoutEffect(() => {
    const stop = () => {
      running.current.forEach((animation) => animation.cancel());
      running.current = [];
    };
    const visibility = () => {
      if (document.hidden) {
        stop();
        setFrame((value) => (value.old ? { ...value, old: null } : value));
      }
    };
    document.addEventListener('visibilitychange', visibility);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      stop();
    };
  }, []);
  const row = (cue: LyricsCue | null) => (
    <>
      <div className={styles.main}>{cue?.text}</div>
      <div className={styles.sub} data-lyrics-sub>
        {cue?.sub}
      </div>
    </>
  );
  return (
    <div className={styles.lines} style={content.font} aria-hidden data-seek-lyrics>
      <div ref={incoming} className={styles.row}>
        {row(frame.cue)}
      </div>
      {frame.old && (
        <div ref={outgoing} className={`${styles.row} ${styles.outgoing}`}>
          {row(frame.old)}
        </div>
      )}
    </div>
  );
}

interface SeekLyricsProps {
  readonly target: SeekPreview | null;
  /** 预览使用哪个视图的歌词字体与副行开关 */
  readonly view?: LyricsView;
}

export function SeekLyrics({ target, view = 'main' }: SeekLyricsProps) {
  const content = useLyricsPreview(target, view);
  return (
    <div className={styles.inline} data-visible={content.visible || undefined}>
      <PreviewText content={content} />
      <span className={styles.description} id={target?.descriptionId}>
        {content.cue?.text} {content.cue?.sub}
      </span>
    </div>
  );
}

const useStyles = makeStyles({
  content: {
    boxSizing: 'border-box',
    maxWidth: `calc(100vw - 2 * ${tokens.spacingHorizontalM})`,
    padding: tokens.spacingHorizontalM,
    borderRadius: roleVar('radius-overlay'),
    ...shorthands.border(tokens.strokeWidthThin, 'solid', tokens.colorNeutralStrokeAlpha),
    boxShadow: tokens.shadow8,
    pointerEvents: 'none',
    animationDuration: durationVar('faster'),
    animationTimingFunction: CURVE.linear.css,
  },
});

export function SeekLyricsPopover({ target, view = 'main' }: SeekLyricsProps) {
  const content = useLyricsPreview(target, view);
  const classes = useStyles();
  return (
    <>
      <Tooltip
        relationship="inaccessible"
        visible={content.visible}
        // 显示着的 Tooltip 先接走 Esc，转给进度条收起预览
        onVisibleChange={(_, data) => {
          if (data.documentKeyboardEvent) target?.dismiss();
        }}
        positioning={{
          position: 'above',
          target: content.anchor,
          offset: 8,
          overflowBoundaryPadding: 12,
        }}
        content={{
          className: classes.content,
          children: (
            <div
              className={styles.popover}
              data-synced={content.synced || undefined}
              data-sub={content.hasSub || undefined}
            >
              <div className={styles.time}>{clockText(content.seconds)}</div>
              <PreviewText content={content} />
            </div>
          ),
        }}
      >
        <span className={styles.anchor} aria-hidden />
      </Tooltip>
      <span className={styles.description} id={target?.descriptionId}>
        {content.cue?.text} {content.cue?.sub}
      </span>
    </>
  );
}

/** 预览占用控制区时，指针停够这么久才出，毫秒：指针从内容区去够控制组，路过进度条不该让控制组闪一下 */
export const TAKEOVER_OPEN_MS = 120;

interface SeekLyricsTakeoverProps extends SeekLyricsProps {
  /** 被占用的格子（播放控制组所在的那一格），预览叠在它上面 */
  readonly host: HTMLElement | null;
}

/**
 * 占用控制区的歌词预览：指针此刻只能操作进度条，控制组让位，歌词叠在上面，写着指针处的时间。预览叠在 `host` 上，
 * 出现时 `host` 里的其余内容由外面按 `[data-seek-takeover][data-visible]` 淡化、模糊并不接指针，与 LCD 显示屏的
 * 寻轨态一样。没有带时间轴的歌词时不占用，回到气泡，只写时间
 */
export function SeekLyricsTakeover({ target, host, view = 'main' }: SeekLyricsTakeoverProps) {
  const content = useLyricsPreview(target, view);
  if (!content.synced || !host) return <SeekLyricsPopover target={target} view={view} />;
  return (
    <>
      {createPortal(
        <div
          className={styles.takeover}
          data-seek-takeover
          data-visible={content.visible || undefined}
          data-sub={content.hasSub || undefined}
          aria-hidden
        >
          <span className={styles.time}>{clockText(content.seconds)}</span>
          <PreviewText content={content} />
        </div>,
        host,
      )}
      <span className={styles.description} id={target?.descriptionId}>
        {content.cue?.text} {content.cue?.sub}
      </span>
    </>
  );
}
