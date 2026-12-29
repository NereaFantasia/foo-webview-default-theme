import { mergeClasses, useFocusFinders } from '@fluentui/react-components';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type RefObject,
} from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { useFullWindowHold } from '../../kit/useFullWindowHold.ts';
import { useService } from '../../kit/useService.ts';
import { browserPanelKey } from '../../nav/browserPanel.ts';
import { mainHistoryAtom } from '../../nav/navHistory.ts';
import {
  createImmerseSurface,
  immerseTransition,
  playImmerse,
} from '../../motion/immerseTransition.ts';
import type { LayerMotion } from '../../motion/pageTransition.ts';
import { reducedMotionAtom } from '../../motion/reducedMotion.ts';
import { holdFocusedLayer, settled } from '../../motion/steadyText.ts';
import type { SurfaceTransition } from '../../motion/surfaceTransition.ts';
import { colorSchemeAtom } from '../../theme/colorScheme.ts';
import { backdropDegradedAtom } from '../backdrop/backdropState.ts';
import { holdPaint } from '../frame/frameScheduler.ts';
import { controlsVisibleAtom, type ImmersiveShell } from './immersiveShell.ts';
import { attachImmersiveRoot } from './keyFocus.ts';
import { PaperScene } from '../paper/PaperScene.tsx';
import { PerfOverlay } from '../perf/PerfOverlay.tsx';
import { EntryStageContext, entryReached, useEntryStages } from '../scene/entryStage.ts';
import {
  ControlSlotsContext,
  EscapeClaimContext,
  type ControlSlots,
  type EscapeClaim,
} from '../scene/sceneContext.ts';
import { useKeySurface } from '../scene/keySurface.ts';
import { useInTransition } from '../scene/useInTransition.ts';
import { editOpenAtom, finishEdit } from './editSession.ts';
import { ImmersiveControls } from './ImmersiveControls.tsx';
import type { ImmersiveScene } from './immersivePrefs.ts';
import { PaperEdit } from './PaperEdit.tsx';
import { PresetsScene } from './PresetsScene.tsx';
import styles from './ImmersiveView.module.css';

export interface ImmersiveViewProps {
  readonly shell: Pick<ImmersiveShell, 'touch' | 'leave'> | null;
  /** 当前视图是否为活动地点。退场过渡期间为假 */
  readonly current: boolean;
  /** 当前激活的沉浸场景标识 */
  readonly scene: ImmersiveScene;
}

/** 主窗口的根，不含窗口背景 */
const MAIN_WINDOW = '[data-full-window]';

/** 压暗一个面的黑色，插在 `parent` 里 `before` 之前。播完移走，折回时接着用还没移走的那一层 */
function playShade(
  name: string,
  motion: LayerMotion,
  parent: HTMLElement,
  before: HTMLElement | null,
): void {
  let shade = parent.querySelector<HTMLElement>(`:scope > [data-shade="${name}"]`);
  if (!shade) {
    shade = document.createElement('div');
    shade.dataset['shade'] = name;
    shade.className = styles.shade ?? '';
    parent.insertBefore(shade, before);
  }
  const layer = shade;
  for (const animation of playImmerse(layer, [motion]))
    void animation.finished.then(
      () => layer.remove(),
      () => undefined,
    );
}

/**
 * 进出这一页的过渡（`immerseTransition.ts`），沉浸视图与它底下的主窗口一起动，直接打开在这一页时没有。
 * 时长与中央区域留住页面层的时间相同，离场播完时页面层正好被移走
 *
 * 返回进场是否播完（没有到达方式时没有过渡，视为已播完）；被取消的进场不算，重新进场时再等
 */
function useViewMotion(root: RefObject<HTMLElement | null>, current: boolean): boolean {
  const store = useStore();
  const [entered, setEntered] = useState(false);
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    const arrival = store.get(mainHistoryAtom).arrival;
    if (!arrival) {
      if (current) setEntered(true);
      return;
    }
    const motion = immerseTransition(current, store.get(reducedMotionAtom));
    const animations = playImmerse(element, motion.view);
    const main = document.querySelector<HTMLElement>(MAIN_WINDOW);
    if (main) {
      const moving = playImmerse(main, motion.window);
      if (!current) holdFocusedLayer(main, settled(moving));
    }
    playShade('view', motion.viewShade, element, null);
    if (main && element.parentElement)
      playShade('window', motion.windowShade, element.parentElement, element);
    if (!current) {
      // 退场途中重新进入时，尚未挂载的背景要等这一轮入场结束
      setEntered(false);
      return;
    }
    let stale = false;
    void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
      if (!stale) setEntered(true);
    });
    return () => {
      stale = true;
    };
  }, [root, store, current]);
  return entered;
}

/**
 * 浏览面板开着时场景的前景退后，与面板的开合是同一个过渡的两层。背景不动。控件层也不动：缩小后它的键会移到
 * 面板底下，浏览键点不到
 */
function useRecede(front: RefObject<HTMLElement | null>): void {
  const store = useStore();
  const away = useAtomValueRawSync(useService(browserPanelKey).open);
  const motion = useRef<SurfaceTransition | null>(null);
  useLayoutEffect(() => {
    const element = front.current;
    if (!element || (!motion.current && !away)) return;
    motion.current ??= createImmerseSurface(element, 'window');
    void motion.current.play(away, store.get(reducedMotionAtom));
  }, [front, store, away]);
}

/**
 * 图纸场景，`entered` 为进场是否已放行背景。由预设换过来时，封面底色与山脊图等场景过渡结束后再放行：
 * 两者首次编译着色器会占用显卡，与过渡重叠时过渡会掉帧
 */
function PaperLayer({
  entered,
  frontRef,
}: {
  readonly entered: boolean;
  readonly frontRef: RefObject<HTMLDivElement | null>;
}) {
  const moving = useInTransition();
  return <PaperScene backdropReleased={entered && !moving} frontRef={frontRef} />;
}

/**
 * 正在播放全屏视图：覆盖主窗口全域（标题栏、侧边栏与内容卡均在其下方），内含当前活动场景、窗口拖拽区与悬浮控件层
 *
 * 指针与键盘都静止 3 s 后，控件层与光标一起隐藏（`immersiveShell.ts`）。用键盘把焦点移到控件层的按钮上时不隐藏，
 * 视同有动作。设置的编辑开着时也不隐藏，光标与编辑面板一直在。动作只在这一层的根元素上监听，Esc 不算动作：
 * 它用于离开（编辑开着时 Esc 先结束编辑）。焦点跟踪（`keyFocus.ts`）挂在根元素上，挂上时把焦点收进来，
 * 离开时还给进来之前持有焦点的元素。Tab 只在这一层里循环，不会落到底下被盖住的按钮上。
 * 离开后的退场过渡里，整层不接收指针与焦点
 */
export function ImmersiveView({ shell, current, scene }: ImmersiveViewProps) {
  const t = useAtomValueRawSync(translateAtom);
  const controlsVisible = useAtomValueRawSync(controlsVisibleAtom);
  const [controlsFocused, setControlsFocused] = useState(false);
  const store = useStore();
  // 预设场景固定深色，图纸跟随主窗
  const scheme = useAtomValueRawSync(colorSchemeAtom);
  const degraded = useAtomValueRawSync(backdropDegradedAtom);
  const keySurface = useKeySurface(scene === 'paper' ? scheme : 'dark', degraded);
  const editing = useAtomValueRawSync(editOpenAtom);
  // 离开这一页时编辑按「完成」结束，下次进来不在编辑中
  useEffect(() => {
    if (!current) finishEdit(store);
  }, [store, current]);
  const root = useRef<HTMLElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const front = useRef<HTMLDivElement>(null);
  useRecede(front);
  // 控制层留给场景元素的挂载点：控制层与场景是兄弟，经上下文交给场景里的元素
  const [slots, setSlots] = useState<ControlSlots>({
    views: null,
    edit: null,
    corner: null,
  });
  const slotRefs = useMemo(
    () => ({
      views: (views: HTMLElement | null) =>
        setSlots((last) => (last.views === views ? last : { ...last, views })),
      edit: (edit: HTMLElement | null) =>
        setSlots((last) => (last.edit === edit ? last : { ...last, edit })),
      corner: (corner: HTMLElement | null) =>
        setSlots((last) => (last.corner === corner ? last : { ...last, corner })),
    }),
    [],
  );
  // 场景临时接管退出键时的含义，没有时退出键离开这一页
  const [escape, setEscape] = useState<EscapeClaim | null>(null);
  const { findFirstFocusable, findLastFocusable } = useFocusFinders();
  const shown = controlsVisible || controlsFocused || editing;

  const hold = useFullWindowHold(true);
  useLayoutEffect(() => {
    if (!hold.hidden) return;
    holdPaint(true);
    return () => holdPaint(false);
  }, [hold.hidden]);
  const entered = useViewMotion(root, current);
  const stage = useEntryStages(current && entered);
  useEffect(() => {
    const element = root.current;
    if (!element || !current) return;
    return attachImmersiveRoot(element);
  }, [current]);

  // Tab 回绕的哨兵：焦点从层里的按钮退到哨兵上（Tab 走过了头）就绕到另一头的按钮。从根元素进来就落在近的这一头。层里没有可获取焦点的按钮时回到根元素
  const guard = (edge: 'start' | 'end') => (event: FocusEvent<HTMLSpanElement>) => {
    const box = content.current;
    const from = event.relatedTarget;
    const overran = from instanceof Node && box !== null && box.contains(from);
    const first = edge === 'start' ? !overran : overran;
    const target = first ? findFirstFocusable(box) : findLastFocusable(box);
    (target ?? root.current)?.focus();
  };

  return (
    <section
      ref={root}
      className={mergeClasses(styles.view, keySurface)}
      data-immersive-view
      data-idle={!shown || undefined}
      data-editing={editing || undefined}
      data-hidden={hold.hidden || undefined}
      style={hold.size ?? undefined}
      tabIndex={-1}
      aria-label={t('place.nowPlaying')}
      inert={!current || hold.hidden}
      onPointerMove={() => shell?.touch()}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') shell?.touch();
      }}
    >
      <span className={styles.guard} tabIndex={0} aria-hidden onFocus={guard('start')} />
      <div ref={content} className={styles.content}>
        <ControlSlotsContext value={slots}>
          <EscapeClaimContext value={setEscape}>
            <EntryStageContext value={stage}>
              {scene === 'paper' ? (
                <>
                  <div className={styles.paper} inert={editing}>
                    <PaperLayer entered={entryReached(stage, 'backdrop')} frontRef={front} />
                  </div>
                  <PaperEdit />
                </>
              ) : (
                <PresetsScene frontRef={front} />
              )}
            </EntryStageContext>
          </EscapeClaimContext>
          <div className={styles.drag} aria-hidden />
          <ImmersiveControls
            shell={shell}
            shown={shown}
            editing={editing}
            escape={escape}
            onFocusWithin={setControlsFocused}
            slotRefs={slotRefs}
          />
          <PerfOverlay />
        </ControlSlotsContext>
      </div>
      <span className={styles.guard} tabIndex={0} aria-hidden onFocus={guard('end')} />
    </section>
  );
}
