import type { PlayerBarSize } from '../../../theme/playerBarStyle.ts';
import { NowPlayingDisplay } from '../../../playback/now-playing/NowPlayingDisplay.tsx';
import { PlayerBarLight } from '../../../playback/beat-light/BeatLight.tsx';
import { ScrubSeek } from '../ScrubSeek.tsx';
import { NowPlayingEntry } from './NowPlayingEntry.tsx';

/** 各档的封面边长，CSS 像素；与显示屏齐高 */
const COVER: Readonly<Record<PlayerBarSize, number>> = { large: 56, medium: 52, small: 44 };

/** 中档不画进度线时（旁边另有独立进度条）显示屏只高到容下两行文字，封面与显示屏齐高 */
const SLIM_COVER = 48;

export interface NowPlayingLcdProps {
  /** 档位：大 640 × 56、中 540 × 52、小 420 × 44 */
  readonly size?: PlayerBarSize;
  /** 宽度由外面的列定，不取档位的固定宽度 */
  readonly fill?: boolean;
  /** 嵌在胶囊这类自带底的栏里 */
  readonly nested?: boolean;
  /** 取主题色（标题栏与底栏用；胶囊里的由胶囊根给） */
  readonly tinted?: boolean;
  /** 画贴底的进度线与悬停寻轨态；旁边另有独立进度条时不画。垫在文字下的光不受它影响 */
  readonly progress?: boolean;
}

/**
 * 主窗的正在播放条（缺省中档，宽窗标题栏正中）：显示屏（`NowPlayingDisplay`）左端是封面（按下进沉浸视图），
 * 文字下垫着随拍亮起的光，贴底是可拖动的进度线，悬停时进入划动寻轨态（`ScrubSeek`），封面以外的内容模糊淡化。
 * 停止时封面显示占位图标、不画进度线；换曲时封面配合文字擦除（`NowPlayingCover`）
 */
export function NowPlayingLcd({
  size = 'medium',
  fill = false,
  nested = false,
  tinted = false,
  progress = true,
}: NowPlayingLcdProps) {
  const slim = !progress && size === 'medium';
  return (
    <NowPlayingDisplay
      linkTitle
      size={size}
      fill={fill}
      nested={nested}
      tinted={tinted}
      cover={<NowPlayingEntry size={slim ? SLIM_COVER : COVER[size]} shape="lcd" />}
      underlay={<PlayerBarLight />}
      seek={progress ? (report) => <ScrubSeek form="lcd" onScrubChange={report} /> : undefined}
    />
  );
}
