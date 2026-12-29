import type { CommandRegistry, KeyChord } from '../nav/commandRegistry.ts';
import { focusKeepsKey } from '../nav/keyFocus.ts';
import type { PlaybackService } from './playbackContract.ts';

/** 播放 / 暂停的按法。快捷键一览也取这一份 */
export const PLAY_PAUSE_KEYS: readonly KeyChord[] = [{ key: ' ' }];

/**
 * 登记空格播放 / 暂停的全局命令，返回注销函数。拿着焦点的元素自己用空格时、按住空格自动重复时不认领；
 * 视频页在更高层登记的空格先于它，层里没有认领的空格才落到这里
 */
export function registerPlayPauseCommand(
  commands: CommandRegistry,
  playback: Pick<PlaybackService, 'playOrPause'>,
): () => void {
  return commands.register({
    id: 'playback.playPause',
    layer: 'global',
    keys: PLAY_PAUSE_KEYS,
    enabled: (input) => {
      const focused = document.activeElement;
      return input?.repeat !== true && !(focused && focusKeepsKey(focused, ' '));
    },
    run: () => void playback.playOrPause(),
  });
}
