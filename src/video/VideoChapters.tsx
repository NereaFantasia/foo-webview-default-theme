import {
  Button,
  MenuGroup,
  MenuGroupHeader,
  MenuItem,
  MenuItemRadio,
  MenuList,
  MenuTrigger,
  makeStyles,
  mergeClasses,
  tokens,
  Tooltip as PreviewPanel,
} from '@fluentui/react-components';
import { Tooltip } from '../kit/Tooltip.tsx';
import { TextNumberListLtr16Regular, TextNumberListLtr20Regular } from '@fluentui/react-icons';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { translateAtom } from '../i18n/locale.ts';
import { MenuSurface } from '../theme/MenuSurface.tsx';
import { Menu } from '../motion/Surfaces.tsx';
import type { Translate } from '../i18n/translate.ts';
import type { SeekBarProps, SeekTimeline } from '../playback/seek/SeekBar.tsx';
import type { SeekPreview } from '../playback/seek/useSeekPreview.ts';
import { clockText } from '../playback/seekDraft.ts';
import { useCapsuleBarStyles } from '../theme/capsuleMaterial.ts';
import { isMvTrack } from '../server/musicObjects.ts';
import { VideoShot } from '../playback/VideoShot.tsx';
import { PREVIEW_FRAME_WIDTH, type FramePreview, type PreviewFrame } from './useFramePreview.ts';
import type { VideoBindings } from './videoContext.ts';
import { fileOf, type VideoChapter } from './videoService.ts';
import type { OsdMessage } from './VideoOsd.tsx';

/** 在本章开头这么多秒之内按上一章才去上一章，之后回到本章开头 */
const RESTART_SECONDS = 3;
/** 跳到章节起点后宿主报的位置可能差一点点，差这么多秒以内仍算已到这一章 */
const START_SLACK = 0.25;
/** 连按快进快退时，上一下的目标在这么久（毫秒）之内仍作下一下的起点 */
const STEP_CHAIN_MS = 1000;

export interface VideoChapters {
  readonly list: readonly VideoChapter[];
  /** 章节取自置顶评论时为评论作者的名字，章节菜单里注明出处 */
  readonly author: string | null;
  /** 所在章节的下标；没有章节时为 -1 */
  readonly current: number;
  /** 进度条上的章节断口，悬停时的预览帧与章节名；章节拆成子曲目时另给整个文件的时间轴 */
  readonly seek: Pick<SeekBarProps, 'marks' | 'preview' | 'timeline'>;
  /** 进度条所画时间轴上的位置与长度，秒：章节拆成子曲目时是整个文件，否则是这一首 */
  readonly position: number;
  readonly duration: number;
  /** 在进度条所画的时间轴上跳转；落在别的章时换到那一章，换不过去出按键提示 */
  seekTo(seconds: number): void;
  /** 相对跳转；连按时从上一下的目标接着算 */
  seekBy(seconds: number): void;
  go(index: number): void;
  /** 上一章、下一章，去到的章节出按键提示；到头时不动 */
  step(direction: -1 | 1): void;
}

const NO_CHAPTERS: readonly VideoChapter[] = [];

function chapterAt(list: readonly VideoChapter[], seconds: number): number {
  let found = list.length > 0 ? 0 : -1;
  list.forEach((chapter, index) => {
    if (chapter.start <= seconds + START_SLACK) found = index;
  });
  return found;
}

function chapterName(list: readonly VideoChapter[], index: number, t: Translate): string {
  return list[index]?.title || t('video.chapterNumber', { n: index + 1 });
}

/** `frames` 给出时，进度条悬停的提示里带那一处的画面 */
export function useVideoChapters(
  bindings: VideoBindings,
  notify: (message: OsdMessage) => void,
  frames: FramePreview | null = null,
): VideoChapters {
  const state = useAtomValueRawSync(bindings.service.state);
  const playback = useAtomValueRawSync(bindings.playback);
  const chain = useRef<{ readonly target: number; readonly at: number } | null>(null);
  const list = state.status === 'ready' ? state.chapters : NO_CHAPTERS;
  const split = state.playingChapter !== null && list.length > 0;
  const current = state.playingChapter ?? chapterAt(list, playback.position);
  const position = (split ? (list[current]?.start ?? 0) : 0) + playback.position;
  const duration = split
    ? Math.max(...list.map((chapter) => chapter.end ?? chapter.start))
    : playback.duration;
  const file = state.path;

  async function seekFile(seconds: number): Promise<boolean> {
    const ok = await bindings.service.seekFile(seconds);
    if (!ok) notify({ key: 'video.chapterMissing' });
    return ok;
  }

  function seekTo(seconds: number): void {
    if (!split) return bindings.seekTo(seconds);
    const target = Math.min(Math.max(seconds, 0), duration);
    chain.current = { target, at: Date.now() };
    void seekFile(target);
  }

  // 只随章节、预览帧与时间轴变：视频页把它交给全局播放栏，播放进度走动时不该让播放栏跟着重画
  const { service } = bindings;
  const offset = state.timelineOffset;
  const showTime = state.online?.platform === 'am' && isMvTrack(state.online);
  const seek = useMemo((): VideoChapters['seek'] => {
    if (list.length === 0 && !frames && !showTime) return {};
    const timeline: SeekTimeline | undefined =
      split && file !== null
        ? {
            key: file,
            duration,
            offsetOf: (track) =>
              fileOf(track) === file
                ? (list.find((chapter) => chapter.subsong === track.subsong)?.start ?? null)
                : null,
            seek: async (seconds) => {
              if (await service.seekFile(seconds)) return;
              notify({ key: 'video.chapterMissing' });
              throw new Error('chapter not reachable');
            },
          }
        : undefined;
    return {
      marks: list.map((chapter) => chapter.start),
      preview: (target) => (
        <TimePreview target={target} list={list} frames={frames} offset={split ? 0 : offset} />
      ),
      timeline,
    };
  }, [list, frames, split, file, duration, offset, service, notify, showTime]);

  return {
    list,
    author: state.status === 'ready' ? state.chapterAuthor : null,
    current,
    seek,
    position,
    duration,
    seekTo,
    seekBy(seconds) {
      if (!split) return bindings.seekBy(seconds);
      const last = chain.current;
      seekTo((last && Date.now() - last.at < STEP_CHAIN_MS ? last.target : position) + seconds);
    },
    go(index) {
      const chapter = list[index];
      if (chapter) seekTo(chapter.start);
    },
    step(direction) {
      if (current < 0) return;
      const into = position - (list[current]?.start ?? 0);
      const target =
        direction > 0 ? current + 1 : into > RESTART_SECONDS ? current : Math.max(0, current - 1);
      const chapter = list[target];
      if (!chapter) return;
      seekTo(chapter.start);
      notify(
        chapter.title
          ? { key: 'video.osdChapter', params: { n: target + 1, title: chapter.title } }
          : { key: 'video.chapterNumber', params: { n: target + 1 } },
      );
    },
  };
}

const useStyles = makeStyles({
  content: { pointerEvents: 'none', textAlign: 'center' },
  // 底是视频页控制条的条栏亚克力：去掉提示框自己的实底与投影，圆角取卡片圆角。强制颜色时画一圈系统色细线保住轮廓
  surface: {
    filter: 'none',
    borderRadius: `var(--radius-card, ${tokens.borderRadiusXLarge})`,
    '@media (forced-colors: active)': {
      border: `${tokens.strokeWidthThin} solid CanvasText`,
    },
  },
  // 带画面时四周留同样的窄边，画面撑满宽度，圆角减去这道边，与提示框同心
  framed: {
    paddingTop: tokens.spacingVerticalXS,
    paddingRight: tokens.spacingHorizontalXS,
    paddingBottom: tokens.spacingVerticalXS,
    paddingLeft: tokens.spacingHorizontalXS,
  },
  frame: {
    display: 'block',
    width: `${PREVIEW_FRAME_WIDTH}px`,
    marginBottom: tokens.spacingVerticalXS,
    borderRadius: `max(0px, var(--radius-card, ${tokens.borderRadiusXLarge}) - ${tokens.spacingHorizontalXS})`,
    overflow: 'hidden',
    backgroundColor: tokens.colorNeutralBackground3,
  },
  // 第一帧到之前按 16:9 占位，提示框不随画面到来变大
  placeholder: { aspectRatio: '16 / 9' },
  time: {
    fontWeight: tokens.fontWeightSemibold,
    fontVariantNumeric: 'tabular-nums',
  },
  name: {
    maxWidth: `${PREVIEW_FRAME_WIDTH}px`,
    marginInline: 'auto',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    color: tokens.colorNeutralForeground2,
  },
  hidden: {
    position: 'absolute',
    width: '1px',
    height: '1px',
    overflow: 'hidden',
    clipPath: 'inset(50%)',
  },
});

/**
 * 悬停或用键盘移动进度时，在线的上方显示那一处的画面、时间与章节名。
 * `offset` 把进度条的秒换到容器的时间轴上
 */
function TimePreview({
  target,
  list,
  frames,
  offset,
}: {
  readonly target: SeekPreview | null;
  readonly list: readonly VideoChapter[];
  readonly frames: FramePreview | null;
  readonly offset: number;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const classes = useStyles();
  const bar = useCapsuleBarStyles();
  const [frame, setFrame] = useState<{
    readonly frames: FramePreview;
    readonly frame: PreviewFrame | null;
    readonly time: number;
  } | null>(null);
  const actual = target ? target.seconds + offset : null;
  const seconds = actual === null ? null : (frames?.timeAt?.(actual) ?? actual);
  useEffect(() => {
    if (!frames || seconds === null) return;
    const request = new AbortController();
    const show = (found: PreviewFrame | null) => {
      if (!request.signal.aborted) setFrame({ frames, time: seconds, frame: found });
    };
    frames.frameAt(seconds, request.signal).then(show, () => show(null));
    return () => request.abort();
  }, [frames, seconds]);
  const name =
    target && list.length > 0 ? chapterName(list, chapterAt(list, target.seconds), t) : '';
  // 大幅拖动时，旧关键帧不能配上新时间。平台拼图与本地预览仍在下一帧到达前保留画面
  const current =
    frame && frame.frames === frames && (!frames?.timeAt || frame.time === seconds) ? frame : null;
  const shown = current?.frame;
  const framed = frames !== null && current?.frame !== null;
  return (
    <>
      <PreviewPanel
        relationship="inaccessible"
        visible={target !== null}
        // 显示着的 Tooltip 先接走 Esc，转给进度条收起预览
        onVisibleChange={(_, data) => {
          if (data.documentKeyboardEvent) target?.dismiss();
        }}
        positioning={{ position: 'above', target: target?.anchor, offset: 8 }}
        content={{
          className: mergeClasses(
            classes.content,
            bar.bar,
            classes.surface,
            framed && classes.framed,
          ),
          children: (
            <>
              {framed &&
                (!shown ? (
                  <div className={mergeClasses(classes.frame, classes.placeholder)} />
                ) : 'url' in shown ? (
                  <img className={classes.frame} src={shown.url} alt="" />
                ) : (
                  <VideoShot className={classes.frame} tile={shown.tile} />
                ))}
              <div className={classes.time}>{target ? clockText(target.seconds) : ''}</div>
              {name && <div className={classes.name}>{name}</div>}
            </>
          ),
        }}
      >
        <span className={classes.hidden} aria-hidden />
      </PreviewPanel>
      <span className={classes.hidden} id={target?.descriptionId}>
        {name}
      </span>
    </>
  );
}

function ChapterMenu({
  chapters,
  children,
}: {
  readonly chapters: VideoChapters;
  readonly children: ReactElement;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const { list, author, current } = chapters;
  const items = list.map((chapter, index) => (
    <MenuItemRadio
      key={index}
      name="chapter"
      value={String(index)}
      subText={clockText(chapter.start)}
      onClick={() => chapters.go(index)}
    >
      {chapterName(list, index, t)}
    </MenuItemRadio>
  ));
  return (
    <Menu checkedValues={{ chapter: current < 0 ? [] : [String(current)] }}>
      <MenuTrigger disableButtonEnhancement>{children}</MenuTrigger>
      <MenuSurface>
        <MenuList>
          {author === null ? (
            items
          ) : (
            <MenuGroup>
              <MenuGroupHeader>{t('video.chaptersFrom', { name: author })}</MenuGroupHeader>
              {items}
            </MenuGroup>
          )}
        </MenuList>
      </MenuSurface>
    </Menu>
  );
}

/** 控制条上的「章节」键；没有章节时不渲染 */
export function ChapterButton({ chapters }: { readonly chapters: VideoChapters }) {
  const t = useAtomValueRawSync(translateAtom);
  const controls = useViewControlStyles();
  if (chapters.list.length === 0) return null;
  return (
    <ChapterMenu chapters={chapters}>
      <Tooltip content={t('video.chapters')} relationship="label">
        <Button
          appearance="subtle"
          className={controls.icon}
          icon={<TextNumberListLtr20Regular />}
          aria-label={t('video.chapters')}
        />
      </Tooltip>
    </ChapterMenu>
  );
}

/** 「视频选项」与画面右键菜单里的「章节」子菜单；没有章节时不渲染 */
export function ChapterSubmenu({ chapters }: { readonly chapters: VideoChapters }) {
  const t = useAtomValueRawSync(translateAtom);
  if (chapters.list.length === 0) return null;
  return (
    <ChapterMenu chapters={chapters}>
      <MenuItem icon={<TextNumberListLtr16Regular />}>{t('video.chapters')}</MenuItem>
    </ChapterMenu>
  );
}
