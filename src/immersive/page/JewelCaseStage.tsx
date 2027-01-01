import { useAtomValueRawSync, useStore } from 'jotai/react';
import { atom } from 'jotai/vanilla';
import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { coverPathOf } from '../../covers/coverPath.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { usePresence } from '../../kit/usePresence.ts';
import { DURATION_MS } from '../../motion/timing.ts';
import { useQueueCover } from '../../playback/queue/useQueueCover.ts';
import { artworkRequestSize } from '../../host/artworkSize.ts';
import { SCENE_COVER_LAYER } from '../scene/coverHolders.ts';
import { useCoverHolder } from '../scene/useCoverHolder.ts';
import { useInTransition } from '../scene/useInTransition.ts';
import type { ContextMenuEntry } from '../../kit/context-menu/contextMenuItems.ts';
import { useService } from '../../kit/useService.ts';
import { currentTrackAtom } from '../../playback/playback.ts';
import { playbackKey } from '../../playback/playbackContract.ts';
import { queueKey } from '../../playback/queue/queueServices.ts';
import { upEarlierAtom, upNextAtom } from '../../playback/queue/upNext.ts';
import { CoverflowBar } from '../coverflow/CoverflowBar.tsx';
import { LyricsMenu } from '../lyrics-column/LyricsMenu.tsx';
import { LyricsToolsKey } from '../lyrics-column/LyricsToolsKey.tsx';
import { playPlanOf } from '../coverflow/playPlan.ts';
import { useSettledItems } from '../coverflow/useSettledItems.ts';
import { BAR_HEIGHT, coverflowLayout } from '../scene/coverflowSlots.ts';
import { heightTierOf } from '../scene/heightTier.ts';
import {
  axisAtom,
  contentAtom,
  grooveAtom,
  mirrorAtom,
  styleAtom,
} from '../jewel-case/arrangement.ts';
import { shelfQueryAtom } from '../jewel-case/albumShelf.ts';
import { caseItemsAtom, caseItemsPendingAtom } from '../jewel-case/caseItems.ts';
import { JewelCase, type JewelCaseHandle } from '../jewel-case/JewelCase.tsx';
import { SelectedInfo } from '../jewel-case/SelectedInfo.tsx';
import { QueueWindow } from '../jewel-case/QueueWindow.tsx';
import { useQueueEntries, type QueueEntries } from '../jewel-case/useQueueEntries.ts';
import { loadPaperShow } from '../jewel-case/papers.ts';
import { useSidebarMenuItems } from '../scene-controls/useSidebarMenuItems.ts';
import { sceneBrowsingAtom } from '../scene/sceneActions.ts';
import { useSceneFrame } from '../scene/sceneContext.ts';
import { SurfaceFrame } from '../scene/SurfaceFrame.tsx';
import { TrackInfo } from '../track-info/TrackInfo.tsx';
import { ContentTabs } from './ContentTabs.tsx';
import { SHELF_AXIS_RESERVE, ShelfAxis } from './ShelfAxis.tsx';
import { ShelfSearch } from './ShelfSearch.tsx';
import { useAlbumShelf } from './useAlbumShelf.ts';
import { useBeatFeed } from './useBeatFeed.ts';
import { useBlankClick } from './useBlankClick.ts';
import { useShelfSortMenu } from './useShelfSortMenu.ts';
import { StageMenu, useStageMenu } from './StageMenu.tsx';
import { editOpenAtom } from './editSession.ts';
import { JewelCaseSide, JewelCaseSideKey, useJewelCaseSide } from './JewelCaseSide.tsx';
import styles from './JewelCaseStage.module.css';

// 与舞台共用延迟加载边界，不让顶栏直接引入三维渲染库
export { loadCaseModel } from '../jewel-case/caseModel.ts';

// 专辑架不订阅队列条目，在线曲目分批返回时也不必为隐藏的队列重做整张表
const stageItemsAtom = atom((get) => (get(contentAtom) === 'queue' ? get(caseItemsAtom) : []));

/**
 * 播放条目表里的一项，或曲目表里不在队列中的一行（`extras`），与 Coverflow 起播的规则相同。正在播放的那一项：点击切换暂停，
 * 菜单里的「立即播放」从头重播
 */
function usePlayItem(extras: QueueEntries['extras']) {
  const store = useStore();
  const queue = useService(queueKey);
  const playback = useService(playbackKey);
  return (key: string, restart = false) => {
    const item = store.get(caseItemsAtom).find((entry) => entry.key === key) ?? extras.get(key);
    if (!item?.track) return;
    if (item.kind === 'current' && !restart) {
      void playback.playOrPause();
      return;
    }
    const plan = playPlanOf(item);
    if (!plan) void queue.commands.playHandle(item.track.handle);
    else if (plan.kind === 'handle') void queue.commands.playHandle(plan.handle);
    else if (plan.kind === 'queue') void queue.actions.playNow(plan.entry);
    else {
      const { list, refreshing } = store.get(
        plan.source === 'earlier' ? upEarlierAtom : upNextAtom,
      );
      if (!refreshing && list?.guid === plan.guid)
        void queue.commands.playFrom(plan.guid, plan.row, plan.handle);
    }
  };
}

/**
 * 平面样式进入时中间那张的临时封面：网页里的一张封面，接过预设封面的共享名字，视图过渡把预设里的封面滑到它这里。
 * 过渡走完、三维舞台印好这张封面开始自己画它后淡出撤掉。`scene` 交给 `JewelCase` 的 `standIn`
 */
function useStandIn(flat: boolean, leaving: boolean, below: number) {
  const current = useAtomValueRawSync(currentTrackAtom);
  const [waiting, setWaiting] = useState(() => flat && current !== null);
  const shown = waiting && flat && !leaving;
  const presence = usePresence(shown, DURATION_MS.fast);
  const held = useInTransition();
  const claim = useCoverHolder(SCENE_COVER_LAYER);
  const frame = useSceneFrame();
  const ratio = typeof window === 'undefined' ? 1 : window.devicePixelRatio;
  // 与预设层预取的是同一档，过渡开始时图已经在手
  const url = useQueueCover(
    coverPathOf(current),
    artworkRequestSize(coverflowLayout({ ...frame, below }).cover, ratio),
  );
  return {
    mounted: presence.mounted,
    shown,
    url,
    claim,
    scene: shown ? { held, onShown: () => setWaiting(false) } : undefined,
  };
}

/**
 * Coverflow 模式的舞台：三维舞台铺满外框，底部是播放栏，右侧（镜像时左侧）是歌词与队列的侧栏
 * （`JewelCaseSide`）；侧栏开着时盒子让到剩余区域。歌词本取出期间播放栏与侧栏临时藏起
 *
 * 右键菜单最上面是舞台给的盒子命令（CD 盒的开合与翻面，平面封面的展开曲目表），再下面是「排序」子菜单（专辑状态）与侧栏的开合；
 * 下面接着是队列状态的曲目命令或专辑状态的专辑命令。专辑状态右键曲目表的一行是曲目菜单，见 `StageMenu`。
 * 样式、镜像、律动与纸件的显示在设置编辑里改
 *
 * 专辑状态下播放栏上方另有时间轴（`ShelfAxis`），平面封面为它在下方多让出一截；时间轴可在设置编辑里关掉。
 * 播放栏里有歌词工具键，点开是歌词面板，侧栏没显示歌词时一起换到歌词；放不下侧栏时看不到歌词，这颗键换成桌面歌词键
 */
export function JewelCaseStage({ leaving }: { readonly leaving: boolean }) {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  useLayoutEffect(() => loadPaperShow(store), [store]);
  const style = useAtomValueRawSync(styleAtom);
  // 平面封面不镜像，侧栏总在右边
  const mirror = useAtomValueRawSync(mirrorAtom) && style !== 'flat';
  const groove = useAtomValueRawSync(grooveAtom);
  // 设置编辑开着时 Esc 是「完成」，舞台不先合上盒子、回到正在播放的那只
  const editing = useAtomValueRawSync(editOpenAtom);
  const onBlank = useBlankClick(editing);
  const sortMenu = useShelfSortMenu();
  const earlier = useAtomValueRawSync(upEarlierAtom);
  const upNext = useAtomValueRawSync(upNextAtom);
  const albumsOn = useAtomValueRawSync(contentAtom) === 'albums';
  const live = useAtomValueRawSync(stageItemsAtom);
  const pending = useAtomValueRawSync(caseItemsPendingAtom);
  // 起播期间与换曲后两边重读的那几十毫秒里沿用上一份条目表，换曲后只动一次
  const settled = useSettledItems(
    live,
    !albumsOn && (earlier.refreshing || upNext.refreshing),
    !albumsOn && pending,
  );
  const items = settled.length ? settled : live;
  const { entries: queueEntries, extras } = useQueueEntries(items);
  const play = usePlayItem(extras);
  const shelf = useAlbumShelf(albumsOn);
  const entries = albumsOn ? shelf.entries : queueEntries;
  const filtering = useAtomValueRawSync(shelfQueryAtom) !== '';
  const side = useJewelCaseSide(style !== 'flat');
  const stage = useRef<JewelCaseHandle>(null);
  // 给时间轴的入口保持同一个函数：换选中项时舞台重渲染，时间轴不跟着重画那一百多根刻度
  const selectAt = useCallback((index: number) => stage.current?.select(index), []);
  // 时间轴只在专辑状态有，可以在设置编辑的「显示」里关掉；平面封面只在它显示时为它让位
  const axisOn = useAtomValueRawSync(axisAtom) && albumsOn;
  const [draggingAxis, setDraggingAxis] = useState(false);
  const below = axisOn ? SHELF_AXIS_RESERVE : 0;
  const feed = useBeatFeed({ accents: groove && style !== 'flat' });
  // 倾侧要数得出拍，只有鼓点的曲目不律动
  const beats = feed && feed.bpm > 0 ? feed : null;
  const [sidebar] = useSidebarMenuItems(!side.open);
  // 歌词本飞出时播放栏与侧栏随飞行进度淡出，放回时淡入；逐帧直接写样式，不重渲染舞台
  const bar = useRef<HTMLDivElement>(null);
  const fadeBar = (amount: number) => {
    side.pose.setVeil(amount);
    const element = bar.current;
    if (!element) return;
    element.style.opacity = String(1 - amount);
    element.inert = amount > 0;
  };
  const menu = useStageMenu({ albumsOn, items, extras, shelf, play });
  /** 盒子命令之后是「排序」（专辑状态才有）与侧栏的开合 */
  const stageCommands = (lead: readonly ContextMenuEntry[]): ContextMenuEntry[] => [
    ...lead,
    ...(albumsOn ? [sortMenu] : []),
    ...(side.fits ? [sidebar] : []),
  ];
  // 平面封面浏览别处时，封面下给出选中的是哪一首（同一张专辑的几首封面相同，正在播放的那首播放栏里已经有）、
  // 专辑状态下是哪一张。CD 盒样式的选中信息贴在左上，镜像时右上。
  // 信息行随选中那张为侧栏让位横移，不随律动倾侧与顶起。横移变了才有回报，信息行挂上时补写最近一次的值。
  // 展开曲目表或拖着转时封面离开原位，信息行藏起，曲目表上已有专辑与署名
  const frame = useSceneFrame();
  const browsing = useAtomValueRawSync(sceneBrowsingAtom);
  const [engaged, setEngaged] = useState(false);
  const infoShown = style === 'flat' && !albumsOn && browsing && !engaged && !leaving;
  const { cover, top } = coverflowLayout({ ...frame, below });
  const infoShift = useRef(0);
  const info = useRef<HTMLDivElement | null>(null);
  const attachInfo = useCallback((element: HTMLDivElement | null) => {
    info.current = element;
    element?.style.setProperty('translate', `${infoShift.current}px 0`);
  }, []);
  const onShift = (x: number) => {
    infoShift.current = x;
    info.current?.style.setProperty('translate', `${x}px 0`);
  };
  const standIn = useStandIn(style === 'flat', leaving, below);
  const [lyricsMenu, setLyricsMenu] = useState(false);
  // 入场前侧栏已经开着时，中间那张一开始就在让位后的位置
  const sideOpen = side.fits && side.open && !leaving;
  const frameStyle: CSSProperties & Record<`--${string}`, string> = {
    '--cf-cover': `${cover}px`,
    '--cf-top': `${top}px`,
    '--cf-bar': `${BAR_HEIGHT}px`,
  };
  return (
    <SurfaceFrame className={styles.stage} style={frameStyle} data-stage="coverflow">
      <JewelCase
        ref={stage}
        entries={entries}
        content={albumsOn ? 'albums' : 'queue'}
        draggingAxis={axisOn && draggingAxis && style !== 'flat' && !leaving}
        sourceWindow={
          albumsOn
            ? undefined
            : (selected, reach) => <QueueWindow items={items} selected={selected} reach={reach} />
        }
        leaving={leaving}
        onPlay={albumsOn ? shelf.play : play}
        onMenu={menu.open}
        onBooklet={fadeBar}
        style={style}
        mirror={mirror}
        side={{ open: sideOpen, width: side.reserve }}
        onSide={side.onSide}
        onShift={onShift}
        onEngaged={setEngaged}
        onBlank={editing ? onBlank : undefined}
        standIn={standIn.scene}
        beats={beats}
        groove={groove}
        escape={!editing}
        below={below}
      />
      {albumsOn && !leaving && entries.length === 0 && shelf.state.status === 'ready' && (
        <div className={styles.empty}>{t(filtering ? 'album.noMatch' : 'album.empty')}</div>
      )}
      {albumsOn && !leaving && entries.length === 0 && shelf.state.status === 'failed' && (
        <div className={styles.empty}>{t('album.readFailed')}</div>
      )}
      <JewelCaseSide side={side} />
      <div ref={bar} className={styles.bar}>
        {standIn.mounted && (
          <div
            ref={standIn.claim}
            className={styles.standIn}
            data-shown={standIn.shown || undefined}
            style={{
              translate: `${sideOpen ? -side.reserve / 2 : 0}px 0`,
              backgroundImage: standIn.url ? `url(${JSON.stringify(standIn.url)})` : undefined,
            }}
          />
        )}
        {/* 共享视图过渡标识只挂在显示着的那一份上；退场时预设的主副标题已经回来，这一份当帧撤掉 */}
        {style === 'flat' && !leaving && (
          <div
            ref={attachInfo}
            className={styles.info}
            data-shown={albumsOn || infoShown || undefined}
            style={infoShown ? { viewTransitionName: 'scene-info' } : undefined}
          >
            {albumsOn ? (
              <SelectedInfo entries={entries} hidden={engaged} />
            ) : (
              <TrackInfo size={heightTierOf(frame.height)} />
            )}
          </div>
        )}
        {style !== 'flat' && !leaving && (
          <SelectedInfo entries={entries} corner={mirror ? 'right' : 'left'} />
        )}
        {axisOn && !leaving && (
          <ShelfAxis
            entries={entries}
            sort={shelf.state.sort}
            mirror={mirror}
            dragging={draggingAxis}
            onDraggingChange={setDraggingAxis}
            onSelect={selectAt}
          />
        )}
        <CoverflowBar
          leaving={leaving}
          toolKey={
            side.fits ? (
              <LyricsMenu
                active={frame.visible}
                open={lyricsMenu}
                onOpenChange={(open) => {
                  setLyricsMenu(open);
                  if (open && !side.lyricsShown) side.showLyrics();
                }}
              >
                <LyricsToolsKey open={lyricsMenu} />
              </LyricsMenu>
            ) : undefined
          }
        />
      </div>
      <StageMenu
        request={menu.request}
        items={items}
        extras={extras}
        shelf={shelf}
        withStage={stageCommands}
        onClose={menu.close}
      />
      {!leaving && <JewelCaseSideKey side={side} mirror={mirror} />}
      {!leaving && <ContentTabs />}
      {/* 在舞台之后挂上，Esc 的同层命令才排在舞台之前接 */}
      {albumsOn && !leaving && <ShelfSearch engaged={engaged} />}
    </SurfaceFrame>
  );
}
