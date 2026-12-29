import { mergeClasses } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import type { ReactNode, Ref } from 'react';
import { OverTitlebarContext } from '../kit/context-menu/useScrollMenuBounds.ts';
import { NavKeyTray, useNavKeyStyles } from '../kit/NavKeyTray.tsx';
import { RightCardPageKeys } from './right-card/RightCardKeys.tsx';
import { InfoCenterButton } from './info-center/InfoCenterButton.tsx';
import { MainMenuButton } from './MainMenuButton.tsx';
import { NavButtons } from './NavButtons.tsx';
import styles from './NavRow.module.css';
import { PageBlurFilters } from './PageBlurFilters.tsx';
import { OverheadPlayer, type OverheadTier } from './player/OverheadPlayer.tsx';
import { SidebarKey } from '../nav/sidebar/SidebarKey.tsx';
import { colorSchemeAtom } from '../theme/colorScheme.ts';
import { useKeyTrayVarStyles } from '../theme/keyTray.ts';

export interface NavRowFrameProps {
  readonly ref?: Ref<HTMLDivElement> | undefined;
  /** 这一行落在标题栏的拖动区里，键要各自退出拖动 */
  readonly fullHeight?: boolean;
  readonly start: ReactNode;
  readonly end: ReactNode;
  /** 两组键之间的内容 */
  readonly children?: ReactNode;
}

/**
 * 浮在内容卡顶部的一行，两端各放几组键。主窗的导航行与浏览面板共用
 *
 * 内容卡要定位，并用 `--nav-inset` 给页面让出这一行的高度；`--nav-top` 是键离卡片上缘的距离
 */
export function NavRowFrame({ ref, fullHeight = false, start, end, children }: NavRowFrameProps) {
  const keyVars = useKeyTrayVarStyles();
  const scheme = useAtomValueRawSync(colorSchemeAtom);
  return (
    <div
      ref={ref}
      className={mergeClasses(styles.root, keyVars[scheme])}
      data-nav-row
      data-scheme={scheme}
      data-full-height={fullHeight || undefined}
    >
      <div className={styles.group} data-pane-anchor="start">
        {start}
      </div>
      {children}
      <div className={styles.group} data-pane-anchor="end">
        {end}
      </div>
    </div>
  );
}

export interface NavRowProps {
  /** 主视图从窗口顶边开始（`PlayerShell.fullHeight`）：⋯ 并进这一行，右边让出窗口三键 */
  readonly fullHeight: boolean;
  /** 窄窗里与窗口三键同排一行，后退、前进收窄 */
  readonly compact: boolean;
  /** 播放栏放在两组键之间时给出（`PlayerShell.overhead`） */
  readonly overhead?:
    | {
        /** 接在这一行的根上，供主窗量宽度定 `player` */
        readonly measure: Ref<HTMLDivElement>;
        readonly player: OverheadTier;
      }
    | undefined;
}

/**
 * 主视图顶部的悬浮导航键；页面切换不带着按钮移动。左边是后退、前进与侧边栏，右边是队列、歌词、信息与简介，放不下
 * 四个时只剩队列键和收着其余三页的菜单键：右边要让出窗口三键时在窗口窄于 576 时，其余在窄于 481 时
 * 有消息时，右边这组的左侧另有消息中心的圆键；中间放着播放栏时，圆键在播放栏右边的空隙里
 * 整页滚动的内容在页首让位，滚动后可进入按钮下方；固定工具栏保持原位。按钮组之间的空白不拦截页面操作，
 * 只有主视图从窗口顶边开始时例外：那时它落在标题栏的拖动区里
 */
export function NavRow({ fullHeight, compact, overhead }: NavRowProps) {
  const classes = useNavKeyStyles();
  const player = overhead && overhead.player !== 'none' ? overhead.player : null;
  return (
    // 这一行落在标题栏的拖动区里时，从它打开的菜单也可以盖住拖动区
    <OverTitlebarContext value={fullHeight}>
      <NavRowFrame
        ref={overhead?.measure}
        fullHeight={fullHeight}
        start={
          <>
            {fullHeight && (
              <NavKeyTray round>
                <MainMenuButton className={classes.round} />
              </NavKeyTray>
            )}
            <NavKeyTray>
              <NavButtons
                className={mergeClasses(classes.key, (compact || overhead) && classes.tight)}
                divided
              />
            </NavKeyTray>
            <NavKeyTray round>
              <SidebarKey className={classes.round} />
            </NavKeyTray>
          </>
        }
        end={
          <>
            {!player && <InfoCenterButton tray />}
            <NavKeyTray>
              <RightCardPageKeys
                shape="circular"
                className={classes.key}
                foldWhen={fullHeight ? '(max-width: 575px)' : '(max-width: 480px)'}
                navMarks
              />
            </NavKeyTray>
          </>
        }
      >
        <PageBlurFilters />
        {player && (
          <div className={styles.slot} data-pane-anchor="center">
            <InfoCenterButton tray className={styles.notice} />
            <OverheadPlayer tier={player} />
          </div>
        )}
      </NavRowFrame>
    </OverTitlebarContext>
  );
}
