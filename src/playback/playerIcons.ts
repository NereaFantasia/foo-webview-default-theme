import {
  ArrowRepeat116Regular,
  ArrowRepeatAll16Regular,
  ArrowRight16Regular,
  ArrowShuffle16Regular,
  FolderOpen16Regular,
  MusicNote216Regular,
  Speaker116Regular,
  Speaker120Filled,
  Speaker120Regular,
  Speaker124Regular,
  Speaker216Regular,
  Speaker220Filled,
  Speaker220Regular,
  Speaker224Regular,
  SpeakerMute16Regular,
  SpeakerMute20Filled,
  SpeakerMute20Regular,
  SpeakerMute24Regular,
  type FluentIcon,
} from '@fluentui/react-icons';
import { AlbumIcon16 } from '../kit/albumIcons.ts';
import type { OrderName } from './playbackOrder.ts';
import type { VolumeLevel } from './volume/volumeControl.ts';

/** 输出面板与浮层里的静音图标，16px；随音量档与静音变 */
export const VOLUME_ICONS: Readonly<Record<VolumeLevel, FluentIcon>> = {
  muted: SpeakerMute16Regular,
  low: Speaker116Regular,
  high: Speaker216Regular,
};

/** 播放栏的音量与静音图标，20px，实心；各种位置的播放栏与迷你播放器共用 */
export const VOLUME_ICONS_BAR: Readonly<Record<VolumeLevel, FluentIcon>> = {
  muted: SpeakerMute20Filled,
  low: Speaker120Filled,
  high: Speaker220Filled,
};

/** 视频窗口的音量与静音图标，20px */
export const VOLUME_ICONS_LARGE: Readonly<Record<VolumeLevel, FluentIcon>> = {
  muted: SpeakerMute20Regular,
  low: Speaker120Regular,
  high: Speaker220Regular,
};

/** 沉浸视图里的音量与静音图标，24px；随音量档与静音变 */
export const VOLUME_ICONS_XLARGE: Readonly<Record<VolumeLevel, FluentIcon>> = {
  muted: SpeakerMute24Regular,
  low: Speaker124Regular,
  high: Speaker224Regular,
};

/** 迷你播放器菜单里播放顺序各项的图标，16 像素 */
export const ORDER_KEY_ICONS: Readonly<Record<OrderName, FluentIcon>> = {
  default: ArrowRight16Regular,
  'repeat-playlist': ArrowRepeatAll16Regular,
  'repeat-track': ArrowRepeat116Regular,
  random: ArrowShuffle16Regular,
  'shuffle-tracks': MusicNote216Regular,
  'shuffle-albums': AlbumIcon16,
  'shuffle-folders': FolderOpen16Regular,
};
