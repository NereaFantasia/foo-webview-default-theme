import {
  Button,
  Popover,
  PopoverTrigger,
  makeStyles,
  mergeClasses,
  shorthands,
  tokens,
} from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { useAtomValueRawSync } from 'jotai/react';
import { useRef, useState } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { FLYOUT_MOTION } from '../../motion/Surfaces.tsx';
import { useSurfaceFold } from '../../motion/useSurfaceFold.ts';
import { roleVar } from '../../theme/roles.ts';
import { PopoverSurface } from '../../theme/PopoverSurface.tsx';
import { OutputDeviceList } from './OutputDeviceList.tsx';
import { PLAYER_KEY_ATTR, PLAYER_SURFACE_ATTR } from '../controls/playerFocus.ts';
import { VOLUME_ICONS_BAR, VOLUME_ICONS_LARGE } from '../playerIcons.ts';
import { useVolumeControl, type VolumeControl } from './useVolumeControl.ts';
import { useVolumePreview, VOLUME_TIP_DELAY_MS } from './useVolumePreview.ts';
import { VolumeStack } from './VolumeStack.tsx';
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
  // 不透明的菜单底、描边、阴影，宽 336；描边画在盒子里面，内边距扣掉它，两栏离外缘 8、各宽 320。上方空间
  // 不够时浮层按可用高度收，先缩设备列表
  surface: {
    boxSizing: 'border-box',
    display: 'flex',
    flexDirection: 'column',
    width: '336px',
    padding: `calc(${tokens.spacingHorizontalS} - ${tokens.strokeWidthThin})`,
    ...shorthands.border(tokens.strokeWidthThin, 'solid', roleVar('line')),
    borderRadius: roleVar('radius-overlay'),
    backgroundColor: roleVar('bg-menu'),
  },
  // 设备列表的开合框：浮层高度有限时列表仍能缩
  fold: { display: 'flex', flex: '1 1 auto', flexDirection: 'column', minHeight: 0 },
});

/**
 * 浮层里的内容。每次打开都重新挂上，所以设备栏总是从收着开始，不记上一次。设备列表在设备栏下面开合
 * （`useSurfaceFold`），浮层的高跟着变。选完设备列表收起，焦点回到设备栏，不随着卸掉的那一行掉出浮层
 */
function VolumeFlyout({ control }: { readonly control: VolumeControl }) {
  const classes = useStyles();
  const [expanded, setExpanded] = useState(false);
  const device = useRef<HTMLButtonElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const present = useSurfaceFold(expanded, frame, device);
  return (
    <VolumeStack
      variant="flyout"
      sender={control.sender}
      scale={control.scale}
      deviceExpanded={expanded}
      deviceRef={device}
      onDeviceToggle={() => setExpanded(!expanded)}
    >
      {present && (
        <div ref={frame} className={classes.fold}>
          <OutputDeviceList
            onPicked={() => {
              device.current?.focus();
              setExpanded(false);
            }}
          />
        </div>
      )}
    </VolumeStack>
  );
}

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
 * 标题栏里朝下开时浮层离键多远：键下沿到标题栏下沿的实测距离，浮层顶边正好对齐标题栏下沿，不写死标题栏的高度。
 * 浮层整个落在标题栏下面，不压进标题栏的拖动区：压进去的那一截在窗口里按标题栏算，点下去是拖窗口
 * 键已经在标题栏下沿以下时（顶部悬浮栏展开的卡片），浮层贴着键的下沿
 */
function gapToTitlebarBottom(key: HTMLElement | null): number {
  const bar = document.querySelector<HTMLElement>('[data-titlebar]');
  if (!bar || !key) return 0;
  return Math.max(0, bar.getBoundingClientRect().bottom - key.getBoundingClientRect().bottom);
}

/**
 * 放不下常驻音量滑条时的音量键（胶囊里、标题栏的播放控制组后面、窄窗的底部通栏里）：图标随音量档与静音变，
 * 悬停提示写音量数值（0–100），滚轮直接调音量、提示跟着预览调到的值（`useVolumePreview`），中键点按切换静音；
 * 点开是音量浮层（缺省朝上、右缘对齐这个键，标题栏里朝下、左缘对齐），焦点进到浮层里。浮层两栏：音量一栏、设备一栏，点设备栏在原地
 * 展开成设备列表（`VolumeStack`、`OutputDeviceList`）。浮层不进历史，Esc 与点别处收起（Fluent 的
 * Popover 自己处理），焦点回到这个键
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
  const key = useRef<HTMLButtonElement>(null);
  const Icon = (outline ? VOLUME_ICONS_LARGE : VOLUME_ICONS_BAR)[control.level];
  return (
    <Popover
      open={open}
      onOpenChange={(_, data) => setOpen(data.open)}
      positioning={
        below
          ? {
              position: 'below',
              align: 'start',
              offset: () => ({ mainAxis: gapToTitlebarBottom(key.current) }),
              autoSize: 'height',
            }
          : { position: 'above', align: 'end', autoSize: 'height' }
      }
      trapFocus
      surfaceMotion={FLYOUT_MOTION}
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
            ref={key}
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
      <PopoverSurface
        className={classes.surface}
        aria-label={t('player.output')}
        data-volume-popover
        {...{ [PLAYER_SURFACE_ATTR]: 'volume' }}
      >
        <VolumeFlyout control={control} />
      </PopoverSurface>
    </Popover>
  );
}
