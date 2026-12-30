import {
  Button,
  PopoverTrigger,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { useAtomValueRawSync } from 'jotai/react';
import { useState } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { Popover } from '../../motion/Surfaces.tsx';
import { roleVar } from '../../theme/roles.ts';
import { MenuPopoverSurface } from '../../theme/PopoverSurface.tsx';
import { PLAYER_KEY_ATTR, PLAYER_SURFACE_ATTR } from '../controls/playerFocus.ts';
import { VOLUME_ICONS_BAR, VOLUME_ICONS_LARGE } from '../playerIcons.ts';
import { useVolumeControl } from './useVolumeControl.ts';
import { useVolumePreview, VOLUME_TIP_DELAY_MS } from './useVolumePreview.ts';
import { VolumeFlyout } from './VolumeFlyout.tsx';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { usePlayerKeyStyles } from '../../theme/playerKeyStyles.ts';
import { useSuppressibleTip } from '../../kit/useSuppressibleTip.ts';

const useStyles = makeStyles({
  key: {
    minWidth: '28px',
    width: '28px',
    height: '36px',
    padding: '0',
    color: roleVar('text-secondary'),
  },
  // 底部通栏里的键 36 见方
  roomy: { minWidth: '36px', width: '36px' },
  // 实心的喇叭画满 16 高，比旁边的图标高，收小一成后观感才相同；`large` 的图标另外放大一成，两者抵消
  solid: { '& .fui-Button__icon': { scale: '0.9' } },
  solidLarge: { '& .fui-Button__icon': { scale: '1' } },
  // 设备键的浮层是同样的宽与内边距。上方空间不够时浮层按可用高度收，先缩设备列表
  surface: {
    boxSizing: 'border-box',
    display: 'flex',
    flexDirection: 'column',
    width: '312px',
    padding: tokens.spacingHorizontalXS,
  },
});

export interface CapsuleVolumeProps {
  /** 放在底部通栏里：命中区改为 36 见方 */
  readonly roomy?: boolean;
  /** 放在底部通栏与大档胶囊里：36 见方，图标放大、颜色提亮（`usePlayerKeyStyles`） */
  readonly large?: boolean;
  /** 放在标题栏里：浮层朝下开、左缘对齐这个键。缺省朝上开、右缘对齐 */
  readonly below?: boolean;
  /** 图标用线框，视频窗口用；播放栏的键是实心 */
  readonly outline?: boolean;
}

/**
 * 放不下常驻音量滑条时的音量键（胶囊里、标题栏的播放控制组后面、窄窗的底部通栏里）：图标随音量档与静音变，
 * 悬停提示写音量数值（0–100），滚轮直接调音量、提示跟着预览调到的值（`useVolumePreview`），中键点按切换静音；
 * 点开是音量浮层（`VolumeFlyout`，缺省朝上、右缘对齐这个键，标题栏里朝下、左缘对齐），焦点进到浮层里。
 * 浮层不进历史，Esc 与点别处收起（Fluent 的 Popover 自己处理），焦点回到这个键
 */
export function CapsuleVolume({
  roomy = false,
  large = false,
  below = false,
  outline = false,
}: CapsuleVolumeProps) {
  const viewControls = useViewControlStyles();
  const t = useAtomValueRawSync(translateAtom);
  const classes = useStyles();
  const keys = usePlayerKeyStyles();
  const control = useVolumeControl();
  const { preview, show } = useVolumePreview();
  const [open, setOpen] = useState(false);
  const tip = useSuppressibleTip(open);
  const Icon = (outline ? VOLUME_ICONS_LARGE : VOLUME_ICONS_BAR)[control.level];
  return (
    <Popover
      open={open}
      onOpenChange={(_, data) => setOpen(data.open)}
      positioning={
        below
          ? { position: 'below', align: 'start', autoSize: 'height' }
          : { position: 'above', align: 'end', autoSize: 'height' }
      }
      trapFocus
    >
      <PopoverTrigger disableButtonEnhancement>
        {/* 提示只写音量数值，名字另由 aria-label 给；浮层开着时不出，它里面就有数值。 */}
        <Tooltip
          content={String(preview ?? Math.round(control.position))}
          relationship="inaccessible"
          showDelay={VOLUME_TIP_DELAY_MS}
          visible={(tip.visible || preview !== null) && !open}
          onVisibleChange={tip.onVisibleChange}
        >
          <Button
            appearance="subtle"
            className={mergeClasses(
              classes.key,
              roomy && classes.roomy,
              large && keys.large,
              !outline && (large ? classes.solidLarge : classes.solid),
              viewControls.icon,
            )}
            icon={<Icon />}
            aria-label={t('player.output')}
            disabled={!control.connected}
            {...{ [PLAYER_KEY_ATTR]: 'volume' }}
            onWheel={(event) => {
              const next = control.wheel(event);
              if (next !== null) show(next);
            }}
            // 中键缺省是自动滚动
            onMouseDown={(event) => {
              if (event.button === 1) event.preventDefault();
            }}
            onAuxClick={(event) => {
              if (event.button === 1) control.toggleMute();
            }}
          />
        </Tooltip>
      </PopoverTrigger>
      <MenuPopoverSurface
        className={classes.surface}
        aria-label={t('player.output')}
        data-volume-popover
        {...{ [PLAYER_SURFACE_ATTR]: 'volume' }}
      >
        <VolumeFlyout control={control} />
      </MenuPopoverSurface>
    </Popover>
  );
}
