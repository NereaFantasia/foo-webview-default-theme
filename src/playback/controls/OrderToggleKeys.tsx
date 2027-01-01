import {
  Button,
  MenuItemRadio,
  MenuList,
  MenuTrigger,
  makeStyles,
  mergeClasses,
  tokens,
  type MenuProps,
} from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import {
  ArrowRepeat120Filled,
  ArrowRepeat124Regular,
  ArrowRepeatAll20Filled,
  ArrowRepeatAll24Regular,
  ArrowShuffle20Filled,
  ArrowShuffle20Regular,
  ArrowShuffle24Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useId } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { useService } from '../../kit/useService.ts';
import { MENU_SURFACE_MOTION } from '../../motion/MenuMotion.tsx';
import { Menu } from '../../motion/Surfaces.tsx';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { MenuSurface } from '../../theme/MenuSurface.tsx';
import { roleVar } from '../../theme/roles.ts';
import { playbackOrderAtom } from '../playback.ts';
import { playbackKey } from '../playbackContract.ts';
import { isOrderName, ORDER_LABEL_KEYS, type OrderName } from '../playbackOrder.ts';
import { PLAYER_KEY_ATTR, PLAYER_SURFACE_ATTR } from './playerFocus.ts';

// 开关只靠图标颜色区分。Fluent 的 subtle 键在悬停、按下时把图标换成品牌色，关着的键要改回中性色，否则像开着。
// 强调色直接取 Fluent 的品牌前景色：播放栏单色时 `--accent` 就是正文色，与关着的键分不开
function iconColor(color: string) {
  const state = { color, '& .fui-Button__icon': { color } };
  return { ':hover': state, ':hover:active,:active:focus-visible': state };
}
const useStyles = makeStyles({
  off: iconColor(roleVar('text-primary')),
  on: {
    color: tokens.colorBrandForeground1,
    ...iconColor(tokens.colorBrandForeground1),
    '@media (forced-colors: active)': { color: 'Highlight' },
  },
});

/** 图标的栅格：播放栏各形态 20，用实心；沉浸视图 24，用线框 */
export type OrderIconSize = 20 | 24;

const SHUFFLE_ORDERS: readonly OrderName[] = [
  'random',
  'shuffle-tracks',
  'shuffle-albums',
  'shuffle-folders',
];
const GROUP = 'shuffle';
const SURFACE_ATTRIBUTES = { [PLAYER_SURFACE_ATTR]: 'shuffle' } as const;

// 带角标的乱序图标要沿角标挖缝，主体不能嵌一个 Fluent 图标组件（沉浸视图的键给键里所有 svg 定尺寸），
// 路径取自 Fluent 的 ArrowShuffle20Regular 与 ArrowShuffle24Regular
const SHUFFLE_PATHS: Readonly<Record<OrderIconSize, string>> = {
  20: 'M15.85 4.15a.5.5 0 0 0-.7.7L16.3 6c-3.33.07-5.29 1.9-7.1 3.6l-.04.03C7.28 11.4 5.53 13 2.5 13a.5.5 0 0 0 0 1c3.45 0 5.45-1.87 7.3-3.6l.04-.03C11.68 8.65 13.4 7.07 16.3 7l-1.14 1.15a.5.5 0 0 0 .7.7l2-2a.5.5 0 0 0 0-.7zM2.5 6c2.81 0 4.66 1.24 6.26 2.64l-.28.26-.46.43C6.52 8.03 4.92 7 2.5 7a.5.5 0 0 1 0-1m13.8 8c-2.7-.06-4.5-1.28-6.06-2.64l.28-.26.46-.43c1.46 1.27 3 2.27 5.31 2.33l-1.14-1.15a.5.5 0 0 1 .7-.7l2 2c.2.2.2.5 0 .7l-2 2a.5.5 0 0 1-.7-.7z',
  24: 'M19.28 4.72a.75.75 0 1 0-1.06 1.06L19.44 7h-.19c-3.92 0-6.42 2.3-8.7 4.39l-.06.06C8.15 13.6 6.04 15.5 2.75 15.5a.75.75 0 0 0 0 1.5c3.92 0 6.42-2.3 8.7-4.39l.06-.06c2.34-2.15 4.45-4.05 7.74-4.05h.19l-1.22 1.22a.75.75 0 1 0 1.06 1.06l2.5-2.5a.75.75 0 0 0 0-1.06zM2.75 7c3.25 0 5.52 1.58 7.5 3.31l-.3.28-.13.12-.68.62C7.28 9.73 5.4 8.5 2.75 8.5a.75.75 0 1 1 0-1.5m16.5 10c-3.25 0-5.52-1.58-7.5-3.31l.3-.28.13-.12.68-.62c1.86 1.6 3.74 2.83 6.39 2.83h.19l-1.22-1.22a.75.75 0 0 1 1.06-1.06l2.5 2.5a.75.75 0 0 1 0 1.06l-2.5 2.5a.75.75 0 1 1-1.06-1.06L19.44 17z',
};

// 播放栏的键用实心，路径取自 ArrowShuffle20Filled
const SHUFFLE_SOLID_PATH =
  'M15.78 3.72a.75.75 0 1 0-1.06 1.06l.75.75c-3.09.28-4.88 2.2-6.47 3.9l-.05.06C7.2 11.38 5.65 13 2.75 13a.75.75 0 0 0 0 1.5c3.58 0 5.53-2.09 7.25-3.94l.05-.05c1.58-1.7 2.98-3.17 5.34-3.46l-.67.67a.75.75 0 0 0 1.06 1.06l2-2c.3-.3.3-.77 0-1.06zM2.75 5.5c2.78 0 4.58 1.26 6.05 2.7l-.48.5-.1.1-.45.49C6.42 7.97 4.99 7 2.75 7a.75.75 0 1 1 0-1.5m12.72 8.97c-2.34-.21-3.94-1.37-5.27-2.66l.49-.51.09-.1.45-.49c1.17 1.14 2.4 2.02 4.16 2.24l-.67-.67a.75.75 0 1 1 1.06-1.06l2 2c.3.3.3.77 0 1.06l-2 2a.75.75 0 1 1-1.06-1.06z';

// 角标是 16 栅格的实心小图形：随机是两点骰子，专辑是光盘，文件夹是文件夹；乱序（音轨）不带角标
const BADGES: Partial<Record<OrderName, string>> = {
  random:
    'M4.5 1.5h7a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3h-7a3 3 0 0 1-3-3v-7a3 3 0 0 1 3-3zM5.5 3.7a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6zM10.5 8.7a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6z',
  'shuffle-albums': 'M8 1a7 7 0 1 1 0 14A7 7 0 0 1 8 1zm0 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  'shuffle-folders':
    'M1.5 4a2 2 0 0 1 2-2h2.6a1 1 0 0 1 .7.3L8.5 4h4a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2z',
};
// 角标占图标右下角 0.425 见方（20 栅格里 8.5）；乱序箭头沿角标轮廓空出 0.06 倍边长的缝，角标后面不垫底
const BADGE_SPAN = 0.425;
const BADGE_GAP_STROKE = 4.5;

// 乱序键单击时的轮换顺序，最常用的乱序（音轨）排第一；最后一种之后回到默认顺序
const SHUFFLE_CYCLE: readonly OrderName[] = [
  'shuffle-tracks',
  'shuffle-albums',
  'shuffle-folders',
  'random',
];

interface ShuffleIconProps {
  readonly order: OrderName;
  readonly size: OrderIconSize;
  /** 播放栏的键用实心，只有 20 一种；菜单项用线框 */
  readonly solid?: boolean;
}

function ShuffleIcon({ order, size, solid = false }: ShuffleIconProps) {
  const mask = `shuffle-badge-${useId().replace(/[^\w-]/g, '')}`;
  const badge = BADGES[order];
  if (!badge) {
    if (solid) return <ArrowShuffle20Filled />;
    return size === 24 ? <ArrowShuffle24Regular /> : <ArrowShuffle20Regular />;
  }
  const offset = size * (1 - BADGE_SPAN);
  const box = `translate(${offset} ${offset}) scale(${(size * BADGE_SPAN) / 16})`;
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      fill="currentColor"
      aria-hidden="true"
    >
      {/* 遮罩按明度取舍：白色保留，黑色挖去 */}
      <mask id={mask} maskUnits="userSpaceOnUse" x="0" y="0" width={size} height={size}>
        <rect width={size} height={size} fill="white" />
        <path
          transform={box}
          d={badge}
          fill="black"
          stroke="black"
          strokeWidth={BADGE_GAP_STROKE}
          strokeLinejoin="round"
        />
      </mask>
      <path d={solid ? SHUFFLE_SOLID_PATH : SHUFFLE_PATHS[size]} mask={`url(#${mask})`} />
      <path transform={box} d={badge} fillRule="evenodd" />
    </svg>
  );
}

export interface OrderToggleKeyProps {
  /** 与同组的键同一份尺寸与颜色 */
  readonly className: string;
  readonly disabled: boolean;
  /** 缺省 20 */
  readonly iconSize?: OrderIconSize;
}

/** 两个键的外观：开着时图标用强调色，不铺选中底；没连上宿主时用 Fluent 的禁用色 */
function useToggleClass(className: string, on: boolean, disabled: boolean): string {
  const controls = useViewControlStyles();
  const classes = useStyles();
  return mergeClasses(className, controls.plain, !disabled && (on ? classes.on : classes.off));
}

/**
 * 乱序键：四种乱序方式（随机与三种乱序）共用一个键，角标标出是哪一种。单击按乱序（音轨）、
 * 乱序（专辑）、乱序（文件夹）、随机轮换，随机之后回到默认顺序；右键弹出四选一的菜单。
 * fb2k 的播放顺序是七选一，乱序开着时循环键显示为关。命令不做乐观更新，以宿主回读为准
 */
export function ShuffleKey({ className, disabled, iconSize = 20 }: OrderToggleKeyProps) {
  const t = useAtomValueRawSync(translateAtom);
  const order = useAtomValueRawSync(playbackOrderAtom);
  const playback = useService(playbackKey);
  const on = order !== null && SHUFFLE_ORDERS.includes(order);
  const toggleClass = useToggleClass(className, on, disabled);
  const at = order ? SHUFFLE_CYCLE.indexOf(order) : -1;
  const next = SHUFFLE_CYCLE.at(at + 1) ?? 'default';
  const onCheckedValueChange: MenuProps['onCheckedValueChange'] = (_, data) => {
    const picked = data.checkedItems[0];
    if (isOrderName(picked) && picked !== order) void playback.setOrder(picked);
  };
  return (
    <Menu
      openOnContext
      checkedValues={{ [GROUP]: on && order ? [order] : [] }}
      onCheckedValueChange={onCheckedValueChange}
      surfaceMotion={MENU_SURFACE_MOTION}
    >
      <MenuTrigger disableButtonEnhancement>
        <Tooltip
          content={on && order ? t(ORDER_LABEL_KEYS[order]) : t('player.shuffleOff')}
          relationship="label"
        >
          <Button
            appearance="subtle"
            className={toggleClass}
            icon={
              <ShuffleIcon
                order={on && order ? order : 'shuffle-tracks'}
                size={iconSize}
                solid={iconSize === 20}
              />
            }
            aria-pressed={on}
            disabled={disabled}
            {...{ [PLAYER_KEY_ATTR]: 'shuffle' }}
            onClick={() => void playback.setOrder(next)}
          />
        </Tooltip>
      </MenuTrigger>
      <MenuSurface {...SURFACE_ATTRIBUTES}>
        {/* Fluent 默认拿触发键的名字当菜单名，它随乱序方式变化；清掉后用固定的名字 */}
        <MenuList aria-label={t('player.orderMenu')} aria-labelledby={undefined}>
          {SHUFFLE_ORDERS.map((id) => (
            <MenuItemRadio
              key={id}
              name={GROUP}
              value={id}
              icon={<ShuffleIcon order={id} size={20} />}
            >
              {t(ORDER_LABEL_KEYS[id])}
            </MenuItemRadio>
          ))}
        </MenuList>
      </MenuSurface>
    </Menu>
  );
}

/**
 * 循环键：单击按默认顺序、列表循环、单曲循环轮换，单曲循环换成带 1 的图标。
 * 乱序开着时显示为关，单击切到列表循环，乱序随之关掉
 */
export function RepeatKey({ className, disabled, iconSize = 20 }: OrderToggleKeyProps) {
  const t = useAtomValueRawSync(translateAtom);
  const order = useAtomValueRawSync(playbackOrderAtom);
  const playback = useService(playbackKey);
  const on = order === 'repeat-playlist' || order === 'repeat-track';
  const toggleClass = useToggleClass(className, on, disabled);
  const next: OrderName =
    order === 'repeat-playlist'
      ? 'repeat-track'
      : order === 'repeat-track'
        ? 'default'
        : 'repeat-playlist';
  const One = iconSize === 24 ? ArrowRepeat124Regular : ArrowRepeat120Filled;
  const All = iconSize === 24 ? ArrowRepeatAll24Regular : ArrowRepeatAll20Filled;
  return (
    <Tooltip
      content={on && order ? t(ORDER_LABEL_KEYS[order]) : t('player.repeatOff')}
      relationship="label"
    >
      <Button
        appearance="subtle"
        className={toggleClass}
        icon={order === 'repeat-track' ? <One /> : <All />}
        aria-pressed={on}
        disabled={disabled}
        {...{ [PLAYER_KEY_ATTR]: 'repeat' }}
        onClick={() => void playback.setOrder(next)}
      />
    </Tooltip>
  );
}
