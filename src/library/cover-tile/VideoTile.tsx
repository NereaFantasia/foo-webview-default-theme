import { Button, mergeClasses } from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import {
  MoreHorizontal20Regular,
  Play12Regular,
  SlideMultiple16Regular,
  Stack16Regular,
} from '@fluentui/react-icons';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { useAtomValueRawSync } from 'jotai/react';
import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { FadeImage } from '../../kit/FadeImage.tsx';
import { TruncatedText } from '../../kit/TruncatedText.tsx';
import { shotAt, VideoShot } from '../../playback/VideoShot.tsx';
import type { MusicVideoShots } from '../../server/musicVideo.ts';
import type { TablePoint } from '../../table/tableItems.ts';
import type { CoverGridShape } from './CoverGrid.tsx';
import { useSettledHover } from './useHoverAfterScroll.ts';
import styles from './VideoTile.module.css';

/**
 * 视频网格规范：画面 16:9，目标宽度 288。文字区是「8 留白、两行标题 40、2、上传者 16、2、次数与时间 16」，
 * 与 `VideoTile.module.css` 的行高与间距对应
 */
export const VIDEO_GRID_SHAPE: CoverGridShape = {
  size: 288,
  ratio: 9 / 16,
  gap: 16,
  textHeight: 84,
  lineHeight: 16,
};

/** 鼠标在画面上停这么久才去取缩略图，毫秒；扫过一排卡时一张也不取 */
const SCRUB_DELAY_MS = 300;

/** 悬停预览：`load` 取缩略图，`seconds` 是视频时长 */
export interface VideoScrub {
  readonly load: () => Promise<MusicVideoShots | null>;
  readonly seconds: number;
}

/**
 * 鼠标停在画面上满 `SCRUB_DELAY_MS` 才取缩略图，之后按鼠标横向位置答那一处占全长的比例；
 * 移开时答 null。只认鼠标，触摸与笔不预览
 */
function useScrub(scrub: VideoScrub | undefined) {
  const [shots, setShots] = useState<MusicVideoShots | null>(null);
  const [fraction, setFraction] = useState<number | null>(null);
  const inside = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const place = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setFraction(
      box.width > 0 ? Math.min(Math.max((event.clientX - box.left) / box.width, 0), 1) : 0,
    );
  };
  return {
    shots: fraction === null ? null : shots,
    fraction,
    handlers: scrub
      ? {
          onPointerEnter(event: PointerEvent<HTMLElement>) {
            if (event.pointerType !== 'mouse') return;
            inside.current = true;
            place(event);
            if (shots) return;
            clearTimeout(timer.current);
            timer.current = setTimeout(() => {
              scrub.load().then(
                (found) => {
                  if (inside.current) setShots(found);
                },
                () => {},
              );
            }, SCRUB_DELAY_MS);
          },
          onPointerMove(event: PointerEvent<HTMLElement>) {
            if (event.pointerType === 'mouse' && inside.current) place(event);
          },
          onPointerLeave() {
            inside.current = false;
            clearTimeout(timer.current);
            setFraction(null);
          },
        }
      : {},
  };
}

function menuAt(event: MouseEvent, onMenu: (at: TablePoint) => void) {
  event.preventDefault();
  onMenu({ x: event.clientX, y: event.clientY });
}

/**
 * 视频图块：16:9 画面，右下角时长、左下角分 P 数；下方上传者头像在左，标题两行、上传者、次数与时间各一行。
 * 画面加载完再淡入；悬停时文字区右上出「更多」。点画面或文字等同 `onOpen`。标题与上传者被截断时悬停出全文。
 * 给了 `scrub` 时，鼠标停在画面上会把封面换成鼠标横向位置那一处的缩略图，底边画进度，移开换回封面
 */
export function VideoTile({
  art,
  title,
  duration,
  parts,
  avatar,
  byline,
  plays,
  when,
  dataset,
  scrub,
  onOpen,
  onMenu,
  onSeries,
  onDragStart,
}: {
  readonly art: string | null;
  readonly title: string;
  /** 画面右下角的时长；没有时不画 */
  readonly duration: string;
  /** 分 P 数，大于 1 时画在左下角 */
  readonly parts: number | null;
  /** 上传者头像；没有时省掉头像一列 */
  readonly avatar: string | null;
  readonly byline: string;
  /** 播放次数，如「369.6万次播放」；没有时不画 */
  readonly plays: string | null;
  /** 发布时间，如「去年」；没有时不画 */
  readonly when: string | null;
  readonly dataset?: Readonly<Record<`data-${string}`, string | true | undefined>>;
  readonly scrub?: VideoScrub;
  onOpen(): void;
  onMenu(at: TablePoint): void;
  /** 视频属于合集时给：次数那一行末尾出「合集」标记，点它打开合集 */
  onSeries?: () => void;
  onDragStart(event: DragEvent<HTMLElement>): void;
}) {
  const controls = useViewControlStyles();
  const t = useAtomValueRawSync(translateAtom);
  const [failed, setFailed] = useState<string | null>(null);
  const shown = art && art !== failed ? art : null;
  const preview = useScrub(scrub);
  const { hovered, hoverProps } = useSettledHover();
  const tile =
    preview.shots && preview.fraction !== null && scrub
      ? shotAt(preview.shots, preview.fraction * scrub.seconds)
      : null;
  return (
    <div
      className={styles.tile}
      draggable
      onDragStart={onDragStart}
      data-hovered={hovered || undefined}
      {...hoverProps}
      {...dataset}
    >
      <div className={styles.frame} {...preview.handlers}>
        <button
          type="button"
          className={styles.face}
          data-press-menu
          aria-label={title}
          onClick={onOpen}
          onContextMenu={(event) => menuAt(event, onMenu)}
        >
          {shown && (
            <FadeImage
              className={styles.image}
              src={shown}
              alt=""
              loading="lazy"
              draggable={false}
              onError={() => setFailed(shown)}
            />
          )}
          {tile && preview.fraction !== null && (
            <>
              <VideoShot className={styles.shot} tile={tile} />
              <span className={styles.scrub} style={{ width: `${preview.fraction * 100}%` }} />
            </>
          )}
        </button>
        {parts !== null && parts > 1 && (
          <span className={styles.parts} aria-hidden>
            <SlideMultiple16Regular />
            {t('online.video.parts', { count: parts })}
          </span>
        )}
        {duration && (
          <span className={styles.duration} aria-hidden>
            {duration}
          </span>
        )}
      </div>
      <div
        className={styles.info}
        data-avatar={avatar ? true : undefined}
        onClick={onOpen}
        onContextMenu={(event) => menuAt(event, onMenu)}
      >
        {avatar && (
          <FadeImage
            className={styles.avatar}
            src={avatar}
            alt=""
            loading="lazy"
            draggable={false}
          />
        )}
        <span className={styles.lines}>
          <TruncatedText text={title} lines={2} className={styles.title} />
          <TruncatedText text={byline} className={styles.byline} />
          <span className={styles.meta}>
            {plays && (
              <span className={styles.plays}>
                <Play12Regular className={styles.playsIcon} />
                {plays}
              </span>
            )}
            {when && <span>{when}</span>}
            {onSeries && (
              <Tooltip content={t('online.video.openSeries')} relationship="label">
                <button
                  type="button"
                  className={styles.series}
                  data-press="off"
                  onClick={(event) => {
                    event.stopPropagation();
                    onSeries();
                  }}
                >
                  <Stack16Regular className={styles.seriesIcon} />
                  {t('online.video.series')}
                </button>
              </Tooltip>
            )}
          </span>
        </span>
        <Tooltip content={t('common.more')} relationship="label">
          <Button
            appearance="subtle"
            size="small"
            className={mergeClasses(controls.icon, styles.more)}
            icon={<MoreHorizontal20Regular />}
            onClick={(event) => {
              event.stopPropagation();
              const box = event.currentTarget.getBoundingClientRect();
              onMenu({ x: box.left, y: box.bottom });
            }}
          />
        </Tooltip>
      </div>
    </div>
  );
}
