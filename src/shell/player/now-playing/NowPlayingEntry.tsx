import { Tooltip } from '../../../kit/Tooltip.tsx';
import { ArrowExpand20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../../../i18n/locale.ts';
import { NowPlayingCover, type NowPlayingCoverProps } from './NowPlayingCover.tsx';
import styles from './NowPlayingEntry.module.css';
import { PLAYER_KEY_ATTR } from '../../../playback/controls/playerFocus.ts';
import { useOpenNowPlaying } from './useOpenNowPlaying.ts';

export interface NowPlayingEntryProps extends NowPlayingCoverProps {
  /** 悬停时出文字提示，缺省出；封面悬停另有反应的地方不出，名字仍给读屏 */
  readonly tip?: boolean;
}

/**
 * 播放栏里的封面，按下进沉浸视图。三种播放栏各档宽度都有它，窄窗收掉别的键时入口还在
 * 悬停与键盘聚焦时封面压暗一层、正中出展开图标；没连上宿主时置灰，不出悬停层
 */
export function NowPlayingEntry({ size, shape, tip = true }: NowPlayingEntryProps) {
  const t = useAtomValueRawSync(translateAtom);
  const open = useOpenNowPlaying();
  const label = t('player.immersive');
  const entry = (
    <button
      type="button"
      className={styles.entry}
      data-shape={shape}
      disabled={!open}
      onClick={open ?? undefined}
      // 有提示时名字由它给，这里连空的 `aria-label` 都不能传，否则会把它盖掉
      {...(!tip && { 'aria-label': label })}
      {...{ [PLAYER_KEY_ATTR]: 'cover' }}
    >
      <NowPlayingCover size={size} shape={shape} />
      <span className={styles.hint} aria-hidden>
        <ArrowExpand20Regular />
      </span>
    </button>
  );
  if (!tip) return entry;
  return (
    <Tooltip content={label} relationship="label">
      {entry}
    </Tooltip>
  );
}
