import type { Track } from 'foo-webview-sdk';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { useCommand } from '../../nav/useCommand.ts';
import { playbackAtom } from '../playback.ts';
import { playbackKey } from '../playbackContract.ts';
import { positionClockKey } from '../positionClock.ts';
import styles from './SeekBar.module.css';
import { liveTransitionAtom, transitionStartAtom } from '../song-transition/transitionCue.ts';
import { TransitionGlow } from '../song-transition/TransitionGlow.tsx';
import { clampSeconds, clockText, endClockText, secondsAt, shownSeconds } from '../seekDraft.ts';
import { choosePlayerBarDisplay, playerBarDisplayAtom } from '../../theme/playerBarDisplay.ts';
import { useSeekGesture } from './useSeekGesture.ts';
import { useService } from '../../kit/useService.ts';
import { reducedMotionAtom } from '../../motion/reducedMotion.ts';
import { PreviewMarker } from './PreviewMarker.tsx';
import { useSeekMotion, type SeekPlayhead } from './useSeekMotion.ts';
import { useSeekPreview, type SeekPreview } from './useSeekPreview.ts';

export interface SeekBarDisplay {
  /** 已播与剩余轨道；放在显示层，命中区与坐标换算仍由进度条维护 */
  readonly track: ReactNode;
  /** 拖动与等待跳转时为操作目标，其余时候为实际进度，单位秒 */
  readonly position: number;
  readonly duration: number;
  readonly fraction: number;
  readonly dragging: boolean;
  readonly preview: SeekPreview | null;
}

/**
 * 比这一首更长的一条时间轴，如被拆成多首的视频章节合起来的整个文件。线上的秒数 = 这一首在线上的起点 + 这一首里的秒数
 */
export interface SeekTimeline {
  /** 换一条线时换值；同一条线上换曲不作废拖动与等待中的跳转 */
  readonly key: string;
  /** 整条线的长度，秒 */
  readonly duration: number;
  /** 这一首在线上的起点，秒；为 null 时这一首不在线上，进度条照常只画这一首 */
  offsetOf(track: Track): number | null;
  /** 跳到线上的某一秒；落在这一首之外时由提供方换曲再跳，跳不过去时 reject */
  seek(seconds: number): Promise<void>;
}

export interface SeekBarProps {
  /** 能点能拖、能用键盘；为假时只显示 */
  readonly interactive: boolean;
  /** 线的粗细，CSS 像素 */
  readonly thickness: number;
  /** 在播到的位置画一个滑块 */
  readonly thumb?: boolean;
  /** 线的左边写播到的时间、右边写总长；拖动中左边跟着拖到的位置 */
  readonly clock?: boolean;
  /** 在这些位置把线断开一小段，单位秒，如章节的起点；有 `timeline` 时是线上的秒数 */
  readonly marks?: readonly number[];
  /** 画一条比这一首更长的时间轴；位置、时长、跳转与读屏的值都按这条线算 */
  readonly timeline?: SeekTimeline;
  /** 时间先不露出来（`clock` 时）：悬停态之外的正在播放条与胶囊。版式不换，线照旧占满 */
  readonly clockHidden?: boolean;
  /**
   * 时间贴着行的外沿（`clock` 时），字号 12、次要色。`sides`：已播在左端、总长在右端，各自靠外；`end`：两个
   * 时间并成「已播 / 总长」写在右端，线从左端直接起。供底部通栏与大档胶囊对齐下面的内容
   */
  readonly clockEdge?: 'sides' | 'end';
  /** 命中区撑满外面给的高度，线在正中（悬停态） */
  readonly fill?: boolean;
  /** 命中区往哪边伸：缺省上下各 8；`down` 往上只留 2（上面紧挨着一行字）；`up` 往下只留 2（下面就是外缘） */
  readonly reach?: 'even' | 'down' | 'up';
  /** 不能 seek 时在线的位置写这句话、不画线，右边不写总长；不给就照旧画一条置灰的线 */
  readonly note?: string;
  /** 挂在最外层：写时间时是时间与线的那一行，否则是线本身 */
  readonly className?: string;
  /** 自定义轨道周围的显示内容，共用同一命中区、操作状态与无障碍值 */
  children?(display: SeekBarDisplay): ReactNode;
  /** 画在 slider 里面，经 Portal 挂出去也一样：要设成不接指针，否则它上面的指针移动会冒回来，当作还停在线上 */
  preview?(target: SeekPreview | null): ReactNode;
  /** 指针停够多久才出预览，毫秒；缺省 50。预览占用别处的位置时调长，指针路过不闪 */
  readonly previewDelay?: number;
  /** 写在 slider 上的属性，宿主用它找键、交接焦点 */
  readonly keyAttributes?: Readonly<Record<string, string>>;
  /**
   * 挂在 slider 的 ref 上：卸下时焦点在里面，就交给同名的件；换形态时新旧两条同时在，焦点跟到新的上
   */
  readonly handOff?: (node: HTMLElement | null) => (() => void) | undefined;
  /** 拖动开始与结束（含放弃） */
  onDragChange?(dragging: boolean): void;
  /** 指针停在线上时，指针处是第几秒、指针的横坐标（CSS 像素）；离开线或拖起来时是 null */
  onHover?(seconds: number | null, clientX: number): void;
  /** 外面另有随这条线展开的内容（如紧凑进度线的寻轨态）开着：焦点在线上时 Esc 一并收起，收起时调 `onDismiss` */
  readonly dismissible?: boolean;
  onDismiss?(): void;
  /** 键盘寻轨的预览开合时告知；预览只随按键出现，停手一会儿或 Esc 收起 */
  onKeyPreview?(open: boolean): void;
}

/**
 * 进度线：轨道取分隔线色，已播的一段取主色；时间与滑块按需画。停止时整条不画
 *
 * 能交互时它是一个 slider：点哪跳哪，按住拖动、松手才 seek，拖动中 Esc 或按下右键放弃（`useSeekGesture`）
 * 键盘 ← / → 各 5 秒，Home 回到开头。宿主说这一首不能 seek（网络流等）时不接指针也不接键，标 `aria-disabled`
 * 拖动状态挂在命中区自己身上
 */
export function SeekBar(props: SeekBarProps) {
  const { interactive, thickness, thumb = false, clock = false, className, handOff } = props;
  const t = useAtomValueRawSync(translateAtom);
  const host = useAtomValueRawSync(playbackAtom);
  const { track, trackGeneration, state, canSeek, resuming } = host;
  const offset = props.timeline && track ? props.timeline.offsetOf(track) : null;
  const timeline = offset === null ? null : (props.timeline ?? null);
  const position = host.position + (offset ?? 0);
  const duration = timeline ? timeline.duration : host.duration;
  const generation = useLineGeneration(timeline?.key ?? null, trackGeneration);
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const { remaining } = useAtomValueRawSync(playerBarDisplayAtom);
  const store = useStore();
  const playback = useService(playbackKey);
  // 命令按 id 登记，同名的会顶替；两套播放栏换形态时新旧两条同时在，各用各的
  const instance = useId();
  const hit = useRef<HTMLDivElement | null>(null);
  // 停止时整条卸下，焦点在它上面就交给播放键
  const attachHit = useCallback(
    (node: HTMLDivElement | null) => {
      hit.current = node;
      const release = handOff?.(node);
      return () => {
        release?.();
        hit.current = null;
      };
    },
    [handOff],
  );
  const enabled = interactive && canSeek && duration > 0;
  const gesture = useSeekGesture({
    enabled,
    duration,
    position,
    generation,
    seek: (seconds) => (timeline ? timeline.seek(seconds) : playback.seek(seconds)),
    onDragChange: (dragging) => {
      if (dragging) props.onHover?.(null, 0);
      props.onDragChange?.(dragging);
    },
  });
  const { draft } = gesture;
  const dragging = draft.phase === 'dragging';
  const shown = shownSeconds(draft, position);
  const positionClock = useService(positionClockKey);
  /**
   * 两拍进度事件之间按时钟推算；拖动、等待跳转与意图缓动照旧走草稿与缓动。在线曲目换地址续播时
   * 时钟会跟着宿主归零再跳回，这期间停在播放服务给的位置
   */
  const fractionAt = (now: number) =>
    duration > 0
      ? clampSeconds(positionClock.position(now) + (offset ?? 0), duration) / duration
      : 0;
  const advancing = state === 'playing' && !resuming && !reduced && draft.phase === 'idle';
  const fraction = advancing
    ? fractionAt(performance.now())
    : duration > 0
      ? Math.min(1, Math.max(0, shown / duration))
      : 0;
  const playhead: SeekPlayhead = {
    active: advancing && duration > 0,
    span: duration * 1000,
    estimate: fractionAt,
  };
  const preview = useSeekPreview(hit, {
    enabled: enabled && (props.preview !== undefined || props.children !== undefined),
    generation,
    duration,
    position: shown,
    dragging,
    descriptionId: `${instance}-lyrics`,
    openMs: props.previewDelay,
    onDismiss: props.onDismiss,
  });
  useSeekMotion(
    hit,
    {
      generation,
      fraction,
      // 时长未知（在线曲目开流前）也算在场：换曲的归零缓动不能等时长到，等到时位置已经是 0
      present: track !== null,
      reduced,
      intent: gesture.intent,
    },
    playhead,
  );

  useCommand({
    id: `player.seek${instance}.cancel`,
    layer: 'gesture',
    keys: [{ key: 'Escape' }],
    early: true,
    enabled: () => hit.current?.hasAttribute('data-dragging') ?? false,
    run: () => void gesture.cancel(),
  });
  // 焦点在线上时 Esc 收起预览与外面随线展开的内容，焦点不动；拖动中的 Esc 归上面那条
  useCommand({
    id: `player.seek${instance}.dismiss`,
    layer: 'widget',
    keys: [{ key: 'Escape' }],
    enabled: () =>
      (preview.target !== null || props.dismissible === true) &&
      document.activeElement === hit.current,
    run: () => preview.escape(),
  });
  // 键盘预览开合时告知外面，只在变化的那一次
  const keyPreview = preview.target?.keyboard === true;
  const toldKeyPreview = useRef(false);
  useEffect(() => {
    if (toldKeyPreview.current === keyPreview) return;
    toldKeyPreview.current = keyPreview;
    props.onKeyPreview?.(keyPreview);
  });
  const seekKey = (key: string) => ({
    id: `player.seek${instance}.${key}`,
    layer: 'widget' as const,
    keys: [{ key }],
    enabled: () => enabled && hit.current !== null && document.activeElement === hit.current,
    run: () => {
      preview.key();
      gesture.seekKey(key);
    },
  });
  useCommand(seekKey('ArrowLeft'));
  useCommand(seekKey('ArrowRight'));
  useCommand(seekKey('Home'));

  const hover = (event: PointerEvent<HTMLDivElement>) => {
    preview.move(event);
    if (!enabled || dragging || !props.onHover) return;
    const box = event.currentTarget.getBoundingClientRect();
    props.onHover(secondsAt(event.clientX, box.left, box.width, duration), event.clientX);
  };

  const transition = useAtomValueRawSync(liveTransitionAtom);
  const start = useAtomValueRawSync(transitionStartAtom);

  if (!track) return null;
  const note = !enabled && props.note ? props.note : null;
  const groove = (
    <div className={styles.groove}>
      <div className={styles.track} style={{ height: thickness }}>
        {start !== null && !timeline && duration > 0 && (
          <div
            className={styles.blend}
            style={{ left: `${(start / duration) * 100}%` }}
            data-transition-start
          />
        )}
        <div className={styles.fill} data-seek-fill data-light="played" />
        {duration > 0 &&
          props.marks?.map((seconds) =>
            seconds > 0 && seconds < duration ? (
              <span
                key={seconds}
                className={styles.mark}
                style={{ left: `${(seconds / duration) * 100}%` }}
                data-seek-mark
              />
            ) : null,
          )}
      </div>
      {transition && !timeline && <TransitionGlow key={transition.opened} cue={transition} />}
    </div>
  );
  // 轨道要裁掉已播那一段的圆角外沿，滑块只好与它并排放在一层定位盒里
  // 没有时长（网络流之类）时不画滑块：它只会钉在最左边
  const line = props.children ? (
    props.children({
      track: groove,
      position: shown,
      duration,
      fraction,
      dragging,
      preview: preview.target,
    })
  ) : note ? (
    <span className={styles.note}>{note}</span>
  ) : duration > 0 ? (
    <div className={styles.rail} data-light-scope>
      {groove}
      {thumb && (
        <div className={styles.follow} data-seek-follow>
          <div className={styles.thumb} data-seek-thumb data-light="thumb" />
        </div>
      )}
      {/* 拖动中手柄就在指针处，不再画竖线 */}
      {props.preview && (
        <PreviewMarker fraction={thumb && dragging ? null : (preview.target?.fraction ?? null)} />
      )}
    </div>
  ) : (
    groove
  );
  const outer = clock ? '' : (className ?? '');
  const bar = interactive ? (
    <div
      ref={attachHit}
      className={`${styles.hit} ${outer}`}
      role="slider"
      tabIndex={enabled ? 0 : -1}
      aria-label={t('player.seek')}
      aria-describedby={preview.target?.keyboard ? preview.target.descriptionId : undefined}
      aria-disabled={!enabled || undefined}
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(shown)}
      aria-valuetext={t('player.seekValue', {
        position: clockText(shown),
        duration: clockText(duration),
      })}
      data-dragging={dragging || undefined}
      data-reach={props.reach}
      {...props.keyAttributes}
      onPointerDownCapture={(event) => {
        // 按下时由脚本聚焦，浏览器可能当作键盘焦点。记下是指针给的，不画焦点框，按键后才画
        event.currentTarget.dataset['pointerFocus'] = '';
        preview.press(event);
      }}
      onPointerDown={gesture.press}
      onKeyDown={(event) => delete event.currentTarget.dataset['pointerFocus']}
      onBlur={(event) => {
        delete event.currentTarget.dataset['pointerFocus'];
        preview.blur();
      }}
      onPointerMove={hover}
      onPointerLeave={() => props.onHover?.(null, 0)}
    >
      {line}
      {props.preview?.(preview.target)}
    </div>
  ) : (
    <div ref={attachHit} className={`${styles.passive} ${outer}`}>
      {line}
    </div>
  );
  if (!clock) return bar;
  // 两边按右端最长时的位数留宽：播到 10:00 这类进位、剩余时间减少位数时都不变宽，线也就不挪位，拖动中按下时量的盒子一直对
  const total = duration > 0 && !note ? endClockText(shown, duration, remaining) : '';
  const widest = total ? endClockText(0, duration, remaining).length : 0;
  const places = Math.max(widest, clockText(shown).length);
  const clockWidth = { minWidth: `${places}ch` };
  // `end` 时已播后面跟着 ` /`，另留 0.6ch，进位时盒子才不变宽
  const positionWidth = props.clockEdge === 'end' ? { minWidth: `${places + 0.6}ch` } : clockWidth;
  return (
    <div
      className={`${styles.timed} ${className ?? ''}`}
      data-fill={props.fill || undefined}
      data-clock-hidden={props.clockHidden || undefined}
      data-clock-edge={props.clockEdge || undefined}
      data-dragging={dragging || undefined}
    >
      {/* 读屏从 slider 的 aria-valuetext 念时间，这两处只给眼睛看。 */}
      <span className={styles.clock} style={positionWidth} aria-hidden data-seek-clock="position">
        {clockText(shown)}
      </span>
      {bar}
      {/* 点按在总长与剩余时间之间切换，与设置的「时长显示」共用一份偏好；只接指针，键盘经设置切换 */}
      <span
        className={styles.clock}
        style={clockWidth}
        aria-hidden
        data-seek-clock="duration"
        data-toggle={total ? true : undefined}
        onClick={total ? () => choosePlayerBarDisplay(store, 'remaining', !remaining) : undefined}
      >
        {total}
      </span>
    </div>
  );
}

/**
 * 拖动、等待跳转与换曲缓动按这个轮次作废。没有外部时间轴时就是曲目的轮次；在一条线上时取上线那一刻的曲目轮次，
 * 线上换曲不变，换线才变
 */
function useLineGeneration(key: string | null, trackGeneration: number): number {
  const [line, setLine] = useState<{ readonly key: string; readonly generation: number } | null>(
    null,
  );
  if (key !== (line?.key ?? null)) {
    const next = key === null ? null : { key, generation: trackGeneration };
    setLine(next);
    return next?.generation ?? trackGeneration;
  }
  return line?.generation ?? trackGeneration;
}
