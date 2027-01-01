import { Button, mergeClasses } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { useState } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { NavKeyTray, useNavKeyStyles } from '../../kit/NavKeyTray.tsx';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { LyricsSignalIcon } from '../../lyrics/LyricsSignalIcon.tsx';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import styles from './LyricsCornerKey.module.css';
import { LyricsMenu } from './LyricsMenu.tsx';
import { LyricsToolsIcon } from './LyricsToolsIcon.tsx';

/** 视图右下角的圆键，点开是歌词面板。外观同右上角的键，随控制层静止一起淡出 */
export function LyricsCornerKey({ active }: { readonly active: boolean }) {
  const t = useAtomValueRawSync(translateAtom);
  const controls = useViewControlStyles();
  const keys = useNavKeyStyles();
  const [open, setOpen] = useState(false);
  const [tray, setTray] = useState<HTMLDivElement | null>(null);
  return (
    <div className={styles.corner} data-lyrics-corner data-open={open || undefined}>
      <NavKeyTray round ref={setTray}>
        <LyricsMenu active={active} target={tray} open={open} onOpenChange={setOpen}>
          <Tooltip content={t('lyrics.tools')} relationship="label">
            <Button
              appearance="subtle"
              shape="circular"
              className={mergeClasses(controls.icon, keys.round)}
              icon={
                <LyricsSignalIcon>
                  <LyricsToolsIcon />
                </LyricsSignalIcon>
              }
            />
          </Tooltip>
        </LyricsMenu>
      </NavKeyTray>
    </div>
  );
}
