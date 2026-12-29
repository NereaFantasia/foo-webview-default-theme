import { useAtomValueRawSync } from 'jotai/react';
import { atom } from 'jotai/vanilla';
import { useMemo, useRef } from 'react';
import { CentralView } from './CentralView.tsx';
import { InfoBanner } from './info-center/InfoBanner.tsx';
import { NavRow } from './NavRow.tsx';
import { OVERHEAD_TIERS, type OverheadTier } from './player/OverheadPlayer.tsx';
import { Sidebar } from './sidebar/Sidebar.tsx';
import { SIDEBAR_KEY_ATTR } from '../nav/sidebar/SidebarKey.tsx';
import { SidebarOverlay } from './sidebar/SidebarOverlay.tsx';
import { sidebarPrefsAtom } from '../nav/sidebar/sidebarPrefs.ts';
import { SidebarRail } from './sidebar/SidebarRail.tsx';
import { RAIL_WIDTH } from '../nav/sidebar/sidebarSnap.ts';
import { SidebarSplitter } from './sidebar/SidebarSplitter.tsx';
import { sidebarFormOf, sidebarViewAtom } from '../nav/sidebar/sidebarView.ts';
import { useSidebarMotion } from './sidebar/useSidebarMotion.ts';
import { reducedMotionAtom } from '../motion/reducedMotion.ts';
import { toDevicePixel } from '../motion/steadyText.ts';
import { usePaneShift } from './usePaneShift.ts';
import { playerBarShownAtom } from '../playback/playerAtoms.ts';
import { PlayerBar } from './player/PlayerBar.tsx';
import { PlayerBarLcd } from './player/PlayerBarLcd.tsx';
import { usePlayerLayout } from './player/usePlayerLayout.ts';
import {
  capsuleHeightOf,
  CAPSULE_RECT_MIN_WIDTH,
  capsuleBlurAtom,
  playerBarStyleAtom,
  playerShellOf,
} from '../theme/playerBarStyle.ts';
import { useWidthTier } from '../kit/useWidthTier.ts';
import { PlayerCapsule } from './player/PlayerCapsule.tsx';
import styles from './MainWindow.module.css';
import { RightCardDock } from './right-card/RightCardDock.tsx';
import { TitleBar } from './TitleBar.tsx';
import { useService } from '../kit/useService.ts';
import { rightCardKey } from './right-card/rightCardServices.ts';
import { ReadingSurface } from '../theme/ReadingSurface.tsx';
import { mainFrameAtom } from '../theme/mainFrame.ts';
import { shellTextGuardAtom } from '../theme/background/windowBackground.ts';

/** 内容卡宽到放得下矩形胶囊，才用矩形版式；只在跨档时重新渲染 */
const CARD_TIERS = [
  { tier: 'roomy', min: CAPSULE_RECT_MIN_WIDTH },
  { tier: 'narrow', min: 0 },
] as const;

/** 播放栏在内容卡里时，三列之间、侧边栏与窗口边之间的间隔，CSS 像素；与 `MainWindow.module.css` 的 `--spacingHorizontalS` 同值 */
const PANEL_GAP = 8;

/**
 * 侧边栏卸掉时（藏起来、窗口跨档）焦点在里面，就交给侧边栏键（导航行或标题栏里），不让它掉到 body 上
 * React 在把节点移出文档之前调这个清理，那时焦点还在节点里；侧边栏键不随跨档重挂，这时就在文档里
 */
function keepFocus(node: HTMLElement | null): (() => void) | undefined {
  if (!node) return undefined;
  return () => {
    if (node.contains(document.activeElement)) {
      document.querySelector<HTMLElement>(`[${SIDEBAR_KEY_ATTR}]`)?.focus();
    }
  };
}

/**
 * 主窗版式：顶上是标题栏，下面左边是侧边栏，右边是内容卡。标题栏与侧边栏直接放在窗口材质上，
 * 只有内容卡铺底。内容卡的圆角、边线、阴影与留白由用户选（`theme/mainFrame.ts`）
 *
 * 播放栏按用户选的形态（`playerBarStyle.ts`）放，各栏的排法跟着它走：播放栏在内容卡里时，内容卡
 * 没有边框，底朝两侧羽化，铺到窗口底边。除标题栏形态外，宽窗里侧边栏与内容卡从窗口顶边开始，标题栏叠在
 * 上方；右侧卡没有停靠时内容卡也贴住窗口右边，窗口三键总在窗口右上角
 *
 * 底部通栏横在最下面一行；胶囊浮在卡片底部，卡片上的 `--player-inset` 给出它盖住的高度，页面在滚动内容末尾留出
 * 这段空间，视口延伸到胶囊下方。没有当前曲目时这两样都不出（`playerBarShownAtom`），`--player-inset` 回到 0
 *
 * 导航按钮浮在卡片顶部，窄窗的底栏形态除外，那时放在标题栏。整页滚动的页面在内容首部让位，固定工具栏的页面保持原位
 *
 * 内容卡右边能开右侧卡（`right-card/`）：宽窗里停靠成第二张卡，窄窗里盖在内容卡上，导航行与胶囊照常露着
 *
 * 侧边栏按窗口宽度分档（`sidebarView.ts`）：宽窗照用户存的形态，展开、图标态或藏起来，露着时与内容之间有
 * 分栏握柄；641–1007 只有图标态与藏起来、没有握柄；≤ 640 不显示。藏起来时侧边栏键悬停以浮层预览整张
 * 侧边栏，≤ 640 时点击展开。左右分栏开合时布局在第 0 帧就到终值，窗格裁剪或平移（`useSidebarMotion`），主视图的
 * 部件按锚点移动（`usePaneShift`）
 */
export function MainWindow() {
  const { tier, singleRow } = useAtomValueRawSync(sidebarViewAtom);
  const prefs = useAtomValueRawSync(sidebarPrefsAtom);
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const wide = tier === 'wide';
  const shell = playerShellOf(useAtomValueRawSync(playerBarStyleAtom), wide, singleRow);
  const blurred = useAtomValueRawSync(capsuleBlurAtom);
  const playerShown = useAtomValueRawSync(playerBarShownAtom);
  const bottomLayout = usePlayerLayout('bottom');
  const [measureCard, cardTier] = useWidthTier<'roomy' | 'narrow', HTMLDivElement>(CARD_TIERS);
  const capsuleLayout = usePlayerLayout('capsule', cardTier === 'roomy', shell.capsuleSizeFrom);
  const [measureNavRow, overheadTier] = useWidthTier<OverheadTier, HTMLDivElement>(OVERHEAD_TIERS);
  const capsule = playerShown && (shell.capsule || (shell.overhead && overheadTier === 'none'));
  const frame = useAtomValueRawSync(mainFrameAtom);
  const textGuard = useAtomValueRawSync(shellTextGuardAtom);
  const rightCard = useService(rightCardKey);
  // 拖动右侧卡改宽时 `view` 一直在变，这里只在停靠与否变了时重新渲染
  const docked = useAtomValueRawSync(
    useMemo(() => atom((get) => get(rightCard.card.view).form === 'docked'), [rightCard]),
  );
  const body = useRef<HTMLDivElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const { width } = prefs;
  const form = sidebarFormOf(tier, prefs);
  const inset = shell.panels ? PANEL_GAP : 0;
  const shown = useSidebarMotion({ pane, form, tier, width, inset, reduced });
  usePaneShift(
    body,
    useMemo(
      () =>
        atom((get) => {
          const view = get(sidebarViewAtom);
          const side = sidebarFormOf(view.tier, get(sidebarPrefsAtom));
          return {
            tier: view.tier,
            panes: `${side} ${get(rightCard.card.view).form === 'docked'}`,
          };
        }),
      [rightCard],
    ),
  );
  // 主视图的左缘落在整个设备像素上：换页时整页带缩放，起点的小数会被舍去，停稳后图标要跳一格
  let column = 0;
  if (form !== 'none') column = toDevicePixel(inset + (form === 'expanded' ? width : RAIL_WIDTH));
  const bodyStyle = {
    gridTemplateColumns: `${column}px minmax(0, 1fr)`,
    '--sidebar-column-width': `${column}px`,
    '--capsule-height': `${capsuleHeightOf(capsuleLayout)}px`,
  };

  return (
    <div
      className={styles.root}
      data-panels={shell.panels || undefined}
      data-full-height={shell.fullHeight || undefined}
      data-docked={docked || undefined}
      data-bottom-player={(shell.bottom && playerShown) || undefined}
      data-frame-radius={frame.radius}
      data-frame-stroke={frame.stroke ? undefined : 'off'}
      data-frame-shadow={frame.shadow}
      data-frame-gutter={shell.panels ? undefined : frame.gutter}
      data-text-guard={textGuard || undefined}
    >
      <TitleBar />
      <div
        ref={body}
        className={styles.body}
        style={bodyStyle}
        data-sidebar={form}
        data-panel-nav={shell.navRow || undefined}
        data-panel-player={capsule || undefined}
        data-panel-compact={tier === 'hidden' || undefined}
      >
        {shown !== 'none' && (
          <aside ref={keepFocus} className={styles.sidebar}>
            <div
              ref={pane}
              className={styles.pane}
              data-sidebar-rail={shown === 'rail' || undefined}
              style={{ width: shown === 'expanded' ? width : RAIL_WIDTH }}
            >
              {shown === 'expanded' ? <Sidebar /> : <SidebarRail />}
            </div>
          </aside>
        )}
        <main className={styles.content}>
          {tier === 'wide' && form !== 'none' && <SidebarSplitter origin={body} />}
          <RightCardDock
            services={rightCard}
            navRow={shell.navRow}
            capsule={capsule}
            compact={tier === 'hidden'}
            startOverlay={form === 'none' ? <SidebarOverlay /> : undefined}
          >
            <div
              ref={measureCard}
              className={styles.card}
              data-pane-frame
              data-capsule={capsule || undefined}
              data-with-nav-row={shell.navRow || undefined}
              data-top-blur={(shell.navRow && blurred) || undefined}
            >
              <ReadingSurface frame feather={shell.panels} />
              {shell.navRow && (
                <NavRow
                  fullHeight={shell.fullHeight}
                  compact={shell.fullHeight && !wide}
                  overhead={
                    shell.overhead ? { measure: measureNavRow, player: overheadTier } : undefined
                  }
                />
              )}
              <CentralView />
              <InfoBanner />
              <div className={styles.capsule} data-pane-anchor="center">
                <PlayerCapsule visible={capsule} layout={capsuleLayout} />
              </div>
            </div>
          </RightCardDock>
        </main>
      </div>
      {shell.bottom &&
        playerShown &&
        (bottomLayout.skin === 'lcd' ? (
          <PlayerBarLcd size={bottomLayout.size} />
        ) : (
          <PlayerBar size={bottomLayout.size} />
        ))}
    </div>
  );
}
