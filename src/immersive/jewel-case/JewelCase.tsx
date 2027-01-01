import {
  Book16Regular,
  BookOpen16Regular,
  FlipHorizontal16Regular,
  Notebook16Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { atom, type Atom } from 'jotai/vanilla';
import {
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type Ref,
  type WheelEvent,
} from 'react';
import {
  animatedCoverAtom,
  coverPausedAtom,
  wantAnimatedCover,
} from '../../covers/animatedCover.ts';
import { playingMotionAtom, wantPlayingMotion } from '../../covers/motionCover.ts';
import { trackArtworkKey } from '../../covers/trackArtwork.ts';
import { artworkRequestSize } from '../../host/artworkSize.ts';
import { settle } from '../../host/hostCall.ts';
import { miniOnlyAtom } from '../../host/miniWindow.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { pluralAtom } from '../../i18n/plural.ts';
import type { ContextMenuEntry } from '../../kit/context-menu/contextMenuItems.ts';
import { useService } from '../../kit/useService.ts';
import { reducedMotionAtom } from '../../motion/reducedMotion.ts';
import { useCommand } from '../../nav/useCommand.ts';
import { keyHint } from '../../nav/commandRegistry.ts';
import { COVERFLOW_KEYS } from '../../nav/immersiveViewKeys.ts';
import { currentTrackAtom } from '../../playback/playback.ts';
import { trackKeyOf } from '../../playback/playbackContract.ts';
import { playingAudibleAtom } from '../../playback/playingTrack.ts';
import { queueCoverUrlsAtom } from '../../playback/queue/queueCovers.ts';
import type { RowPoint } from '../../playback/queue/QueueRow.tsx';
import { createWheelStepper } from '../../playback/volume/wheelSteps.ts';
import { durationText } from '../../table/cellText.ts';
import { coverflowLayout } from '../scene/coverflowSlots.ts';
import { sceneStateAtom } from '../scene/sceneActions.ts';
import { useSceneActions, useSceneFrame } from '../scene/sceneContext.ts';
import { spinAtom, type CoverflowStyle } from './arrangement.ts';
import type { BookletPage } from './booklet.ts';
import { Booklet } from './Booklet.tsx';
import { loadCaseModel } from './caseModel.ts';
import type { CaseMotion } from './coverMotion.ts';
import { CaseOptions } from './CaseOptions.tsx';
import { caseTableOf, type SceneBox } from './caseTable.ts';
import styles from './JewelCase.module.css';
import {
  HERO_SCALE,
  artReach,
  PAGE_SCALE,
  createJewelScene,
  type JewelScene,
} from './jewelScene.ts';
import { paperShowAtom } from './papers.ts';
import { dropBooklet, findBooklet } from './scanFolder.ts';
import { DISTANCE, MM } from './formation.ts';
import type { BeatFeed } from '../scene/beatFeed.ts';
import { TrackPage, type PageRow } from './TrackPage.tsx';
import { useCaseCovers } from './useCaseCovers.ts';
import { useSectionKeys } from './useSectionKeys.ts';
import { FACT_GAP } from '../../kit/factGap.ts';

/** 展开后显示在盒子上的曲目表 */
export interface CasePage {
  readonly title: string;
  readonly byline: string;
  readonly rows: readonly PageRow[];
  /** 各行时长之和（秒） */
  readonly duration: number;
}

/** 舞台上的一只盒子，不限定其内容类型 */
export interface CaseEntry extends SceneBox {
  readonly page: CasePage;
  /** 供读屏软件朗读的名称 */
  readonly label: string;
  /** 选中项不是正在播放的盒子时，`SelectedInfo` 显示的标题与副信息 */
  readonly info: { readonly title: string; readonly detail: string };
  /** 所在分节的标签，相邻且标签相同的条目属于同一节。内容不分节时省略 */
  readonly section?: string;
}

export interface JewelCaseHandle {
  /** 选中指定序号的盒子，效果与使用滚轮、方向键浏览相同 */
  select(index: number): void;
}

const selectedAtom = atom(-1);
/** 舞台当前选中的盒子序号，舞台未挂载时为 -1。需要此值的组件应直接订阅，避免舞台外层随之重新渲染 */
export const caseSelectedAtom: Atom<number> = atom((get) => get(selectedAtom));

const NO_ROWS: readonly PageRow[] = [];

/** 由文字计算色相（0 到 1）。文字相同时结果相同，使同一张专辑始终采用同一颜色 */
export function hueOfText(text: string): number {
  let hash = 0;
  for (const char of text) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  return (hash % 360) / 360;
}
/** 封面边长（毫米），用于按选中项放大后的尺寸计算取图大小 */
const COVER_MM = 121;
/** 浏览其他盒子时，切歌前无操作的时间达到此值（毫秒）才跟随新曲目 */
const AWAY_MS = 30_000;
/** 选中项停留达到此时长（毫秒）后才查找歌词本，滚动经过的盒子不查找 */
const BOOKLET_SETTLE_MS = 400;
/** 取出歌词本后，背后三维舞台的虚化半径（CSS 像素） */
const BOOKLET_BLUR = 4;

export interface JewelCaseProps {
  readonly ref?: Ref<JewelCaseHandle>;
  /** 每项对应一只盒子，按顺序排列 */
  readonly entries: readonly CaseEntry[];
  /** 条目的内容类型。改变时整串盒子先退场，再以新条目入场 */
  readonly content: string;
  /** 快拖时间轴时只推迟新封面的请求，选择和画面仍逐帧更新 */
  readonly draggingAxis: boolean;
  /**
   * 选中项或创建盒子的范围改变时在舞台中渲染，用于使条目的来源预先读取并保留选中项附近的数据。渲染的内容不显示。
   * `reach` 是选中项前后各创建的盒子数
   */
  readonly sourceWindow?: (selected: number, reach: number) => ReactNode;
  /** 是否正在退出此模式，为 true 时退场 */
  readonly leaving: boolean;
  /** 请求播放。参数是盒子的键，或曲目表中一行的键。目标正在播放时同样会调用，用于切换暂停 */
  readonly onPlay: (key: string) => void;
  /**
   * 在盒子上打开菜单。`key` 是盒子的键，`lead` 是盒子自身的命令，应排在内容命令之前。
   * 从曲目表的一行打开时，`row` 是该行的键
   */
  readonly onMenu: (
    key: string,
    at: RowPoint,
    lead: readonly ContextMenuEntry[],
    row?: string,
  ) => void;
  /** 歌词本取出的进度：0 为在盒子中，1 为已到达版面。外层据此淡出播放栏 */
  readonly onBooklet?: (amount: number) => void;
  /** 样式与是否左右镜像。改变时整串盒子先退场，再按新队形入场。镜像时侧栏在左侧 */
  readonly style: CoverflowStyle;
  readonly mirror: boolean;
  /** 侧栏是否展开，以及占用的宽度（CSS 像素，含边距）。省略时没有侧栏 */
  readonly side?: { readonly open: boolean; readonly width: number };
  /** 侧栏滑出的进度：0 为收起，1 为在右侧展开，-1 为在左侧展开。侧栏应按此值定位，与盒子的让位保持同步 */
  readonly onSide?: (shown: number) => void;
  /** 点击空白处，且没有展开的盒子可合上。省略时这样的点击不起作用 */
  readonly onBlank?: (event: MouseEvent) => void;
  /** 选中的盒子为侧栏让位的横移量（CSS 像素，向右为正），改变时调用 */
  readonly onShift?: (x: number) => void;
  /** 选中的盒子进入查看状态（展开、翻到背面或拖动旋转）时传入 true，离开时传入 false */
  readonly onEngaged?: (engaged: boolean) => void;
  /** 挂载时提供则以网页中的临时封面代替中间的盒子入场。`held` 为 true 期间舞台不绘制该盒子，开始绘制时调用 `onShown` */
  readonly standIn?: { readonly held: boolean; readonly onShown: () => void };
  /** 当前曲目的节拍数据。无法跟踪节拍时为 null，盒子自由摆动 */
  readonly beats?: BeatFeed | null;
  /** 是否开启律动，包括自由摆动、随拍倾侧与鼓点顶起，缺省开启 */
  readonly groove?: boolean;
  /** 是否由舞台处理 Esc（合上盒子、恢复跟随），缺省处理。为 false 时 Esc 由外层处理 */
  readonly escape?: boolean;
  /** 平面封面下方除标题与底部预留高度外，再让出的高度（CSS 像素），缺省为 0 */
  readonly below?: number;
}

/**
 * Coverflow 的三维舞台。每个条目对应一只 CD 盒，排成螺旋阶梯或横排书架，也可以显示为平面封面。
 * 正在播放的条目改变时，整串盒子滚动到新的条目
 *
 * 操作方式
 *
 * - 滚轮、左右方向键、点击其他盒子或在盒子以外的地方横向拖动：更换选中项。拖动时盒子跟着指针走，
 *   松手时按速度再滑几只。方向键以画面方向为准，镜像时左右对调。首尾与按节跳转见 `useSectionKeys`
 * - 点击选中的盒子或按 Enter：展开或合上。展开后也可以点击空白处或按 Esc 合上
 * - 按住选中的盒子拖动：旋转查看。按 F 或横向拖动超过阈值时翻面
 * - 右键或菜单键：打开菜单。在选中的盒子或其曲目表上打开时，菜单顶部为开合与翻面命令
 * - 合着时按 Esc：正在浏览其他盒子时恢复跟随，其余情况由外层处理
 *
 * 平面封面没有歌词本，点击选中的封面或按 Enter 时请求播放，曲目表从右键菜单展开，有封底图时才能翻面
 *
 * 选中项的更换规则
 *
 * - 展开、翻到背面或拖动期间保持选中，切歌不影响。结束后，浏览中的停在所浏览的盒子上，否则跟随正在播放的盒子
 * - 浏览其他盒子时不会自动返回。合着时按 Esc，或点击正在播放的盒子，恢复跟随
 * - 从某只盒子开始播放后先停在该盒子上，它成为正在播放的盒子后恢复跟随
 * - 切歌时，距上次更换选中项已满 `AWAY_MS` 的也恢复跟随
 *
 * 选中的盒子所在的专辑目录中有歌词本时，菜单提供取出歌词本。取出期间保持选中，舞台不响应输入。
 * 开始放回后舞台恢复响应，此时进行任何操作都会立即收好歌词本
 */
export function JewelCase({
  ref,
  entries,
  content,
  draggingAxis,
  sourceWindow,
  leaving,
  onPlay,
  onMenu,
  onBooklet,
  style,
  mirror,
  side,
  onSide,
  onShift,
  onEngaged,
  onBlank,
  standIn,
  beats = null,
  groove = true,
  escape = true,
  below = 0,
}: JewelCaseProps) {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const store = useStore();
  const sceneFrame = useSceneFrame();
  const frame = useMemo(
    () => ({ width: sceneFrame.width, height: sceneFrame.height, below }),
    [sceneFrame.width, sceneFrame.height, below],
  );
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const playing = useAtomValueRawSync(playingAudibleAtom);
  const spin = useAtomValueRawSync(spinAtom);
  const { browsed } = useAtomValueRawSync(sceneStateAtom);
  const sceneActions = useSceneActions();
  const artwork = useService(trackArtworkKey);
  const root = useRef<HTMLDivElement>(null);
  // 键盘焦点位于供读屏软件使用的列表上，方向键仍由舞台处理
  const options = useRef<HTMLDivElement>(null);
  const optionsId = useId();
  const canvas = useRef<HTMLCanvasElement>(null);
  const page = useRef<HTMLDivElement>(null);
  // 创建后即设置 `staged`，着色器编译完成后才设置 `scene`。编译期间已传入条目，以便提前读取封面并印刷书脊
  const [staged, setStaged] = useState<JewelScene | null>(null);
  const [scene, setScene] = useState<JewelScene | null>(null);
  const [listed, setListed] = useState(-1);
  const [stepper] = useState(createWheelStepper);
  const papers = useAtomValueRawSync(paperShowAtom);
  // 正在播放的盒子有动态封面时逐帧播放，与其他位置一致：本地是动图，在线是所属专辑的短片
  const miniOnly = useAtomValueRawSync(miniOnlyAtom);
  useEffect(() => (miniOnly ? undefined : wantAnimatedCover(store)), [miniOnly, store]);
  useEffect(() => (miniOnly ? undefined : wantPlayingMotion(store)), [miniOnly, store]);
  const animated = useAtomValueRawSync(animatedCoverAtom);
  const clip = useAtomValueRawSync(playingMotionAtom);
  const clipKey = trackKeyOf(useAtomValueRawSync(currentTrackAtom));
  const paused = useAtomValueRawSync(coverPausedAtom);
  // 短片暂停时停在当前画面，看不见时也停下；动图停不下来，只能撤掉
  const frozen = paused || !sceneFrame.visible;
  const motion = useMemo<CaseMotion | null>(() => {
    if (miniOnly) return null;
    if (clip) return { key: clipKey, url: clip, video: true, paused: frozen };
    return animated && !paused ? { ...animated, video: false, paused: false } : null;
  }, [miniOnly, clip, clipKey, frozen, animated, paused]);

  // 保持选中的盒子以身份标识，更换条目后键改变时仍可识别
  const [held, setHeld] = useState<string | null>(null);
  // 选中的盒子是否处于查看状态，放回歌词本时据此决定是否继续保持选中
  const engaged = useRef(false);
  // 同一次渲染内连续触发多次滚轮时，也能读取到最新的保持目标
  const heldNow = useRef(held);
  const ratio = typeof window === 'undefined' ? 1 : window.devicePixelRatio;
  // 平面封面按选中项的显示尺寸取图，CD 盒按选中项放大后的尺寸取图
  const coverSize = artworkRequestSize(
    style === 'flat' ? coverflowLayout(frame).cover : COVER_MM * MM * HERO_SCALE,
    ratio,
  );
  const table = useMemo(() => caseTableOf(entries, coverSize), [entries, coverSize]);
  const selected = table.select(held, browsed);
  const currentAt = table.current;
  const browsedAt = table.at(browsed) ?? -1;
  // 浏览的盒子成为正在播放的盒子，或不在条目表中时，恢复跟随
  useEffect(() => {
    if (browsed !== null && (browsedAt < 0 || browsedAt === currentAt)) sceneActions.browse(null);
  }, [browsed, browsedAt, currentAt, sceneActions]);
  // 最近一次更换选中项的时刻，切歌时据此判断用户是否仍在操作
  const touched = useRef(0);
  // 只在正在播放的条目换成另一条目时处理。该条目被筛选隐藏后又重新出现，不视为切歌
  const currentKey = entries[currentAt]?.key ?? null;
  const lastCurrent = useRef(currentKey);
  useEffect(() => {
    if (currentKey === null || currentKey === lastCurrent.current) return;
    lastCurrent.current = currentKey;
    if (store.get(sceneStateAtom).browsed === null) return;
    if (performance.now() - touched.current >= AWAY_MS) sceneActions.browse(null);
  }, [currentKey, store, sceneActions]);
  useLayoutEffect(() => store.set(selectedAtom, selected), [store, selected]);
  useLayoutEffect(() => () => store.set(selectedAtom, -1), [store]);
  const latest = useRef(entries);
  latest.current = entries;
  const frameNow = useRef(frame);
  frameNow.current = frame;
  const styleNow = useRef({ style, mirror });
  styleNow.current = { style, mirror };
  const onSideNow = useRef(onSide);
  onSideNow.current = onSide;
  const onShiftNow = useRef(onShift);
  onShiftNow.current = onShift;
  const onEngagedNow = useRef(onEngaged);
  onEngagedNow.current = onEngaged;
  const standInNow = useRef(standIn);
  standInNow.current = standIn;
  // `select` 定义在下文，每次渲染后填入
  const onPanNow = useRef<(index: number) => void>(null);

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    let alive = true;
    let created: JewelScene | null = null;
    void loadCaseModel().then((pieces) => {
      if (!alive) return;
      created = createJewelScene(element, pieces, {
        onListed: setListed,
        onEngaged: (index) => {
          engaged.current = index >= 0;
          heldNow.current = index < 0 ? null : (latest.current[index]?.id ?? null);
          setHeld(heldNow.current);
          onEngagedNow.current?.(index >= 0);
        },
        onPan: (index) => onPanNow.current?.(index),
        hostArt: async (source, type, size) => {
          const answer = await settle(() => artwork.urlOf(source, type, { maxSize: size }));
          return answer?.success && answer.available && answer.dataUrl ? answer.dataUrl : null;
        },
        ...styleNow.current,
        onSide: (shown) => onSideNow.current?.(shown),
        onShift: (x) => onShiftNow.current?.(x),
        onHeroShown: () => standInNow.current?.onShown(),
      });
      // 先设置 canvas 尺寸再编译着色器，使绘图缓冲在入场之前完成分配
      const prepared = created;
      prepared.resize(frameNow.current);
      setStaged(prepared);
      void prepared.prepare().then(() => {
        if (alive) setScene(prepared);
      });
    });
    return () => {
      alive = false;
      created?.dispose();
      setStaged(null);
      setScene(null);
    };
  }, [artwork]);

  const reach = artReach(style);
  useCaseCovers({
    entries: miniOnly ? [] : entries,
    selected,
    reach,
    size: coverSize,
    dragging: draggingAxis,
    scene: staged,
  });
  // 封面陆续到达时只唤醒舞台。一次取图不应重建整架条目，也不应重排读屏列表
  useLayoutEffect(() => {
    if (!staged) return;
    const sync = () => staged.setCoverUrls(store.get(queueCoverUrlsAtom));
    const release = store.sub(queueCoverUrlsAtom, sync);
    sync();
    return release;
  }, [staged, store]);
  const filled = useRef(content);
  useLayoutEffect(() => {
    if (!staged) return;
    if (filled.current === content) staged.setBoxes(table, selected);
    else staged.refill(table, selected);
    filled.current = content;
  }, [staged, table, selected, content]);
  useLayoutEffect(() => staged?.arrange(style, mirror), [staged, style, mirror]);
  useLayoutEffect(() => staged?.setAnimatedCover(motion), [staged, motion]);
  const sideOpen = side?.open ?? false;
  const sideWidth = side?.width ?? 0;
  useLayoutEffect(
    () => staged?.setSide(sideOpen, sideWidth, mirror),
    [staged, sideOpen, sideWidth, mirror],
  );
  useLayoutEffect(() => scene?.resize(frame), [scene, frame]);
  useLayoutEffect(
    () => staged?.setVisible(sceneFrame.visible, miniOnly),
    [staged, sceneFrame.visible, miniOnly],
  );
  useLayoutEffect(() => staged?.setReduced(reduced), [staged, reduced]);
  useLayoutEffect(() => scene?.setSway(playing), [scene, playing]);
  useLayoutEffect(() => scene?.setBeats(beats), [scene, beats]);
  useLayoutEffect(() => scene?.setGroove(groove), [scene, groove]);
  useLayoutEffect(() => scene?.setSpin(spin), [scene, spin]);
  useLayoutEffect(() => scene?.setPapers(papers), [scene, papers]);
  useLayoutEffect(() => scene?.setPage(page.current), [scene]);
  useLayoutEffect(() => {
    if (!scene) return;
    if (leaving) scene.leave();
    else scene.enter(standInNow.current !== undefined);
  }, [scene, leaving]);
  const heroHeld = standIn?.held ?? false;
  useLayoutEffect(() => scene?.holdHero(heroHeld), [scene, heroHeld]);
  // 挂载后将焦点移到舞台，使其接收方向键
  useLayoutEffect(() => options.current?.focus({ preventScroll: true }), []);

  // 选中项停稳后查找歌词本，据此决定菜单是否提供取出歌词本。平面封面没有歌词本
  const flat = style === 'flat';
  const selectedFile = flat ? '' : (entries[selected]?.file ?? '');
  const [found, setFound] = useState<{
    readonly file: string;
    readonly pages: readonly BookletPage[];
  } | null>(null);
  useEffect(() => {
    if (!selectedFile) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void findBooklet(selectedFile, controller.signal).then((pages) => {
        if (!controller.signal.aborted) setFound({ file: selectedFile, pages });
      });
    }, BOOKLET_SETTLE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [selectedFile]);
  const bookletPages = found?.file === selectedFile ? found.pages : [];
  const [booklet, setBooklet] = useState<{
    readonly file: string;
    readonly pages: readonly BookletPage[];
  } | null>(null);
  // 是否正在放回歌词本。放回途中舞台恢复响应，进行任何操作都会立即收好歌词本
  const [closing, setClosing] = useState(false);
  const out = booklet !== null && !leaving;
  const reading = out && !closing;
  /** 取出歌词本，并保持选中当前的盒子。盒盖内的纸张在小册子离开后才隐藏 */
  const takeOut = () => {
    if (!scene || bookletPages.length === 0) return;
    heldNow.current = entries[selected]?.id ?? null;
    setHeld(heldNow.current);
    setClosing(false);
    setBooklet({ file: selectedFile, pages: bookletPages });
  };
  /**
   * 按歌词本取出的进度虚化三维舞台，并通知调用方。虚化通过 canvas 的 filter 实现。
   * 若在歌词本的背景层使用 backdrop-filter，首次取出时显卡需要编译着色器，会产生卡顿
   */
  const fadeStage = (amount: number) => {
    const view = canvas.current;
    if (view) view.style.filter = amount > 0 ? `blur(${(BOOKLET_BLUR * amount).toFixed(2)}px)` : '';
    onBooklet?.(amount);
  };
  /** 收好歌词本并恢复盒盖内的纸张。选中的盒子不在查看状态时，不再保持选中 */
  const putAway = () => {
    scene?.lend(0);
    scene?.yieldReads(false);
    fadeStage(0);
    setBooklet(null);
    setClosing(false);
    if (!engaged.current) {
      heldNow.current = null;
      setHeld(null);
    }
    options.current?.focus({ preventScroll: true });
  };
  // 退出沉浸视图时立即收好歌词本，不播放放回动画
  useEffect(() => {
    if (leaving && booklet) putAway();
  });
  // 内容类型改变时立即收好歌词本，并不再保持选中
  const shownContent = useRef(content);
  const letGo = () => {
    heldNow.current = null;
    setHeld(null);
  };
  useEffect(() => {
    if (shownContent.current === content) return;
    shownContent.current = content;
    if (booklet) putAway();
    letGo();
  });
  /** 放回途中有操作时立即收好歌词本，该操作仍由舞台处理 */
  const finishPutBack = () => {
    if (out && closing) putAway();
  };

  /**
   * 选中指定序号的盒子。选中正在播放的盒子时恢复跟随，超出两端时播放回弹动画。
   * 处于保持选中状态时，保持目标随之更换，因此在展开状态下滚动时，落点的盒子会预先展开
   */
  const select = (index: number) => {
    touched.current = performance.now();
    const entry = latest.current[index];
    if (!entry) {
      scene?.goTo(index);
      return;
    }
    if (heldNow.current !== null) {
      heldNow.current = entry.id;
      setHeld(heldNow.current);
    }
    sceneActions.browse(entry.current ? null : entry.key);
  };
  const selectedNow = () => table.select(heldNow.current, store.get(sceneStateAtom).browsed);
  const step = (delta: number) => select(selectedNow() + delta);
  useImperativeHandle(ref, () => ({ select }));
  /** 开始播放，并停在该盒子上，直到它成为正在播放的盒子。键属于曲目表中的一行、没有对应的盒子时，停在选中的盒子上 */
  const playKey = (key: string) => {
    const stay = latest.current[table.at(key) ?? selectedNow()];
    sceneActions.browse(stay && !stay.current ? stay.key : null);
    onPlay(key);
  };
  const playSelected = () => {
    const key = latest.current[selectedNow()]?.key;
    if (key !== undefined) playKey(key);
  };

  const listening = () =>
    !leaving && !reading && (root.current?.contains(document.activeElement) ?? false);
  useCommand({
    id: 'immersive.jewelCase.left',
    layer: 'widget',
    keys: COVERFLOW_KEYS.left,
    enabled: listening,
    run: () => step(mirror ? 1 : -1),
  });
  useCommand({
    id: 'immersive.jewelCase.right',
    layer: 'widget',
    keys: COVERFLOW_KEYS.right,
    enabled: listening,
    run: () => step(mirror ? -1 : 1),
  });
  useCommand({
    id: 'immersive.jewelCase.open',
    layer: 'widget',
    keys: COVERFLOW_KEYS.open,
    enabled: () => listening() && !(page.current?.contains(document.activeElement) ?? false),
    run: () => (flat ? playSelected() : scene?.setOpen(!scene.open)),
  });
  useCommand({
    id: 'immersive.jewelCase.flip',
    layer: 'widget',
    keys: COVERFLOW_KEYS.flip,
    enabled: () => listening() && (scene?.canFlip ?? false),
    run: () => scene?.toggleFlip(),
  });
  useSectionKeys({
    enabled: () => listening() && !(page.current?.contains(document.activeElement) ?? false),
    entries: () => latest.current,
    selected: selectedNow,
    select,
  });
  // 展开时合上盒子，合着时恢复跟随正在播放的盒子
  useCommand({
    id: 'immersive.jewelCase.close',
    layer: 'gesture',
    keys: [{ key: 'Escape' }],
    enabled: () =>
      escape &&
      !leaving &&
      !reading &&
      ((scene?.open ?? false) || (store.get(sceneStateAtom).browsed !== null && currentAt >= 0)),
    run: () => {
      if (scene?.open) scene.setOpen(false);
      else sceneActions.browse(null);
    },
  });

  const inPage = (target: EventTarget) =>
    target instanceof Node && (page.current?.contains(target) ?? false);

  /**
   * 开合与翻面等命令，按选中的盒子当前的状态给出。
   * 平面封面的开合为展开与收起曲目表（Enter 用于播放），只在有封底图且合着时提供翻面
   */
  const caseCommands = (): ContextMenuEntry[] => {
    if (!scene) return [];
    const { open, flipped } = scene;
    const flip: ContextMenuEntry = {
      kind: 'command',
      id: 'jewel-flip',
      label: t(flipped ? 'immersive.jewelCase.flipFront' : 'immersive.jewelCase.flipBack'),
      icon: <FlipHorizontal16Regular />,
      keys: keyHint(COVERFLOW_KEYS.flip),
      onSelect: () => scene.toggleFlip(),
    };
    if (flat)
      return [
        {
          kind: 'command',
          id: 'jewel-open',
          label: t(open ? 'immersive.coverflow.hideTracks' : 'immersive.coverflow.showTracks'),
          icon: open ? <Book16Regular /> : <BookOpen16Regular />,
          onSelect: () => scene.setOpen(!open),
        },
        ...(scene.canFlip ? [flip] : []),
      ];
    return [
      {
        kind: 'command',
        id: 'jewel-open',
        label: t(open ? 'immersive.jewelCase.close' : 'immersive.jewelCase.open'),
        icon: open ? <Book16Regular /> : <BookOpen16Regular />,
        keys: keyHint(COVERFLOW_KEYS.open),
        onSelect: () => scene.setOpen(!open),
      },
      flip,
      ...(bookletPages.length > 0
        ? [
            {
              kind: 'command' as const,
              id: 'jewel-booklet',
              label: t('immersive.jewelCase.takeOutBooklet'),
              icon: <Notebook16Regular />,
              onSelect: takeOut,
            },
          ]
        : []),
    ];
  };
  /** 打开第 `index` 只盒子的菜单。`own` 表示在选中的盒子或其曲目表上打开，此时包含开合与翻面等命令 */
  const openMenu = (index: number, at: RowPoint, own: boolean, row?: string) => {
    const entry = latest.current[index];
    if (!entry || leaving) return;
    onMenu(entry.key, at, own ? caseCommands() : [], row);
  };
  /** 指针所在的曲目表行的键，不在行上时为 undefined */
  const rowKeyOf = (target: EventTarget) =>
    target instanceof Element ? target.closest<HTMLElement>('[data-key]')?.dataset.key : undefined;
  /** 指针所在的曲目表行对应的盒子序号。该行没有对应的盒子，或指针不在行上时，为选中的盒子 */
  const pageIndexOf = (target: EventTarget) => {
    const key = rowKeyOf(target);
    return table.at(key ?? null) ?? selectedNow();
  };
  useCommand({
    id: 'immersive.jewelCase.menu',
    layer: 'widget',
    keys: [{ key: 'ContextMenu' }, { key: 'F10', shift: true }],
    enabled: listening,
    run: () => {
      const focused = document.activeElement;
      const row = focused && inPage(focused) ? focused : null;
      const box = (row ?? root.current)?.getBoundingClientRect();
      if (!box) return;
      const at = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
      openMenu(row ? pageIndexOf(row) : selectedNow(), at, true, row ? rowKeyOf(row) : undefined);
    },
  });

  onPanNow.current = (index) => {
    if (index !== selectedNow()) select(index);
  };

  const swallow = useRef(false);
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    swallow.current = false;
    if (event.button !== 0 || inPage(event.target) || !scene || reading) return;
    if (scene.press(event.clientX, event.clientY, event.timeStamp)) {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    if (scene?.move(event.clientX, event.clientY, event.timeStamp)) swallow.current = true;
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    if (scene?.release(event.timeStamp)) swallow.current = true;
  };

  // 展开的盒子的曲目表
  const shown = listed >= 0 ? entries[listed]?.page : undefined;
  const count = shown?.rows.length ?? 0;
  const summary = [
    t(plural(count, 'immersive.jewelCase.tracksOne', 'immersive.jewelCase.tracks'), { count }),
    durationText(shown?.duration ?? 0),
  ]
    .filter(Boolean)
    .join(FACT_GAP);
  const stageStyle: CSSProperties & Record<`--${string}`, string> = {
    perspective: `${DISTANCE}px`,
    '--q': `${PAGE_SCALE}px`,
  };

  return (
    <div
      ref={root}
      className={styles.root}
      tabIndex={-1}
      data-scene-element="jewel-case"
      data-key-pass
      onPointerDownCapture={finishPutBack}
      onWheelCapture={finishPutBack}
      onContextMenuCapture={finishPutBack}
      onKeyDownCapture={(event) => {
        if (!out || !closing) return;
        putAway();
        // 放回途中按 Esc 只收好歌词本，不合上盒子，也不恢复跟随
        if (event.key === 'Escape') event.stopPropagation();
      }}
      onWheel={(event: WheelEvent) => {
        // 指针在曲目表上时由曲目表处理滚轮，歌词本自行处理滚轮
        if (inPage(event.target) || reading) return;
        const steps = stepper(event);
        if (steps !== 0) step(-steps);
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      // 捕获丢失而没有抬起或取消事件时也要结束拖动。已结束的拖动再次调用没有效果
      onLostPointerCapture={(event) => void scene?.release(event.timeStamp)}
      onContextMenu={(event) => {
        event.preventDefault();
        // 歌词本中不打开右键菜单
        if (!scene || reading) return;
        const at = { x: event.clientX, y: event.clientY };
        if (inPage(event.target)) {
          openMenu(pageIndexOf(event.target), at, true, rowKeyOf(event.target));
          return;
        }
        const hit = scene.boxAt(at.x, at.y);
        if (hit >= 0) openMenu(hit, at, hit === selectedNow());
      }}
      onClick={(event) => {
        if (swallow.current || inPage(event.target) || !scene || leaving || reading) return;
        if (onBlank && !scene.open && scene.boxAt(event.clientX, event.clientY) < 0) {
          onBlank(event);
          return;
        }
        const hit = scene.tap(event.clientX, event.clientY);
        if (hit >= 0 && hit === selectedNow()) playSelected();
        else if (hit >= 0) select(hit);
      }}
    >
      <canvas ref={canvas} className={styles.view} />
      <CaseOptions ref={options} entries={entries} selected={selected} baseId={optionsId} />
      <div className={styles.stage} style={stageStyle}>
        <TrackPage
          ref={page}
          title={shown?.title ?? ''}
          byline={shown?.byline ?? ''}
          summary={summary}
          rows={shown?.rows ?? NO_ROWS}
          box={entries[listed]?.key}
          onPlay={playKey}
        />
      </div>
      {sourceWindow?.(selected, reach)}
      {out && (
        <Booklet
          key={booklet.file}
          pages={booklet.pages}
          origin={() => scene?.pageMatrix() ?? null}
          onLid={(amount) => scene?.lend(amount)}
          onProgress={fadeStage}
          onBusy={(busy) => scene?.yieldReads(busy)}
          onClosing={() => setClosing(true)}
          onClosed={putAway}
          onDead={() => {
            dropBooklet(booklet.file);
            setFound(null);
            putAway();
          }}
        />
      )}
    </div>
  );
}
