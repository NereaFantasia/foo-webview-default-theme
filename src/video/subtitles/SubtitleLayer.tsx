import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useRef, type CSSProperties, type Ref, type RefObject } from 'react';
import { fontStyleOf } from '../../kit/variableFont.ts';
import { quoteFont } from '../../theme/fontStack.ts';
import { VideoTheme } from '../VideoTheme.tsx';
import type { SubtitlesService } from './subtitles.ts';
import { subtitleStyleAtom, type SubtitleStyle } from './subtitleStyle.ts';
import styles from './SubtitleLayer.module.css';

/** 每个 `<video>` 一条文本轨：浏览器不提供删除文本轨的接口，换字幕时只换轨上的条目 */
const tracks = new WeakMap<HTMLVideoElement, TextTrack>();

function trackOf(video: HTMLVideoElement): TextTrack {
  let track = tracks.get(video);
  if (!track) {
    track = video.addTextTrack('subtitles');
    tracks.set(video, track);
  }
  // 浏览器只计时、派发 cuechange，不画；文字画在下面这一层，样式与位置由页面定
  track.mode = 'hidden';
  return track;
}

function clear(track: TextTrack): void {
  for (const cue of Array.from(track.cues ?? [])) track.removeCue(cue);
}

/** 选了字体时排在界面字体前面，缺字时由界面字体补 */
const fontFamilyOf = (family: string) =>
  family ? `${quoteFont(family)}, var(--fontFamilyBase)` : 'var(--fontFamilyBase)';

/**
 * 按字幕样式画字幕的一层：盖满定位父元素，字号按它的高度缩放。视频页往 `linesRef` 里填正在显示的条目，
 * `raised`、`toolbarEdge`、`expanded` 见 `SubtitleLayer`。设置页的预览给 `sample`，字号不设下限，
 * 与画面高度的比例同视频页
 */
export function SubtitleFrame({
  style,
  linesRef,
  sample,
  raised = false,
  toolbarEdge = null,
  expanded = false,
}: {
  readonly style: SubtitleStyle;
  readonly linesRef?: Ref<HTMLDivElement>;
  readonly sample?: readonly string[];
  readonly raised?: boolean;
  readonly toolbarEdge?: 'top' | 'bottom' | null;
  readonly expanded?: boolean;
}) {
  const scale: CSSProperties & { '--subtitle-scale': number } = {
    '--subtitle-scale': style.size / 100,
  };
  return (
    <VideoTheme>
      <div
        className={styles.root}
        style={scale}
        data-position={style.position}
        data-effect={style.effect}
        data-background={style.background}
        data-raised={raised || undefined}
        data-toolbar={toolbarEdge ?? undefined}
        data-expanded={expanded || undefined}
        data-sample={sample ? true : undefined}
      >
        <div
          ref={linesRef}
          className={styles.lines}
          style={{
            ...fontStyleOf(style.font, style.weight, fontFamilyOf),
            color: style.color || undefined,
          }}
        >
          {sample?.map((text) => (
            <span key={text} className={styles.cue}>
              {text}
            </span>
          ))}
        </div>
      </div>
    </VideoTheme>
  );
}

/**
 * 画面上的字幕。条目挂在 `<video>` 的隐藏文本轨上，由画面时钟决定哪几条在显示。`raised` 时画面上的控件出现：
 * 全窗口时底部的字幕移到控制条上方、顶部的给标题条让位；内嵌时让开悬浮胶囊，并让开工具条贴着的那条边（`toolbarEdge`）
 */
export function SubtitleLayer({
  video,
  subtitles,
  raised,
  toolbarEdge,
  expanded,
}: {
  readonly video: RefObject<HTMLVideoElement | null>;
  readonly subtitles: SubtitlesService;
  readonly raised: boolean;
  readonly toolbarEdge: 'top' | 'bottom' | null;
  readonly expanded: boolean;
}) {
  const { cues, offset } = useAtomValueRawSync(subtitles.state);
  const style = useAtomValueRawSync(subtitleStyleAtom);
  const lines = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = video.current;
    const box = lines.current;
    if (!element || !box || cues.length === 0) return;
    const track = trackOf(element);
    clear(track);
    for (const cue of cues) {
      const end = cue.end + offset;
      if (end > 0) track.addCue(new VTTCue(Math.max(0, cue.start + offset), end, cue.text));
    }
    const paint = () => {
      const active = Array.from(track.activeCues ?? []).flatMap((cue) =>
        cue instanceof VTTCue ? [cue] : [],
      );
      box.replaceChildren(
        ...active.map((cue) => {
          const line = document.createElement('span');
          line.className = styles.cue ?? '';
          line.append(cue.getCueAsHTML());
          return line;
        }),
      );
    };
    paint();
    track.addEventListener('cuechange', paint);
    return () => {
      track.removeEventListener('cuechange', paint);
      clear(track);
      box.replaceChildren();
    };
  }, [video, cues, offset]);
  return (
    <SubtitleFrame
      style={style}
      linesRef={lines}
      raised={raised}
      toolbarEdge={toolbarEdge}
      expanded={expanded}
    />
  );
}
