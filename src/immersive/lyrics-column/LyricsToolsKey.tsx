import { Button, mergeClasses } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import type { Ref } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { LyricsSignalIcon } from '../../lyrics/LyricsSignalIcon.tsx';
import { PLAYER_KEY_ATTR } from '../../playback/controls/playerFocus.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { usePlayerKeyStyles } from '../../theme/playerKeyStyles.ts';
import { LyricsToolsIcon } from './LyricsToolsIcon.tsx';

/** 播放栏里打开歌词面板的键，放在 `LyricsMenu` 的触发位里：触发位注入的事件与属性随其余属性透传 */
export function LyricsToolsKey({
  ref,
  open,
  ...trigger
}: {
  readonly ref?: Ref<HTMLButtonElement>;
  readonly open: boolean;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const controls = useViewControlStyles();
  const keys = usePlayerKeyStyles();
  return (
    <Tooltip content={t('lyrics.tools')} relationship="label">
      <Button
        ref={ref}
        appearance="subtle"
        className={mergeClasses(keys.large, controls.icon)}
        icon={
          <LyricsSignalIcon>
            <LyricsToolsIcon filled={open} />
          </LyricsSignalIcon>
        }
        aria-expanded={open}
        {...trigger}
        {...{ [PLAYER_KEY_ATTR]: 'lyricsTools' }}
      />
    </Tooltip>
  );
}
