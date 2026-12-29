import {
  DialogSurface,
  Popover,
  makeStyles,
  mergeClasses,
  tokens,
  type PositioningProps,
} from '@fluentui/react-components';
import { ChevronDown16Regular, ChevronUp16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { translateAtom } from '../i18n/locale.ts';
import { useHoverPanel } from '../kit/useHoverPanel.ts';
import { Dialog } from '../motion/Surfaces.tsx';
import type { MusicTrack } from '../server/musicObjects.ts';
import type { MusicVideoSeries } from '../server/musicVideo.ts';
import { WindowTheme } from '../theme/MenuSurface.tsx';
import { useMenuStyles } from '../theme/menuStyles.ts';
import { PopoverSurface, usePanelSurfaceStyles } from '../theme/PopoverSurface.tsx';
import { SCROLLBAR_STYLES } from '../theme/scrollbarStyles.ts';
import { hasVideoInfo, VideoInfoCard, type VideoInfoModel } from './VideoInfo.tsx';
import styles from './VideoTitle.module.css';

/** 悬停标题多久打开信息卡、指针离开标题与卡多久关上，毫秒 */
export const TITLE_OPEN_MS = 400;
export const TITLE_CLOSE_MS = 300;

/** 信息卡的宽度取标题键的宽，不窄于下限、不宽于上限，CSS 像素 */
const CARD_MIN_WIDTH = 480;
const CARD_MAX_WIDTH = 560;
/** 信息卡离窗口右缘与下缘的留白，CSS 像素 */
const CARD_EDGE = 12;

const useStyles = makeStyles({
  surface: {
    ...SCROLLBAR_STYLES,
    boxSizing: 'border-box',
    display: 'flex',
    flexDirection: 'column',
    gap: tokens.spacingVerticalM,
    overflowY: 'auto',
  },
  // 模态卡画成与悬停预览同一种面板：圆角、阴影与内边距照 PopoverSurface，位置在打开后按标题文字写上
  modal: {
    inset: 'auto',
    margin: 0,
    maxWidth: 'none',
    padding: tokens.spacingHorizontalL,
    borderRadius: tokens.borderRadiusMedium,
    boxShadow: 'none',
    filter: `drop-shadow(0 0 2px ${tokens.colorNeutralShadowAmbient}) drop-shadow(0 8px 16px ${tokens.colorNeutralShadowKey})`,
  },
});

/** 打开那一刻量出的版式：卡的尺寸、标题的字体，以及标题文字在键里与在窗口里的位置 */
interface Layout {
  readonly width: number;
  readonly maxHeight: number;
  readonly font: string;
  readonly textX: number;
  readonly textY: number;
  readonly textLeft: number;
  readonly textTop: number;
}

function measure(button: HTMLButtonElement | null): Layout | null {
  const text = button?.firstElementChild;
  if (!button || !text) return null;
  const box = button.getBoundingClientRect();
  const inner = text.getBoundingClientRect();
  return {
    width: Math.min(
      Math.max(box.width, CARD_MIN_WIDTH),
      CARD_MAX_WIDTH,
      window.innerWidth - box.left - CARD_EDGE,
    ),
    maxHeight: window.innerHeight - box.top - CARD_EDGE,
    font: getComputedStyle(text).font,
    textX: inner.left - box.left,
    textY: inner.top - box.top,
    textLeft: inner.left,
    textTop: inner.top,
  };
}

/**
 * 视频页的标题：有标题以外的信息时是一个键，右侧的箭头示意能展开。悬停一会儿弹出预览卡，指针移进卡里不关；
 * 点标题或按 Enter、空格打开模态卡：背后盖一层遮罩，焦点困在卡里，按 Esc、点遮罩或再点标题关上，焦点回到标题
 *
 * 两种卡都盖在标题上原地展开：卡的第一块是完整标题，文字与页头里的同位置、同字体，超长时换行
 */
export function VideoTitle({
  title,
  model,
  duration,
  onSeek,
  onPlaySong,
  onPlaySeries,
  active,
}: {
  /** 视频页在前台。离开时开着的卡当即关上，不随换页的动画移动 */
  readonly active: boolean;
  readonly title: string;
  readonly model: VideoInfoModel | null;
  readonly duration: number;
  readonly onSeek: (seconds: number) => void;
  readonly onPlaySong: (track: MusicTrack) => Promise<boolean>;
  readonly onPlaySeries: (series: MusicVideoSeries) => Promise<boolean>;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const classes = useStyles();
  const panelSurface = usePanelSurfaceStyles();
  const menu = useMenuStyles();
  const id = useId();
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState(false);
  const [modal, setModal] = useState(false);
  const [layout, setLayout] = useState<Layout | null>(null);
  const [wasActive, setWasActive] = useState(active);
  if (wasActive !== active) {
    setWasActive(active);
    if (!active) {
      setPreview(false);
      setModal(false);
    }
  }
  const informed = model !== null && hasVideoInfo(model);
  const openModal = () => {
    setLayout(measure(button));
    setPreview(false);
    setModal(true);
    // 对话框关上时把焦点还给打开前的那个元素；从预览卡里打开时那里的键随卡卸掉，先把焦点交给标题
    button?.focus({ preventScroll: true });
  };
  const hover = useHoverPanel({
    enabled: active && informed && !modal,
    open: preview,
    trigger: `[data-video-title="${id}"]`,
    panel,
    openMs: TITLE_OPEN_MS,
    closeMs: TITLE_CLOSE_MS,
    onOpen: () => {
      setLayout(measure(button));
      setPreview(true);
    },
    onClose: () => setPreview(false),
  });
  // 模态卡里标题文字的位置要等卡画出来才量得到，画出之前写上，让它与页头里的文字重合
  useLayoutEffect(() => {
    const surface = dialog.current;
    const text = surface?.querySelector<HTMLElement>('[data-video-title-text]');
    if (!modal || !surface || !text || !layout) return;
    surface.style.left = `${layout.textLeft - text.offsetLeft - surface.clientLeft}px`;
    surface.style.top = `${layout.textTop - text.offsetTop - surface.clientTop}px`;
  }, [modal, layout]);
  if (!informed || !model) return <span className={styles.text}>{title}</span>;
  // 预览卡同理，每次重新定位时现量
  const positioning: PositioningProps = {
    target: button,
    position: 'below',
    align: 'start',
    pinned: true,
    offset: ({ targetRect }) => {
      const card = panel.current;
      const text = card?.querySelector<HTMLElement>('[data-video-title-text]');
      const x = card && text ? text.offsetLeft + card.clientLeft : 0;
      const y = card && text ? text.offsetTop + card.clientTop : 0;
      return {
        mainAxis: (layout?.textY ?? 0) - y - targetRect.height,
        crossAxis: (layout?.textX ?? 0) - x,
      };
    },
  };
  const body = (onTitle: () => void) => (
    <>
      <button
        type="button"
        className={styles.expanded}
        style={{ font: layout?.font }}
        aria-expanded
        onClick={onTitle}
      >
        <span data-video-title-text>{title}</span>
        <span className={styles.chevronLine}>
          <ChevronUp16Regular className={styles.chevron} />
        </span>
      </button>
      <VideoInfoCard
        model={model}
        duration={duration}
        onSeek={onSeek}
        onPlaySong={onPlaySong}
        onPlaySeries={onPlaySeries}
      />
    </>
  );
  const size = { width: layout?.width, maxHeight: layout?.maxHeight };
  return (
    <>
      <button
        ref={setButton}
        type="button"
        className={styles.button}
        data-video-title={id}
        aria-haspopup="dialog"
        aria-expanded={preview || modal}
        onClick={() => (modal ? setModal(false) : openModal())}
      >
        <span className={styles.text}>{title}</span>
        {preview || modal ? (
          <ChevronUp16Regular className={styles.chevron} />
        ) : (
          <ChevronDown16Regular className={styles.chevron} />
        )}
      </button>
      {/* 悬停弹出的卡不拿焦点：焦点在卡里时，指针离开也不关 */}
      <Popover
        open={preview}
        unstable_disableAutoFocus
        positioning={positioning}
        onOpenChange={(_, data) => {
          if (!data.open) setPreview(false);
        }}
      >
        <PopoverSurface
          {...hover}
          ref={panel}
          aria-label={t('videoInfo.region')}
          data-video-info
          className={mergeClasses(classes.surface, styles.card)}
          style={size}
        >
          {body(openModal)}
        </PopoverSurface>
      </Popover>
      <WindowTheme>
        <Dialog
          open={modal}
          inertTrapFocus
          onOpenChange={(_, data) => {
            if (!data.open) setModal(false);
          }}
        >
          <DialogSurface
            ref={dialog}
            aria-label={t('videoInfo.region')}
            data-video-info
            backdrop={{
              className: styles.backdrop,
              // 按下遮罩不把焦点移出卡：对话框只在焦点还在卡里时把它还给标题
              onMouseDown: (event) => event.preventDefault(),
            }}
            className={mergeClasses(
              panelSurface.surface,
              menu.typography,
              classes.surface,
              classes.modal,
              styles.card,
            )}
            style={size}
          >
            {body(() => setModal(false))}
          </DialogSurface>
        </Dialog>
      </WindowTheme>
    </>
  );
}
