import {
  createCustomFocusIndicatorStyle,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import type { ComponentProps } from 'react';
import { TRAY_KEY_STATES, TRAY_SURFACE } from '../theme/keyTray.ts';
import styles from './NavKeyTray.module.css';

/** 外框的高，缺省 36；使用方在祖先上写 `--nav-key-size` 改它，图标用 `--nav-glyph-size`，缺省 20 */
const SIZE = 'var(--nav-key-size, 36px)';
/** 键离外框四周各 3：描边 1，再空 2 */
const INNER = `calc(${SIZE} - 6px)`;
const LONG = `calc(${SIZE} + 4px)`;
const GLYPH = 'var(--nav-glyph-size, 20px)';

// 胶囊里的键 40 × 30，悬停底也是胶囊；圆键 30 见方，悬停底是圆。键的四周离描边内侧都是 2，悬停底的
// 圆角就与外框同心。胶囊与圆的质感同详情页页头的键
export const useNavKeyStyles = makeStyles({
  key: {
    minWidth: LONG,
    width: LONG,
    height: INNER,
    padding: '0',
    '& svg': { width: GLYPH, height: GLYPH },
    '@media (forced-colors: none)': TRAY_KEY_STATES,
  },
  // 这一行放着播放栏时，后退、前进收窄
  tight: { minWidth: '28px', width: '28px' },
  round: {
    position: 'relative',
    overflow: 'visible',
    minWidth: INNER,
    width: INNER,
    height: INNER,
    padding: '0',
    borderRadius: tokens.borderRadiusCircular,
    // 按钮聚焦时另设自己的圆角，要一并改成圆
    ...createCustomFocusIndicatorStyle({ borderRadius: tokens.borderRadiusCircular }),
    // 点得中的范围铺满外框：外框整颗按下，边上的一圈也要能点
    '::before': {
      content: '""',
      position: 'absolute',
      inset: `calc(-3px - ${tokens.strokeWidthThin})`,
      borderRadius: tokens.borderRadiusCircular,
    },
    '& svg': { width: GLYPH, height: GLYPH },
    '@media (forced-colors: none)': TRAY_KEY_STATES,
  },
});

const useTrayStyles = makeStyles({
  /** 浮在滚动的内容上，底换成更实的一档 */
  tray: {
    position: 'relative',
    '@media (forced-colors: none)': { ...TRAY_SURFACE, backgroundColor: 'var(--key-float-fill)' },
  },
});

/**
 * 浮起的一组键共用的底：缺省是胶囊；`round` 是圆，只放一个键，按下时整颗缩，
 * 从它打开的菜单由整颗圆展开
 *
 * 取的变量由 `useKeyTrayVarStyles` 挂在祖先上
 */
export function NavKeyTray({
  round = false,
  ...props
}: Omit<ComponentProps<'div'>, 'className'> & {
  readonly round?: boolean;
}) {
  const classes = useTrayStyles();
  return (
    <div
      {...props}
      className={mergeClasses(round ? styles.ring : styles.capsule, classes.tray)}
      data-key-tray
      data-key-shell={round || undefined}
    />
  );
}
