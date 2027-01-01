import { Button, mergeClasses } from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import {
  PanelLeft20Filled,
  PanelLeft20Regular,
  PanelRight20Filled,
  PanelRight20Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { selectAtom } from 'jotai/vanilla/utils';
import { type CSSProperties, useCallback, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { translateAtom } from '../../i18n/locale.ts';
import { NavKeyTray, useNavKeyStyles } from '../../kit/NavKeyTray.tsx';
import { SegmentedTabs } from '../../kit/SegmentedTabs.tsx';
import { useService } from '../../kit/useService.ts';
import { lyricsKey } from '../../lyrics/lyricsService.ts';
import { reducedMotionAtom } from '../../motion/reducedMotion.ts';
import { currentTrackAtom } from '../../playback/playback.ts';
import { playbackConnectedAtom } from '../../playback/playerAtoms.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { tintPalette } from '../../theme/playerTint.ts';
import { usePlayerAccent } from '../../theme/usePlayerTint.ts';
import { DISTANCE } from '../jewel-case/formation.ts';
import { BAR_HEIGHT } from '../scene/coverflowSlots.ts';
import { lyricsAvailability } from '../scene/lyricsAvailability.ts';
import { lyricsSearchOpenAtom } from '../scene/lyricsSearch.ts';
import { sceneStateAtom } from '../scene/sceneActions.ts';
import { useControlSlots, useSceneActions, useSceneFrame } from '../scene/sceneContext.ts';
import { collapseWithoutLyricsPref, sidePairPref } from '../scene/scenePrefs.ts';
import { deriveSceneView, type SceneState, type SceneView } from '../scene/sceneState.ts';
import { fitsPair, JewelCaseSideBody, type SidePage } from './JewelCaseSideBody.tsx';
import { createSidePose, SIDE_EDGE_INSET, type SidePose } from './jewelSidePose.ts';
import styles from './JewelCaseSide.module.css';

/** 舞台不到这么宽时不出侧栏：放不下侧栏与缩小后的展开两页 */
const MIN_STAGE_WIDTH = 1200;
/** 侧栏宽取舞台宽的这么多，限制在下面两个数之间（CSS 像素） */
const WIDTH_SHARE = 0.34;
const MIN_WIDTH = 440;
const MAX_WIDTH = 640;
/** 顶部让开控制层那一行（键离顶 20、高 40）；底边离播放栏 64 */
const TOP = 80;
const BOTTOM_GAP = 64;
/** 顶部页签那一行的高 */
const HEAD = 48;
const PAGES: readonly SidePage[] = ['lyrics', 'queue', 'pair'];
const PAGE_LABELS = {
  lyrics: 'rightCard.page.lyrics',
  queue: 'rightCard.page.queue',
  pair: 'immersive.page.pair',
} as const;

// 只取要的两项：CD 盒逐只浏览时浏览条目每秒换几十次，侧栏与歌词不跟着重渲染
const pageAtom = selectAtom(sceneStateAtom, (state) => state.page);
const sidebarAtom = selectAtom(sceneStateAtom, (state) => state.sidebar);

/** 页签下面内容区的高 */
const bodyHeight = (stageHeight: number) => stageHeight - TOP - BAR_HEIGHT - BOTTOM_GAP - HEAD;

export interface JewelCaseSideState {
  /** 舞台够宽、能出侧栏 */
  readonly fits: boolean;
  readonly open: boolean;
  readonly width: number;
  /** 让出的宽度：栏宽加边距，交给场景让位 */
  readonly reserve: number;
  readonly page: SidePage;
  /** 侧栏正显示歌词。停在歌词页、因没有歌词而自动收起时也算，这时不强制展开 */
  readonly lyricsShown: boolean;
  /** 展开侧栏并显示歌词。同时显示歌词与队列也放得下歌词时，不改页签 */
  showLyrics(): void;
  /** 当前曲目有歌词。换曲读取期间沿用上一首的结果，两段的布局不会先合并再分开 */
  readonly sung: boolean;
  readonly pose: SidePose;
  /** 场景交出的滑出进度：正数在右边，负数在左边 */
  readonly onSide: (shown: number) => void;
  /** 面板挂着：打开着，或收起后还没滑完 */
  readonly present: boolean;
}

/**
 * Coverflow 侧栏的状态：开不开按场景状态的展开方式与当前页推导，与分栏预设同一套（含没有歌词时自动收起的偏好），
 * 历史页按队列显示。同时显示歌词与队列时总有队列可看，不自动收起。
 * 面板靠哪边、滑出几成由场景逐帧交出的进度直接写，不重渲染。`tilted` 为假时面板正对屏幕
 */
export function useJewelCaseSide(tilted: boolean): JewelCaseSideState {
  const store = useStore();
  const actions = useSceneActions();
  const frame = useSceneFrame();
  const page = useAtomValueRawSync(pageAtom);
  const pair = useAtomValueRawSync(sidePairPref.atom);
  const sidebar = useAtomValueRawSync(sidebarAtom);
  const lyrics = useAtomValueRawSync(useService(lyricsKey).state);
  const hasTrack = useAtomValueRawSync(currentTrackAtom) !== null;
  const connected = useAtomValueRawSync(playbackConnectedAtom);
  const searching = useAtomValueRawSync(lyricsSearchOpenAtom);
  const autoCollapse = useAtomValueRawSync(collapseWithoutLyricsPref.atom);
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  const available = lyricsAvailability(lyrics, { hasTrack, connected });
  const [sung, setSung] = useState(available !== 'absent');
  if (available !== 'pending' && sung !== (available === 'present'))
    setSung(available === 'present');
  const fits = frame.width >= MIN_STAGE_WIDTH;
  const layout: SceneState = {
    page: pair ? 'queue' : page,
    sidebar,
    mode: 'coverflow',
    browsed: null,
  };
  const previous = useRef<SceneView | null>(null);
  const view = deriveSceneView(
    layout,
    { lyrics: available, sidebarFits: fits, searching, autoCollapse },
    previous.current,
  );
  useLayoutEffect(() => {
    previous.current = view;
  });
  const open = !view.centered;
  const pairLyrics = pair && sung && fitsPair(bodyHeight(frame.height));
  const showLyrics = () => {
    if (pairLyrics) {
      actions.setSidebar('open');
      return;
    }
    sidePairPref.set(store, false);
    actions.openPage('lyrics');
  };
  const width = Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, frame.width * WIDTH_SHARE)));
  const [present, setPresent] = useState(open);
  if (open && !present) setPresent(true);
  const [pose] = useState(createSidePose);
  useLayoutEffect(() => pose.configure({ tilted, reduced }), [pose, tilted, reduced]);
  const wanted = useRef(open);
  wanted.current = open;
  const onSide = useCallback(
    (shown: number) => {
      pose.setShown(shown);
      if (shown === 0 && !wanted.current) setPresent(false);
    },
    [pose],
  );
  return {
    fits,
    open,
    width,
    reserve: width + SIDE_EDGE_INSET,
    page: pair ? 'pair' : page === 'lyrics' ? 'lyrics' : 'queue',
    lyricsShown: pair ? open && pairLyrics : page === 'lyrics' && sidebar !== 'closed',
    showLyrics,
    sung,
    pose,
    onSide,
    present,
  };
}

export interface JewelCaseSideKeyProps {
  readonly side: Pick<JewelCaseSideState, 'fits' | 'open'>;
  /** 侧栏在舞台左边 */
  readonly mirror: boolean;
}

/**
 * 右上角内容托盘左边的侧栏键：展开或收起侧栏，展开时是按下态。舞台放不下侧栏时隐藏而不卸载：
 * 控制层的挂载点按挂上的先后排列，重新挂上的键会排到内容托盘右边
 */
export function JewelCaseSideKey({ side, mirror }: JewelCaseSideKeyProps) {
  const t = useAtomValueRawSync(translateAtom);
  const actions = useSceneActions();
  const controls = useViewControlStyles();
  const classes = useNavKeyStyles();
  const slots = useControlSlots();
  const Regular = mirror ? PanelLeft20Regular : PanelRight20Regular;
  const Filled = mirror ? PanelLeft20Filled : PanelRight20Filled;
  const key = (
    <NavKeyTray round style={side.fits ? undefined : { display: 'none' }}>
      <Tooltip content={t('immersive.sidebar')} relationship="label">
        <Button
          appearance="subtle"
          shape="circular"
          className={mergeClasses(controls.icon, classes.round)}
          icon={side.open ? <Filled /> : <Regular />}
          aria-pressed={side.open}
          data-side-key
          onClick={() => actions.setSidebar(side.open ? 'closed' : 'open')}
        />
      </Tooltip>
    </NavKeyTray>
  );
  if (!slots) return key;
  return slots.corner ? createPortal(key, slots.corner) : null;
}

/**
 * 内容背后的失焦，由外到内三级，越往里越糊。`side`、`end` 是伸出面板朝舞台一侧与上下两端的距离，`rise`、`fade` 是
 * 这两个方向由无到有的宽度（CSS 像素）。朝舞台一侧收得窄，不碰到旁边的盒子，到文字左缘已经完全糊开。每一级只比外面一级糊一档：清晰的画面与很糊的画面直接叠化时，光斑与文字会透出重影
 */
const HAZE = [
  { blur: 4, side: 36, end: 48, rise: 36, fade: 80 },
  { blur: 10, side: 24, end: 34, rise: 40, fade: 90 },
  { blur: 24, side: 12, end: 18, rise: 52, fade: 110 },
] as const;

/** 失焦的几级，最里一级另加封面色的着色。`plain` 为真时不模糊，只留着色 */
function Haze({ plain, pose }: { readonly plain: boolean; readonly pose: SidePose }) {
  const accent = usePlayerAccent();
  // Coverflow 只出现在固定深色的预设场景里
  const tint = accent ? tintPalette(accent, 'dark').surface : undefined;
  return (
    <div
      ref={pose.attachHaze}
      className={styles.haze}
      style={{ '--side-tint': tint } as CSSProperties}
      data-plain={plain || undefined}
      aria-hidden
    >
      {HAZE.map(({ blur, side, end, rise, fade }) => {
        const style: CSSProperties & Record<`--${string}`, string> = {
          '--haze-blur': `${blur}px`,
          '--haze-side': `${-side}px`,
          '--haze-end': `${-end}px`,
          '--haze-rise': `${rise}px`,
          '--haze-fade': `${fade}px`,
        };
        return <div key={blur} className={styles.blur} style={style} />;
      })}
    </div>
  );
}

export interface JewelCaseSideProps {
  readonly side: JewelCaseSideState;
}

/**
 * Coverflow 的侧栏：没有边框与底，内容直接浮在场景里，紧贴内容的背后失焦并着封面色，没有边界。
 * 面板与 CD 盒处在同一个镜头里（透视距离相同、原点都在舞台正中），绕外侧边倾斜。
 * 顶部是「歌词」「队列」「歌词与队列」页签，随控制层闲置淡出，内容常驻
 */
export function JewelCaseSide({ side }: JewelCaseSideProps) {
  return side.fits && side.present ? <SidePanel side={side} /> : null;
}

function SidePanel({ side }: JewelCaseSideProps) {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const frame = useSceneFrame();
  const actions = useSceneActions();
  const { pose } = side;
  const space = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const stage = space.current?.parentElement;
    return stage ? pose.watch(stage) : undefined;
  }, [pose]);
  const height = frame.height - TOP - BAR_HEIGHT - BOTTOM_GAP;
  const body = bodyHeight(frame.height);
  const pages = PAGES.filter((page) => page !== 'pair' || fitsPair(body));
  const select = (page: SidePage) => {
    sidePairPref.set(store, page === 'pair');
    if (page !== 'pair') actions.selectPage(page);
  };
  return (
    <div ref={space} className={styles.space} style={{ perspective: DISTANCE }}>
      <div
        ref={pose.attach}
        className={styles.panel}
        style={{ top: TOP, width: side.width, height }}
        data-jewel-side
      >
        <Haze plain={frame.degraded} pose={pose} />
        <div>
          <div className={styles.head}>
            <SegmentedTabs
              label={t('immersive.pages')}
              size="medium"
              // Coverflow 只出现在固定深色的预设场景里
              scheme="dark"
              value={pages.includes(side.page) ? side.page : 'queue'}
              options={pages.map((page) => ({ value: page, label: t(PAGE_LABELS[page]) }))}
              onChange={select}
            />
          </div>
          <JewelCaseSideBody page={side.page} sung={side.sung} height={body} />
        </div>
      </div>
    </div>
  );
}
