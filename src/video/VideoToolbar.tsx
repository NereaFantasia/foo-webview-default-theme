import { MenuDivider, mergeClasses, useTooltipVisibility } from '@fluentui/react-components';
import {
  ArrowExpand20Regular,
  FullScreenMaximize20Regular,
  ReOrderDotsHorizontal16Regular,
  ReOrderDotsVertical16Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { translateAtom } from '../i18n/locale.ts';
import { keyHint } from '../nav/commandRegistry.ts';
import { FULLSCREEN_KEYS } from '../nav/fullscreenCommand.ts';
import { useCommand } from '../nav/useCommand.ts';
import { VIDEO_KEYS } from '../nav/videoKeys.ts';
import { useCapsuleBarStyles } from '../theme/capsuleMaterial.ts';
import { ChapterButton } from './VideoChapters.tsx';
import { FitButton, Key, MoreMenu, type VideoControlsProps } from './VideoControls.tsx';
import { QualityButton, QualitySubmenu } from './VideoQuality.tsx';
import { StatsItem } from './VideoStats.tsx';
import { SyncSubmenu } from './VideoSync.tsx';
import { FrameItems, TimeToolItems } from './VideoTools.tsx';
import { SubtitleButton } from './subtitles/SubtitleMenu.tsx';
import {
  DEFAULT_TOOLBAR_PLACE,
  TOOLBAR_STEP,
  handleAt,
  moveHandle,
  placeToPoint,
  type Point,
  type Size,
  type ToolbarPlace,
} from './toolbarPlacement.ts';
import styles from './VideoToolbar.module.css';

/** 画面与工具条此刻的尺寸，以及手柄中心离工具条起头那一端的距离 */
interface Measured {
  readonly area: Size;
  readonly horizontal: Size;
  readonly handle: number;
}

const ARROWS: Readonly<Record<string, Point>> = {
  ArrowLeft: { left: -TOOLBAR_STEP, top: 0 },
  ArrowRight: { left: TOOLBAR_STEP, top: 0 },
  ArrowUp: { left: 0, top: -TOOLBAR_STEP },
  ArrowDown: { left: 0, top: TOOLBAR_STEP },
};

/** 用键盘挪动后多久内压住提示，毫秒 */
const KEY_QUIET_MS = 1000;

const same = (a: Measured | null, b: Measured) =>
  a !== null &&
  a.handle === b.handle &&
  a.area.width === b.area.width &&
  a.area.height === b.area.height &&
  a.horizontal.width === b.horizontal.width &&
  a.horizontal.height === b.horizontal.height;

/**
 * 内嵌时画面上的工具条：只有视频专有的工具，播放控制在全局播放栏里。
 * 按住左端（竖排时顶端）的手柄拖到画面里任意处，不进悬浮胶囊盖住的那一截；靠边吸附，吸在左右两侧时竖排
 * （`toolbarPlacement.ts`）。手柄可聚焦，方向键挪动，Home 与双击回到缺省位置。位置由使用方持有并记住
 *
 * 照 Windows 的做法，按下手柄与用键盘挪动时收起工具条上的提示，挪动中不再弹出；松手后指针移到别的元素上才恢复，
 * 停在松手处的那个键不弹。工具条随闲置藏起时，开着的提示一起收起
 */
export function VideoToolbar({
  bindings,
  chapters,
  tools,
  sync,
  stats,
  available,
  fit,
  onFit,
  onExpand,
  onFullscreen,
  place,
  onPlace,
  hidden,
}: VideoControlsProps & {
  readonly place: ToolbarPlace;
  /** 工具条随闲置藏起了 */
  readonly hidden: boolean;
  /** 位置变了；\`done\` 为真时是拖完、键盘挪完或复位，可以记下 */
  readonly onPlace: (place: ToolbarPlace, done: boolean) => void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const playback = useAtomValueRawSync(bindings.playback);
  const surface = useCapsuleBarStyles();
  const area = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState<Measured | null>(null);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ readonly id: number; readonly dx: number; readonly dy: number } | null>(
    null,
  );
  // 拖动中最近一次算出的位置：指针事件比渲染快，接着算与松手时记下都用它
  const latest = useRef(place);
  const tooltips = useTooltipVisibility();
  // 压住提示时，`under` 是松手处或键盘挪动时的那个元素，指针移到它以外才放开；拖动中为 null
  const quiet = useRef<{ under: Element | null } | null>(null);
  const frame = useRef(0);
  const settle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hush = (under: Element | null) => {
    tooltips.visibleTooltip?.hide();
    if (quiet.current) {
      quiet.current.under = under;
      return;
    }
    quiet.current = { under };
    // 提示弹出要等一会儿、还要淡入：每帧收起一次，压住期间看不到
    const tick = () => {
      if (!quiet.current) return;
      tooltips.visibleTooltip?.hide();
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  };
  const unhush = () => {
    quiet.current = null;
    cancelAnimationFrame(frame.current);
    clearTimeout(settle.current);
  };
  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
      clearTimeout(settle.current);
    },
    [],
  );
  useEffect(() => {
    if (hidden) tooltips.visibleTooltip?.hide();
  }, [hidden, tooltips]);

  useLayoutEffect(() => {
    const zone = area.current;
    const strip = bar.current;
    const grip = handle.current;
    if (!zone || !strip || !grip) return;
    const measure = () => {
      const vertical = strip.hasAttribute('data-vertical');
      const width = strip.offsetWidth;
      const height = strip.offsetHeight;
      const next: Measured = {
        area: { width: zone.clientWidth, height: zone.clientHeight },
        horizontal: vertical ? { width: height, height: width } : { width, height },
        handle: vertical
          ? grip.offsetTop + grip.offsetHeight / 2
          : grip.offsetLeft + grip.offsetWidth / 2,
      };
      setMeasured((last) => (same(last, next) ? last : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(zone);
    observer.observe(strip);
    return () => observer.disconnect();
  }, []);

  const move = (anchor: Point, done: boolean) => {
    if (!measured) return;
    const next = moveHandle(
      latest.current,
      anchor,
      measured.area,
      measured.horizontal,
      measured.handle,
    );
    latest.current = next;
    onPlace(next, done);
  };
  const reset = () => {
    latest.current = DEFAULT_TOOLBAR_PLACE;
    onPlace(DEFAULT_TOOLBAR_PLACE, true);
  };
  const drop = (event: { readonly clientX: number; readonly clientY: number }) => {
    if (!drag.current) return;
    drag.current = null;
    setDragging(false);
    // 松手处在工具条外时没有会弹提示的键，当即放开
    const under = document.elementFromPoint(event.clientX, event.clientY);
    if (under && bar.current?.contains(under)) hush(under);
    else unhush();
    onPlace(latest.current, true);
  };
  useCommand({
    id: 'video.toolbar.move',
    layer: 'widget',
    keys: [...Object.keys(ARROWS).map((key) => ({ key })), { key: 'Home' }],
    enabled: () => handle.current !== null && document.activeElement === handle.current,
    run: (input) => {
      const delta = input && ARROWS[input.key];
      if (!delta) return reset();
      if (!measured) return;
      latest.current = place;
      // 挪动后画面不动的指针可能落到别的键上：挪完一会儿内都压住提示
      hush(handle.current);
      clearTimeout(settle.current);
      settle.current = setTimeout(unhush, KEY_QUIET_MS);
      const at = handleAt(place, measured.area, measured.horizontal, measured.handle);
      move({ left: at.left + delta.left, top: at.top + delta.top }, true);
    },
  });

  const point = measured && placeToPoint(place, measured.area, measured.horizontal);
  return (
    <div ref={area} className={styles.area}>
      <div
        ref={bar}
        className={mergeClasses(styles.bar, surface.bar, surface.edge)}
        style={point ? { left: point.left, top: point.top } : { visibility: 'hidden' }}
        data-video-controls
        data-embedded
        data-vertical={place.vertical || undefined}
        onPointerOver={(event) => {
          const held = quiet.current;
          if (
            held &&
            !drag.current &&
            !(event.target instanceof Node && held.under?.contains(event.target))
          )
            unhush();
        }}
        onPointerLeave={() => {
          if (quiet.current && !drag.current) unhush();
        }}
      >
        <div
          ref={handle}
          role="button"
          tabIndex={0}
          className={styles.handle}
          aria-label={t('video.moveToolbar')}
          aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Home"
          data-video-toolbar-handle
          data-dragging={dragging || undefined}
          onPointerDown={(event) => {
            if (event.button !== 0 || !measured) return;
            const grip = event.currentTarget.getBoundingClientRect();
            drag.current = {
              id: event.pointerId,
              dx: event.clientX - (grip.left + grip.width / 2),
              dy: event.clientY - (grip.top + grip.height / 2),
            };
            latest.current = place;
            hush(null);
            event.currentTarget.setPointerCapture(event.pointerId);
            setDragging(true);
          }}
          onPointerMove={(event) => {
            const held = drag.current;
            const zone = area.current?.getBoundingClientRect();
            if (!held || held.id !== event.pointerId || !zone) return;
            move(
              {
                left: event.clientX - held.dx - zone.left,
                top: event.clientY - held.dy - zone.top,
              },
              false,
            );
          }}
          onPointerUp={drop}
          onPointerCancel={drop}
          onLostPointerCapture={drop}
          onDoubleClick={reset}
        >
          {place.vertical ? <ReOrderDotsHorizontal16Regular /> : <ReOrderDotsVertical16Regular />}
        </div>
        <FitButton fit={fit} onFit={onFit} disabled={!available} />
        {bindings.audioStream}
        <SubtitleButton subtitles={bindings.subtitles} />
        <ChapterButton chapters={chapters} />
        <QualityButton service={bindings.service} disabled={!available} vertical={place.vertical} />
        <MoreMenu stats={stats}>
          <TimeToolItems tools={tools} available={available} canSeek={playback.canSeek} />
          <MenuDivider />
          <QualitySubmenu service={bindings.service} disabled={!available} />
          <SyncSubmenu sync={sync} disabled={!available} />
          <StatsItem />
          <FrameItems tools={tools} available={available} />
        </MoreMenu>
        <Key
          label={t('video.expand')}
          keys={keyHint(VIDEO_KEYS.window)}
          icon={<ArrowExpand20Regular />}
          onClick={onExpand}
          disabled={!available}
        />
        <Key
          label={t('video.fullscreen')}
          keys={keyHint(FULLSCREEN_KEYS)}
          icon={<FullScreenMaximize20Regular />}
          onClick={onFullscreen}
          disabled={!available}
        />
      </div>
    </div>
  );
}
