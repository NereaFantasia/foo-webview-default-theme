import { Button, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import {
  Add16Regular,
  Dismiss16Regular,
  FontDecrease20Regular,
  FontIncrease20Regular,
  LockClosed16Regular,
  LockOpen16Regular,
  MoreHorizontal16Regular,
  Next16Filled,
  Pause16Filled,
  Play16Filled,
  Previous16Filled,
  Subtract16Regular,
} from '@fluentui/react-icons';
import type { PlaybackClock } from 'foo-webview-sdk/bridge';
import { useAtomValueRawSync } from 'jotai/react';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type ReactElement,
  type RefObject,
} from 'react';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { reducedMotionAtom } from '../../motion/reducedMotion.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { focusCuesOf, type FocusCue } from '../focus/focusCues.ts';
import { FocusLyrics } from '../focus/FocusLyrics.tsx';
import type { LyricsClockFace } from '../lyricsDriver.ts';
import { DEFAULT_LYRICS_DISPLAY, lyricsFontStyle } from '../lyricsDisplay.ts';
import { formatOffset } from '../lyricsOffset.ts';
import { prepareLyricsLines } from '../lyricsTiming.ts';
import {
  LYRICS_INSET,
  singleLyricsHeight,
  SINGLE_ROOM,
  SUB_MIN,
  TOOLBAR_HEIGHT,
  WINDOW_EDGE,
  windowSpecOf,
} from './desktopLyricsLayout.ts';
import type {
  DesktopLyricsLabel,
  DesktopLyricsLines,
  DesktopLyricsView,
} from './desktopLyricsLink.ts';
import type { DesktopLyricsPopup, PopupEdge, PopupRect } from './desktopLyricsPopup.ts';
import { DESKTOP_LYRICS_SIZE_STEP, type DesktopLyricsAlign } from './desktopLyricsPrefs.ts';
import styles from './DesktopLyricsWindow.module.css';
import { ScrollLyrics } from './ScrollLyrics.tsx';
import { usePageHover } from './usePageHover.ts';

/** 锁定后鼠标停这么久才露出解锁键，毫秒 */
const REVEAL_MS = 600;
/** 工具栏的加减键每次校正多少，秒 */
const OFFSET_STEP = 0.1;
/** 右键菜单离指针这么远，松开右键时指针不落在菜单上，CSS 像素 */
const MENU_GAP = 2;
/** 按住移动超过这么远才算拖窗，CSS 像素 */
const DRAG_START = 4;
/** 单句没有开底板时，鼠标能碰到的范围比文字四周各大这么多，开底板时底板也铺这么大，CSS 像素 */
const HUG = { x: 22, y: 8 } as const;
/** 工具栏出来时底板至少有多不透明：上面的键与文字都要看得清 */
const ACTIVE_PLATE = 0.8;
/** 未唱的字的不透明度。只用白色时靠深浅区分已唱与未唱，要更淡；用户选过未唱颜色时照原色显示 */
const unsungOpacity = ({ sung, unsung }: Pick<DesktopLyricsView, 'sung' | 'unsung'>): number =>
  unsung ? 1 : sung ? 0.5 : 0.42;
/** 放不下时字号最多缩到多小，CSS 像素 */
const MIN_FONT = 14;
/** 「标题 - 专辑」最多缩到所选字号的几成，再放不下就用省略号 */
const TITLE_SHRINK = 0.6;

// 底板固定是深色，键的图标与状态层取浅色，不随深浅模式换
const useStyles = makeStyles({
  key: {
    minWidth: '32px',
    width: '32px',
    height: '32px',
    padding: '0',
    color: tokens.colorNeutralForeground1,
    ':hover': { color: tokens.colorNeutralForeground1 },
  },
  // 宽度固定，数值变化时两边的键不移动
  offset: {
    minWidth: '52px',
    width: '52px',
    height: '32px',
    padding: '0',
    color: tokens.colorNeutralForeground1,
    fontSize: tokens.fontSizeBase200,
    fontWeight: tokens.fontWeightRegular,
    fontVariantNumeric: 'tabular-nums',
    whiteSpace: 'nowrap',
    ':hover': { color: tokens.colorNeutralForeground1 },
    '&:disabled, &:disabled:hover': { color: tokens.colorNeutralForegroundDisabled },
  },
});

const ALIGN_VARIABLES: Readonly<
  Record<DesktopLyricsAlign, Readonly<Record<`--${string}`, string>>>
> = {
  left: {
    '--focus-text-align': 'start',
    '--focus-items': 'flex-start',
    '--focus-origin': 'var(--focus-inset)',
  },
  center: {},
  right: {
    '--focus-text-align': 'end',
    '--focus-items': 'flex-end',
    '--focus-origin': 'calc(100% - var(--focus-inset))',
  },
};

const EDGES: Readonly<Record<DesktopLyricsView['mode'], readonly PopupEdge[]>> = {
  single: ['left', 'right'],
  multi: ['left', 'right', 'bottom', 'bottomleft', 'bottomright'],
};

type WindowClock = Pick<PlaybackClock, 'state' | 'onChange'> & LyricsClockFace;

function usePlaying(clock: WindowClock): boolean {
  return useSyncExternalStore(
    (notify) => clock.onChange(notify),
    () => clock.state === 'playing',
  );
}

/** 内容相同就沿用上一份：共享状态每推一次都解析出新对象，不能因此重建歌词 */
function useSameValue<T>(value: T): T {
  const [kept, setKept] = useState(value);
  if (JSON.stringify(kept) === JSON.stringify(value)) return kept;
  setKept(value);
  return value;
}

/** 要显示的各句；没有带时间轴的歌词时只有一句「标题 - 专辑」，一直显示。歌词还没送到时为空 */
function useCues(
  view: DesktopLyricsView | null,
  payload: DesktopLyricsLines | null,
): { readonly cues: readonly FocusCue[]; readonly synced: boolean } {
  const source = payload?.lines;
  const process = useSameValue(view?.process);
  const { title = '', album = '', showTranslation = true, showRomanization = false } = view ?? {};
  const pairs = view?.mode === 'single';
  const ready = payload !== null;
  const synced = useMemo(() => {
    const lines = source?.length ? prepareLyricsLines(source) : null;
    const display = { ...DEFAULT_LYRICS_DISPLAY, ...process, showTranslation, showRomanization };
    return lines && focusCuesOf(lines, display, false, pairs);
  }, [source, process, showTranslation, showRomanization, pairs]);
  const fallback = useMemo(
    (): readonly FocusCue[] =>
      ready && title
        ? [
            {
              text: album ? `${title} - ${album}` : title,
              words: [],
              backing: null,
              subs: [],
              foot: '',
              quiet: false,
              start: 0,
              end: Infinity,
            },
          ]
        : [],
    [ready, title, album],
  );
  return { cues: synced ?? fallback, synced: synced !== null };
}

/** 单句此刻的文字有多大，取舞台写在元素上的 `data-focus-box`；没有文字时为 null */
function useTextBox(root: RefObject<HTMLElement | null>, enabled: boolean) {
  const [box, setBox] = useState<{ readonly width: number; readonly height: number } | null>(null);
  useEffect(() => {
    const stage = enabled ? root.current?.querySelector<HTMLElement>('[data-focus-stage]') : null;
    if (!stage) {
      setBox(null);
      return;
    }
    const read = () => {
      const [width, height] = (stage.dataset['focusBox'] ?? '').split(' ').map(Number);
      setBox(width && height ? { width, height } : null);
    };
    read();
    const observer = new MutationObserver(read);
    observer.observe(stage, { attributes: true, attributeFilter: ['data-focus-box'] });
    return () => observer.disconnect();
  }, [root, enabled]);
  return box;
}

/** 底板四边离 `.frame` 内沿多远 */
interface PlateBox {
  readonly top: string;
  readonly right: string;
  readonly bottom: string;
  readonly left: string;
}

const FULL: PlateBox = { top: '0px', right: '0px', bottom: '0px', left: '0px' };

/** 工具栏收起时底板的范围：多行铺满歌词区，单句贴着文字 */
function restBox(
  { mode, align }: Pick<DesktopLyricsView, 'mode' | 'align'>,
  text: { readonly width: number; readonly height: number } | null,
): PlateBox | null {
  const toolbar = TOOLBAR_HEIGHT - WINDOW_EDGE;
  if (mode === 'multi') return { ...FULL, top: `${toolbar}px` };
  if (!text) return null;
  const aside = `${LYRICS_INSET - WINDOW_EDGE - HUG.x}px`;
  const wide = text.width + 2 * HUG.x;
  const rest = `calc(100% - ${wide}px - ${aside})`;
  const half = `max(0px, calc(50% - ${wide / 2}px))`;
  const tall = text.height / 2 + HUG.y;
  return {
    top: `calc(50% + ${toolbar / 2 - tall}px)`,
    bottom: `calc(50% - ${toolbar / 2 + tall}px)`,
    left: align === 'left' ? aside : align === 'right' ? rest : half,
    right: align === 'right' ? aside : align === 'left' ? rest : half,
  };
}

function Key({
  label,
  icon,
  disabled = false,
  onClick,
}: {
  readonly label: string;
  readonly icon: ReactElement;
  readonly disabled?: boolean;
  onClick(event: MouseEvent<HTMLElement>): void;
}) {
  const classes = useStyles();
  const controls = useViewControlStyles();
  return (
    <Tooltip content={label} relationship="label">
      <Button
        appearance="subtle"
        className={mergeClasses(classes.key, controls.icon)}
        icon={icon}
        disabled={disabled}
        onClick={onClick}
      />
    </Tooltip>
  );
}

function Toolbar({
  view,
  popup,
  playing,
  timed,
}: {
  readonly view: DesktopLyricsView;
  readonly popup: DesktopLyricsPopup;
  readonly playing: boolean;
  /** 正显示带时间轴的歌词；没有时不能校正时间 */
  readonly timed: boolean;
}) {
  const classes = useStyles();
  const controls = useViewControlStyles();
  const label = (key: DesktopLyricsLabel) => view.labels[key];
  const resize = (delta: number) => () => popup.send({ type: 'font', delta });
  const shift = (delta: number | null) => () => popup.send({ type: 'offset', delta });
  return (
    <div className={styles.toolbar} role="toolbar" aria-label={view.title}>
      <div className={styles.group}>
        <Key
          label={label('previous')}
          icon={<Previous16Filled />}
          onClick={() => popup.transport('prev')}
        />
        <Key
          label={label(playing ? 'pause' : 'play')}
          icon={playing ? <Pause16Filled /> : <Play16Filled />}
          onClick={() => popup.transport('toggle')}
        />
        <Key
          label={label('next')}
          icon={<Next16Filled />}
          onClick={() => popup.transport('next')}
        />
      </div>
      <div className={`${styles.group} ${styles.timing}`}>
        <Key
          label={label('earlier')}
          icon={<Subtract16Regular />}
          disabled={!timed}
          onClick={shift(-OFFSET_STEP)}
        />
        <Tooltip content={label('resetTime')} relationship="description">
          <Button
            appearance="subtle"
            className={mergeClasses(classes.offset, controls.icon)}
            disabled={!timed}
            onClick={shift(null)}
          >
            {formatOffset(view.offset)}
          </Button>
        </Tooltip>
        <Key
          label={label('later')}
          icon={<Add16Regular />}
          disabled={!timed}
          onClick={shift(OFFSET_STEP)}
        />
      </div>
      <div className={styles.group}>
        <Key
          label={label('smaller')}
          icon={<FontDecrease20Regular />}
          onClick={resize(-DESKTOP_LYRICS_SIZE_STEP)}
        />
        <Key
          label={label('larger')}
          icon={<FontIncrease20Regular />}
          onClick={resize(DESKTOP_LYRICS_SIZE_STEP)}
        />
      </div>
      <div className={styles.group}>
        <Key
          label={label('lock')}
          icon={<LockClosed16Regular />}
          onClick={() => popup.send({ type: 'lock', locked: true })}
        />
        <Key
          label={label('more')}
          icon={<MoreHorizontal16Regular />}
          onClick={({ currentTarget }) => {
            const { left, bottom } = currentTarget.getBoundingClientRect();
            popup.openMenu({ x: left, y: bottom });
          }}
        />
        <Key
          label={label('close')}
          icon={<Dismiss16Regular />}
          onClick={() => popup.send({ type: 'close' })}
        />
      </div>
    </div>
  );
}

/** 按住底板或歌词移动超过 `DRAG_START` 后拖动窗口。返回各指针事件的处理函数，与刚结束的一次按下是不是拖动 */
function useWindowDrag(popup: DesktopLyricsPopup, enabled: boolean) {
  const press = useRef<{ id: number; x: number; y: number } | null>(null);
  const dragging = useRef(false);
  const handlers = useMemo(() => {
    const end = () => {
      press.current = null;
      popup.endDrag();
    };
    return {
      onPointerDown(event: PointerEvent<HTMLElement>) {
        dragging.current = false;
        if (event.button !== 0 || (event.target as Element).closest('button')) return;
        press.current = { id: event.pointerId, x: event.screenX, y: event.screenY };
      },
      onPointerMove(event: PointerEvent<HTMLElement>) {
        const from = press.current;
        if (!from || from.id !== event.pointerId || !(event.buttons & 1)) return;
        const x = event.screenX - from.x;
        const y = event.screenY - from.y;
        if (!dragging.current) {
          if (Math.hypot(x, y) < DRAG_START) return;
          dragging.current = true;
          event.currentTarget.setPointerCapture(event.pointerId);
          popup.beginDrag();
        }
        popup.dragBy(x, y);
      },
      onPointerUp: end,
      onPointerCancel: end,
      onLostPointerCapture: end,
    };
  }, [popup]);
  useEffect(() => {
    if (!enabled) handlers.onPointerCancel();
    return () => handlers.onPointerCancel();
  }, [enabled, handlers]);
  return { handlers, dragged: () => dragging.current };
}

/**
 * 桌面歌词弹窗的整个页面。平时只有文字，开了底板时底板在单句下贴着文字、在多行下铺满歌词区；指针移上来，
 * 底板长到整个窗口，露出工具栏。窗口比看得见的部分大，其余地方全透明，鼠标点得到下面的窗口
 * 锁定后整个窗口鼠标穿透，停 `REVEAL_MS` 在工具栏一行正中露出解锁键，只有它能点
 */
export function DesktopLyricsWindow({
  popup,
  clock,
}: {
  readonly popup: DesktopLyricsPopup;
  readonly clock: WindowClock;
}) {
  const view = useAtomValueRawSync(popup.view);
  const payload = useAtomValueRawSync(popup.lines);
  const hovering = useAtomValueRawSync(popup.hovering);
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const playing = usePlaying(clock);
  const root = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const unlock = useRef<HTMLButtonElement>(null);
  const hover = usePageHover(popup, frame);
  const [reveal, setReveal] = useState(false);
  const locked = view?.locked ?? false;
  const hidden = view?.hidden ?? false;
  const single = view?.mode === 'single';
  const { cues, synced } = useCues(view, payload);
  const text = useTextBox(root, single);
  const free = view !== null && !locked && !hidden;
  const drag = useWindowDrag(popup, free);

  useEffect(() => {
    if (!locked || !hovering || hidden) {
      setReveal(false);
      return undefined;
    }
    const timer = setTimeout(() => setReveal(true), REVEAL_MS);
    return () => clearTimeout(timer);
  }, [locked, hovering, hidden]);

  useLayoutEffect(() => {
    const box = reveal ? unlock.current?.getBoundingClientRect() : undefined;
    const keep: PopupRect | null = box
      ? { x: box.left, y: box.top, width: box.width, height: box.height }
      : null;
    popup.setClickThrough(locked || hidden, keep);
  }, [popup, locked, hidden, reveal]);

  // 锁定、形态与记住的尺寸变了也要重新下发，它们由 `setLayout` 自己从共享状态读
  useEffect(() => {
    if (view) popup.setLayout(windowSpecOf(view));
  }, [popup, view]);

  const fontSize = view?.fontSize ?? 0;
  const maxHeight = view ? singleLyricsHeight(view) : 0;
  const overlay = useMemo(
    () => ({
      fontSize,
      minFont: Math.min(fontSize, Math.max(MIN_FONT, synced ? 0 : fontSize * TITLE_SHRINK)),
      maxHeight,
    }),
    [fontSize, maxHeight, synced],
  );
  const multiMotion = useSameValue(view?.multiMotion);

  if (!view || !multiMotion) return null;
  const { optimize } = view.process;
  const active = (hovering || view.menu) && free;
  const box = active ? FULL : restBox(view, text);
  const style: CSSProperties & Record<`--${string}`, string> = {
    '--toolbar-height': `${TOOLBAR_HEIGHT}px`,
    '--window-edge': `${WINDOW_EDGE}px`,
    '--window-room': `${single ? SINGLE_ROOM : WINDOW_EDGE}px`,
    '--plate-alpha': `${Math.round((active ? Math.max(ACTIVE_PLATE, view.plateOpacity) : view.plateOpacity) * 100)}%`,
    '--focus-inset': `${LYRICS_INSET}px`,
    '--focus-unsung': String(unsungOpacity(view)),
    '--focus-sub': `${view.translationFontSize / view.fontSize}em`,
    '--focus-sub-min': `${SUB_MIN}px`,
    ...ALIGN_VARIABLES[view.align],
    ...(view.tint ? { '--plate-color': view.tint } : {}),
    ...(view.unsung ? { '--focus-color': view.unsung } : {}),
    ...(view.sung && synced ? { '--focus-sung': view.sung } : {}),
    ...(view.glow ? { '--glow': view.glow } : {}),
    ...(view.fontWeight === null ? {} : { '--focus-weight': String(view.fontWeight) }),
    ...lyricsFontStyle(view.font, null),
  };
  return (
    <div
      ref={root}
      className={styles.window}
      style={style}
      data-mode={view.mode}
      data-locked={locked || undefined}
      data-hidden={hidden || undefined}
      data-active={active || undefined}
      data-plate={view.plate || undefined}
      data-untimed={!synced || undefined}
      onPointerEnter={hover.onPointerEnter}
      onPointerLeave={hover.onPointerLeave}
      // 弹窗不接键盘，按下时不让按键拿焦点：WebView 要焦点会引出宿主对不抢焦点窗口的激活与撤销，
      // 其间鼠标的抓取可能被打断，松开到不了页面，这一下就不算点击
      onMouseDown={(event) => event.preventDefault()}
      onContextMenu={(event) => event.preventDefault()}
      {...drag.handlers}
      onPointerDownCapture={(event) => {
        hover.onPointerDown(event);
        // 拖动区里右键的松开被宿主截走，没有 `contextmenu`，所以按下就弹
        if (event.button === 2 && free)
          popup.openMenu({ x: event.clientX + MENU_GAP, y: event.clientY + MENU_GAP });
      }}
      onPointerMoveCapture={hover.onPointerMove}
    >
      <div ref={frame} className={styles.frame}>
        <div
          className={styles.plate}
          style={
            box
              ? {
                  clipPath: `inset(${box.top} ${box.right} ${box.bottom} ${box.left} round var(--borderRadiusXLarge))`,
                }
              : { opacity: 0 }
          }
        />
        <div className={styles.rim} />
        {box && <div className={styles.hit} style={{ ...box }} />}
      </div>
      <div className={styles.lyrics}>
        {single ? (
          <FocusLyrics
            clock={clock}
            active={!hidden}
            cues={cues}
            motion={view.singleMotion}
            reduced={reduced}
            scale={1}
            overlay={overlay}
            offset={view.offset}
            fontFamily=""
            fontWeight={null}
            unsung={unsungOpacity(view)}
            translationSize={view.translationFontSize / view.fontSize}
            speed={1}
            interlude
            advance={optimize.tryAdvanceStartTime}
          />
        ) : (
          <ScrollLyrics
            clock={clock}
            active={!hidden}
            cues={cues}
            fontSize={view.fontSize}
            motion={multiMotion}
            reduced={reduced}
            offset={view.offset}
            advance={optimize.tryAdvanceStartTime}
            overscan={view.process.overscan}
            onSeek={
              free && synced && payload
                ? (seconds) => {
                    if (!drag.dragged()) popup.send({ type: 'seek', id: payload.id, seconds });
                  }
                : undefined
            }
          />
        )}
      </div>
      <div className={styles['toolbar-row']}>
        {locked ? (
          <Tooltip content={view.labels.unlock} relationship="label">
            <button
              ref={unlock}
              type="button"
              className={styles.unlock}
              data-shown={(reveal && !hidden) || undefined}
              onClick={() => popup.send({ type: 'lock', locked: false })}
            >
              <LockOpen16Regular />
            </button>
          </Tooltip>
        ) : (
          <Toolbar view={view} popup={popup} playing={playing} timed={synced} />
        )}
      </div>
      {free &&
        EDGES[view.mode].map((edge) => (
          <div
            key={edge}
            className={styles.edge}
            data-edge={edge}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.stopPropagation();
              hover.onResizeStart();
              popup.startResize(edge);
            }}
          />
        ))}
    </div>
  );
}
