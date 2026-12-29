import { Toolbar, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { useContext, useLayoutEffect, useRef } from 'react';
import { VideoEntryContext } from '../nav/videoEntry.ts';
import { translateAtom } from '../i18n/locale.ts';
import { NavButtons } from './NavButtons.tsx';
import { SidebarKey } from '../nav/sidebar/SidebarKey.tsx';
import { sidebarViewAtom } from '../nav/sidebar/sidebarView.ts';
import { MainMenuButton } from './MainMenuButton.tsx';
import { CapsuleVolume } from '../playback/volume/CapsuleVolume.tsx';
import { NowPlayingLcd } from './player/now-playing/NowPlayingLcd.tsx';
import { PlaybackControls } from '../playback/controls/PlaybackControls.tsx';
import { playerBarStyleAtom, playerShellOf } from '../theme/playerBarStyle.ts';
import { handOffPlayerFocus } from '../playback/controls/playerFocus.ts';
import { DesktopLyricsKey } from '../lyrics/desktop/DesktopLyricsKey.tsx';
import { MiniKey } from './player/PlayerToolKeys.tsx';
import { usePlayerLayout } from './player/usePlayerLayout.ts';
import { playerBarShownAtom } from '../playback/playerAtoms.ts';
import { CaptionButtons } from './CaptionButtons.tsx';
import { InfoCenterButton } from './info-center/InfoCenterButton.tsx';
import { RightCardPageKeys } from './right-card/RightCardKeys.tsx';
import styles from './TitleBar.module.css';
import { useService } from '../kit/useService.ts';
import { windowShellKey } from '../host/windowShell.ts';
import { OverTitlebarContext } from '../kit/context-menu/useScrollMenuBounds.ts';

// 主菜单与导航键共用 40 × 32 的尺寸，彼此隔 2；480px 以下宽 28、不留间隙
// Fluent 的中号图标键是 32 见方，宽高要另设；工具栏内统一图标尺寸，不影响共用按钮在其他位置的图标
const useStyles = makeStyles({
  toolbar: {
    padding: '0',
    '& svg': { width: '20px', height: '20px' },
  },
  navTools: {
    gap: tokens.spacingHorizontalXXS,
    '@media (max-width: 480px)': { gap: '0' },
  },
  navTool: {
    minWidth: '40px',
    width: '40px',
    height: '32px',
    '@media (max-width: 480px)': { minWidth: '28px', width: '28px' },
  },
});

/**
 * 标题栏，按播放栏的形态三种排法（`playerShellOf`）。播放栏放在标题栏、
 * 且窗口是宽窗（与侧边栏同一条线，≥ 1008）时高 64（小档 48），左起 ⋯、播放控制组与音量键（同胶囊里那一枚，浮层朝下开），
 * 正中是正在播放条（在窗口居中，档位见 `NowPlayingLcd`），右端窗口三键；大档在三键左边另放桌面歌词与迷你键。音量不做悬停展开的面板：展开的那一截落在标题栏的拖动区上，指针移过去就被窗口当成标题栏
 * 没有当前曲目时正在播放条不出，那一块仍是拖动区；控制组与音量键留着，高度不变
 * 窗口窄于 1008 时高 48。播放栏在底部时左段是 ⋯、后退、前进与侧边栏键，窗口三键左边是队列、歌词、信息与简介四个
 * 右侧卡页的入口（内容卡里没有导航行，入口放在这里），组内的键挨着，组离三键 16；窗口窄于 641 时歌词、信息、
 * 简介收进一个菜单键，队列键照旧。播放栏放在标题栏时只有 ⋯ 与窗口三键，导航键与入口在内容卡的导航行里。
 * 主视图从窗口顶边开始时（`PlayerShell.fullHeight`）标题栏叠在各块面的上方，与导航行同高，只画窗口三键，其余的键在
 * 导航行里。键以外的地方是拖动区。消息中心的键只在没有导航行时放在这里，入口组的左边。不铺底，与侧边栏同在窗口材质上。渲染后把实测高度交给窗口壳，宿主据此认标题栏
 */
export function TitleBar() {
  const videoEntry = useContext(VideoEntryContext);
  const t = useAtomValueRawSync(translateAtom);
  const { tier, singleRow } = useAtomValueRawSync(sidebarViewAtom);
  const wide = tier === 'wide';
  const shell = playerShellOf(useAtomValueRawSync(playerBarStyleAtom), wide, singleRow);
  const withPlayer = shell.inTitlebar;
  const layout = usePlayerLayout('titlebar');
  const playerShown = useAtomValueRawSync(playerBarShownAtom);
  const navTools = !shell.navRow;
  const windowShell = useService(windowShellKey);
  const classes = useStyles();
  const header = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const element = header.current;
    if (!element) return;
    const observer = new ResizeObserver((entries) => {
      const height = entries[entries.length - 1]?.borderBoxSize[0]?.blockSize ?? 0;
      if (height > 0) windowShell.setTitlebarHeight(height);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [windowShell]);

  return (
    // 从标题栏打开的菜单可以盖住标题栏，弹出层退出拖动区
    <OverTitlebarContext value>
      <header
        ref={header}
        className={styles.root}
        data-titlebar
        data-full-height={shell.fullHeight || undefined}
        data-player={withPlayer || undefined}
        data-size={withPlayer ? layout.size : undefined}
      >
        {!shell.fullHeight && (
          <div className={styles.start}>
            <div className={styles.tools}>
              <Toolbar
                aria-label={t('titlebar.tools')}
                className={mergeClasses(classes.toolbar, navTools && classes.navTools)}
              >
                <MainMenuButton className={classes.navTool} />
                {navTools && (
                  <>
                    <NavButtons className={classes.navTool} round={false} />
                    <SidebarKey className={classes.navTool} round={false} />
                  </>
                )}
              </Toolbar>
            </div>
            {withPlayer && (
              <div className={styles.player}>
                {videoEntry}
                <PlaybackControls />
                {/* 窄到换成胶囊时这个元素随标题栏的播放部分一起卸下，焦点要随之交接 */}
                <span ref={handOffPlayerFocus} className={styles.volume}>
                  <CapsuleVolume below />
                </span>
              </div>
            )}
          </div>
        )}
        {withPlayer && (
          <div className={styles.center}>
            {playerShown && <NowPlayingLcd size={layout.size} tinted />}
          </div>
        )}
        <div className={styles.end}>
          {withPlayer && layout.size === 'large' && (
            <div className={styles.extras}>
              <DesktopLyricsKey />
              <MiniKey />
            </div>
          )}
          {navTools && <InfoCenterButton />}
          {navTools && (
            <div className={styles.entries}>
              <Toolbar
                aria-label={t('rightCard.region')}
                className={mergeClasses(classes.toolbar, classes.navTools)}
              >
                {/* 窗口宽 360 以下时队列键也收进菜单：窗口三键与导航键占去宽度后，入口组会与左侧的侧边栏键重叠 */}
                <RightCardPageKeys
                  className={classes.navTool}
                  foldWhen="(max-width: 640px)"
                  foldQueueWhen="(max-width: 360px)"
                />
              </Toolbar>
            </div>
          )}
          <CaptionButtons />
        </div>
      </header>
    </OverTitlebarContext>
  );
}
