import { Pause16Filled, Play16Filled } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import type { ButtonHTMLAttributes } from 'react';
import { translateAtom } from '../i18n/locale.ts';
import { KeySpinner } from '../kit/KeySpinner.tsx';
import { useService } from '../kit/useService.ts';
import { playbackKey } from '../playback/playbackContract.ts';
import { useOpening } from './useOpening.ts';

export interface TrackPlayKeyProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'onClick' | 'onDoubleClick' | 'onMouseDown' | 'aria-label' | 'tabIndex' | 'type'
> {
  /** 这一首与正在播放的关系：不是它、是它但暂停着、是它且正在出声 */
  readonly playing: 'none' | 'paused' | 'active';
  /** 在线曲目的 `onlineKey`：点播后等它打开时，键上转圈并一直露出 */
  readonly opens?: string | null | undefined;
  /** 从这一首起播；正在播放的那一首不调用它，键改为暂停或继续 */
  onPlay(): void;
  /** 单击不传给行：点键只播放，不选中、不打开这一行 */
  readonly stopClick?: boolean;
}

/** 播放键的名称、图标与单击动作，序号格里的键与封面上的键共用。连点两次只算一次 */
export function useTrackPlayKey(
  playing: TrackPlayKeyProps['playing'],
  onPlay: () => void,
  opens?: TrackPlayKeyProps['opens'],
) {
  const t = useAtomValueRawSync(translateAtom);
  const playback = useService(playbackKey);
  const opening = useOpening(opens);
  const label =
    playing === 'none'
      ? 'album.play'
      : playing === 'active'
        ? 'album.tilePause'
        : 'album.tileResume';
  return {
    label: t(label),
    opening,
    icon: opening ? <KeySpinner /> : playing === 'active' ? <Pause16Filled /> : <Play16Filled />,
    run(clicks: number) {
      if (clicks >= 2 || opening) return;
      if (playing === 'none') onPlay();
      else void playback.playOrPause();
    },
  };
}

/**
 * 曲目行里的播放键，何时露出由行的样式管
 *
 * 键不进 Tab 次序，按下时也不拿焦点，列表的键盘导航不中断；连点两次也不触发行的双击起播
 */
export function TrackPlayKey({ playing, onPlay, opens, stopClick, ...rest }: TrackPlayKeyProps) {
  const key = useTrackPlayKey(playing, onPlay, opens);
  return (
    <button
      {...rest}
      type="button"
      tabIndex={-1}
      aria-label={key.label}
      aria-busy={key.opening || undefined}
      data-opening={key.opening || undefined}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        if (stopClick) event.stopPropagation();
        key.run(event.detail);
      }}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      {key.icon}
    </button>
  );
}
