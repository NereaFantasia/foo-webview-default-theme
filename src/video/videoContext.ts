import { createContext, type ReactNode } from 'react';
import type { Atom } from 'jotai/vanilla';
import type { SeekBarProps } from '../playback/seek/SeekBar.tsx';
import type { MusicTrack } from '../server/musicObjects.ts';
import type { MusicVideoSeries } from '../server/musicVideo.ts';
import type { SubtitlesService } from './subtitles/subtitles.ts';
import type { VideoService } from './videoService.ts';

export interface VideoPlayback {
  readonly connected: boolean;
  readonly playing: boolean;
  readonly canSeek: boolean;
  readonly position: number;
  readonly duration: number;
  readonly title: string;
  readonly cover: string | null;
  /** 正在播的文件的本地路径；在线曲目等没有本地文件时为 null */
  readonly file: string | null;
  /** 宿主每打开一次曲目加一，含在原位重开同一首（切换音频流）与单曲循环 */
  readonly opened: number;
  /** 宿主在原位重开同一首（切换音频流）、页面按住进度期间为 true */
  readonly resuming: boolean;
  /** 宿主报播放中、声音却没在走时为 true，如在线曲目起播或跳转后等数据 */
  readonly stalled: boolean;
  /** 音量条的位置，0–100，按用户选的刻度换算，与播放栏的音量一致 */
  readonly volume: number;
  readonly muted: boolean;
}

export interface VideoBindings {
  readonly service: VideoService;
  readonly playback: Atom<VideoPlayback>;
  /** 进度条；章节的断口与悬停时的章节名由视频页传入 */
  seekBar(decor: Pick<SeekBarProps, 'marks' | 'preview'>): ReactNode;
  readonly volume: ReactNode;
  readonly captions: ReactNode;
  /** 选音频流的键与「视频选项」里的子菜单；文件少于两路音频流时都不渲染 */
  readonly audioStream: ReactNode;
  readonly audioStreamItem: ReactNode;
  /** 字幕：字幕键与子菜单、画面上的字幕层、C 键与读取失败的提示都用它 */
  readonly subtitles: SubtitlesService;
  readonly expanded: boolean;
  expand(value: boolean): void;
  toggle(): void;
  previous(): void;
  next(): void;
  /** 相对位置跳转；连按时从上一次要去的位置接着算 */
  seekBy(seconds: number): void;
  seekTo(seconds: number): void;
  stepVolume(up: boolean): void;
  toggleMute(): void;
  /** 打开正在播的文件所在的目录；没打开成功时答 false */
  reveal(): Promise<boolean>;
  /** 去文件夹页只看视频；正在播的文件在库里就落在它所在的目录 */
  browse(): void;
  /** 放一首在线曲目，如 MV 对应的歌曲；没能起播时答 false */
  playSong(track: MusicTrack): Promise<boolean>;
  /** 把专用列表换成整个合集，正在放的这一集接着放、不从头重放；没能换成时答 false */
  playSeries(series: MusicVideoSeries): Promise<boolean>;
  open(): void;
  close(): void;
}

export const VideoContext = createContext<VideoBindings | null>(null);
