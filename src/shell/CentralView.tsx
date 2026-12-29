import type { Atom } from 'jotai/vanilla';
import { useAtomValueRawSync } from 'jotai/react';
import { Activity, useLayoutEffect, useRef, useState } from 'react';
import { immerseTransition } from '../motion/immerseTransition.ts';
import { pageTransition, type LayerMotion, type PageMotion } from '../motion/pageTransition.ts';
import { reducedMotionAtom } from '../motion/reducedMotion.ts';
import { holdPressLayers, steadyLegs } from '../motion/steadyText.ts';
import styles from './CentralView.module.css';
import {
  mainHistoryAtom,
  panelOpenAtom,
  type Arrival,
  type HistoryEntry,
  type NavHistoryState,
} from '../nav/navHistory.ts';
import { dropExiting, showEntry, type PageLayer } from './pageLayers.ts';
import { useShellSlots } from './shellSlots.ts';
import { PlaceholderPage } from './PlaceholderPage.tsx';
import { PageEntryContext } from '../nav/usePageSnapshot.ts';

interface Shown {
  readonly entry: HistoryEntry;
  readonly arrival: Arrival | null;
  readonly layers: readonly PageLayer[];
}

/** 元素上由脚本播的动画。样式里的（`page-blur` 跟随页面滚动）不算，取消后不会自己恢复 */
function scripted(element: HTMLElement): Animation[] {
  return element.getAnimations().filter((running) => !('animationName' in running));
}

/**
 * 在元素上播一组动画，先停掉它身上还在播的。进场没播完就又要离场，或离场没播完就被接回来时，从此刻的样子接着走
 * 全部播完兑现 true；被停掉的兑现 false，调用方据此不去移走一层已经被接回来的页面
 */
function play(element: HTMLElement, motions: readonly LayerMotion[]): Promise<boolean> {
  const running = scripted(element);
  const now = getComputedStyle(element);
  const next = running.length === 0 ? motions : motions.map((item) => resume(item, now));
  for (const animation of running) animation.cancel();
  const finished = next.map((item) => element.animate(item.keyframes, item.options).finished);
  return Promise.allSettled(finished).then((results) =>
    results.every((result) => result.status === 'fulfilled'),
  );
}

/** 把一段动画的起点换成元素此刻的取值，不再等待 */
function resume({ keyframes, options }: LayerMotion, now: CSSStyleDeclaration): LayerMotion {
  const [first = {}, ...rest] = keyframes;
  const from = Object.keys(first).map((name) => [name, now.getPropertyValue(name)] as const);
  return { keyframes: [Object.fromEntries(from), ...rest], options: { ...options, delay: 0 } };
}

/** 进出沉浸视图时动的是整个主窗口，页面层不另外动，只是晚些移走；其余照页面切换 */
function layerMotion(
  { kind, direction }: Arrival,
  layers: readonly PageLayer[],
  reduced: boolean,
): PageMotion {
  const immersive = layers.find((layer) => layer.place.id === 'nowPlaying');
  if (!immersive) return pageTransition(kind, direction, reduced);
  const exit = immerseTransition(!immersive.exiting, reduced).page;
  return { enter: [], exit, staged: false, enlarged: false };
}

/**
 * 中央区域：显示历史当前记录的页面，跨页换记录时播页面切换动效。同页的记录（见 `pageLayers.ts`）复用页面，其他记录分别建层，
 * 离场的旧层留到动画播完才移走，期间不接指针与焦点
 *
 * `source` 是读哪个栈：缺省主栈；浏览面板里传面板栈自己的状态，面板收起的过程中它不会被切到主栈的 `nowPlaying`
 */
export function CentralView({
  source = mainHistoryAtom,
}: {
  readonly source?: Atom<NavHistoryState>;
}) {
  const { pages } = useShellSlots();
  const history = useAtomValueRawSync(source);
  const reduced = useAtomValueRawSync(reducedMotionAtom);
  // 浏览面板开着时卸下停放的页面：同一种页面只能有一份实例，见 `browserPanel.ts`
  const panelOpen = useAtomValueRawSync(panelOpenAtom);
  const [shown, setShown] = useState<Shown>(() => ({
    entry: history.entry,
    arrival: null,
    layers: [{ entry: history.entry, place: history.place, exiting: false }],
  }));
  const current = shown.layers.find((layer) => !layer.exiting);
  if (shown.entry !== history.entry || current?.place !== history.place) {
    const layers = showEntry(shown.layers, history.entry, history.place);
    const next = layers.find((layer) => !layer.exiting);
    const reused =
      current && next && (current.identity ?? current.entry) === (next.identity ?? next.entry);
    setShown({
      entry: history.entry,
      arrival: reused ? null : history.arrival,
      layers,
    });
  }

  const elements = useRef(new Map<HistoryEntry, HTMLElement>());
  const played = useRef(shown.entry);
  // 布局阶段起播，新页面画出来的第一帧就在出场位置上。两层同时起播：新页面挂载好之前旧页面留在原处，中间不出现空白
  useLayoutEffect(() => {
    if (played.current === shown.entry) return;
    played.current = shown.entry;
    const motion = shown.arrival && layerMotion(shown.arrival, shown.layers, reduced);
    for (const layer of shown.layers) {
      const element = elements.current.get(layer.entry);
      if (!layer.exiting) {
        // 记号留到下一次进场：数据到得晚的页头挂上来时照样错开淡入
        element?.toggleAttribute('data-staged', motion?.staged ?? false);
        if (element) {
          const entered = play(element, steadyLegs(element, motion?.enter ?? []));
          if (motion?.enlarged) holdPressLayers(element, entered);
        }
        continue;
      }
      const done = element && motion ? play(element, motion.exit) : Promise.resolve(true);
      void done.then((finished) => {
        if (!finished) return;
        setShown((state) => ({ ...state, layers: dropExiting(state.layers, layer.entry) }));
      });
    }
  }, [shown, reduced]);

  return (
    <div className={styles.root} data-pane-anchor="page">
      <div className={styles.stack}>
        {shown.layers.map((layer) => {
          const Page = pages[layer.place.id] ?? PlaceholderPage;
          return (
            <div
              key={(layer.identity ?? layer.entry).key}
              ref={(element) => {
                if (!element) return;
                elements.current.set(layer.entry, element);
                return () => {
                  elements.current.delete(layer.entry);
                };
              }}
              className={layer.exiting ? `${styles.layer} ${styles.exiting}` : styles.layer}
              inert={layer.exiting}
              aria-hidden={layer.exiting || undefined}
            >
              <PageEntryContext value={layer.entry}>
                {!(layer.parked && panelOpen) && (
                  <Activity mode={layer.parked ? 'hidden' : 'visible'}>
                    <Page place={layer.place} />
                  </Activity>
                )}
              </PageEntryContext>
            </div>
          );
        })}
      </div>
    </div>
  );
}
