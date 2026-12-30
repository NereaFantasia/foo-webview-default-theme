import {
  mergeClasses,
  Button,
  PopoverTrigger,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { SpeakerBox20Filled } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useState } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { Popover } from '../../motion/Surfaces.tsx';
import { roleVar } from '../../theme/roles.ts';
import { MenuPopoverSurface } from '../../theme/PopoverSurface.tsx';
import { OutputPanel } from './OutputPanel.tsx';
import { playbackConnectedAtom } from '../playerAtoms.ts';
import { PLAYER_KEY_ATTR, PLAYER_SURFACE_ATTR } from '../controls/playerFocus.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { usePlayerKeyStyles } from '../../theme/playerKeyStyles.ts';

const useStyles = makeStyles({
  key: {
    minWidth: '36px',
    width: '36px',
    height: '36px',
    padding: '0',
    color: roleVar('text-secondary'),
  },
  // 音量浮层是同样的宽与内边距
  surface: {
    boxSizing: 'border-box',
    display: 'flex',
    flexDirection: 'column',
    width: '312px',
    padding: tokens.spacingHorizontalXS,
  },
});

export interface OutputDeviceButtonProps {
  /** 底部通栏与大档胶囊里的键：图标放大、颜色提亮（`usePlayerKeyStyles`） */
  readonly large?: boolean;
}

/**
 * 底部通栏的输出设备键（36 见方）：点开是由键朝上长出的浮层，从音源到输出设备逐段写出（`OutputPanel`），右下角对齐这个键；
 * 选一个设备就收起，焦点回到键上。不进历史，Esc 与点别处收起
 */
export function OutputDeviceButton({ large = false }: OutputDeviceButtonProps) {
  const viewControls = useViewControlStyles();
  const t = useAtomValueRawSync(translateAtom);
  const connected = useAtomValueRawSync(playbackConnectedAtom);
  const classes = useStyles();
  const keys = usePlayerKeyStyles();
  const [open, setOpen] = useState(false);
  return (
    <Popover
      open={open}
      onOpenChange={(_, data) => setOpen(data.open)}
      positioning={{ position: 'above', align: 'end', autoSize: 'height' }}
      trapFocus
    >
      <PopoverTrigger disableButtonEnhancement>
        <Tooltip content={t('player.outputDevice')} relationship="label">
          <Button
            appearance="subtle"
            className={mergeClasses(classes.key, large && keys.large, viewControls.icon)}
            icon={<SpeakerBox20Filled />}
            disabled={!connected}
            aria-expanded={open}
            {...{ [PLAYER_KEY_ATTR]: 'output' }}
          />
        </Tooltip>
      </PopoverTrigger>
      <MenuPopoverSurface
        className={classes.surface}
        aria-label={t('player.outputDevice')}
        data-device-list
        {...{ [PLAYER_SURFACE_ATTR]: 'output' }}
      >
        <OutputPanel volume onPicked={() => setOpen(false)} />
      </MenuPopoverSurface>
    </Popover>
  );
}
