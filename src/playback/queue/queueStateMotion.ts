import { CURVE, DURATION_MS, motionDuration } from '../../motion/timing.ts';
import {
  queueMotionGhost,
  queueMotionItems,
  removeQueueMotionGhost,
  settleDropGap,
  type QueueMotionItem,
} from './queueMotionDom.ts';

/** `earlier` 是已播的那几行连同正在播的这一行：换曲时刚播完的那首从正在播挪进已播，按曲目认行 */
type Lane = 'queued' | 'upnext' | 'earlier';
export interface QueueMotionState {
  readonly revision: string;
  readonly current: string | null;
  readonly backward: boolean;
  readonly reduced: boolean;
  readonly pending?: boolean;
  readonly keys?: ReadonlySet<string>;
  readonly ambiguous?: ReadonlySet<string>;
}

/** 每个分区只保留一轮可见快照，数据抵达和滚动挂载分别处理 */
export function createQueueStateMotion(root: HTMLElement, lane: Lane) {
  const rows =
    lane === 'earlier'
      ? '[data-queue-row]:is([data-kind="earlier"], [data-kind="current"])'
      : `[data-queue-row][data-kind="${lane}"]`;
  // 列表画成卡的时候（根上有 `data-queue-cards`），「已加入队列」段的节头卡与行同一道进出：
  // 节头是大圆角卡，段出现、消失时单独硬切比行突兀得多；平铺的节头是文字，不参与
  const withHead = lane === 'queued' && root.hasAttribute('data-queue-cards');
  const selector = withHead ? `${rows}, [data-queue-head="queued"]` : rows;
  // 「接下来」的行键带着行号，挪动或前面增删行之后整段都换了键；已播那一道的行键也随正在播换了。这两道按曲目认行
  const measure = () => queueMotionItems(root, selector, lane === 'upnext' || lane === 'earlier');
  let previous: Map<string, QueueMotionItem> | null = null;
  let revision: string | null = null;
  let lastState: QueueMotionState | null = null;
  // 最近一次收到的快照还在等读回：这期间的布局不能当下一次补位的起点
  let waiting = false;
  const animations = new Set<Animation>();
  const ghosts = new Set<HTMLElement>();
  let blockedUntil = 0;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => {
    animations.forEach((animation) => animation.cancel());
    animations.clear();
    ghosts.forEach(removeQueueMotionGhost);
    ghosts.clear();
  };
  const animate = (
    node: HTMLElement,
    frames: Keyframe[],
    duration: number,
    delay: number,
    linear = false,
    entering = false,
  ) => {
    const reduced = lastState?.reduced ?? false;
    const animation = node.animate(frames, {
      duration: motionDuration(duration, reduced),
      delay: reduced ? 0 : delay,
      easing: linear
        ? CURVE.linear.timing
        : entering
          ? CURVE.decelerateMid.timing
          : CURVE.pointToPoint.timing,
      fill: 'both',
    });
    animations.add(animation);
    void animation.finished.then(
      () => {
        animations.delete(animation);
        animation.cancel();
        if (ghosts.has(node) && !node.getAnimations().length) {
          ghosts.delete(node);
          removeQueueMotionGhost(node);
        }
        // 这一轮播完时按此刻的布局重记起点：播放期间读回、画上的行不会在下一次被当成新出现的
        if (!animations.size && !waiting) previous = measure();
      },
      () => {},
    );
  };
  const enter = (
    node: HTMLElement,
    x: number,
    y: number,
    delay: number,
    duration: number = DURATION_MS.fast,
  ) => {
    animate(
      node,
      [{ transform: `translate(${x}px, ${y}px)` }, { transform: 'translate(0, 0)' }],
      duration,
      delay,
      false,
      true,
    );
    animate(node, [{ opacity: 0 }, { opacity: 1 }], DURATION_MS.faster, delay, true);
  };
  const exit = (item: QueueMotionItem, x: number, y: number) => {
    const ghost = queueMotionGhost(root, item);
    ghosts.add(ghost);
    animate(
      ghost,
      [{ transform: 'translate(0, 0)' }, { transform: `translate(${x}px, ${y}px)` }],
      DURATION_MS.faster,
      0,
    );
    animate(ghost, [{ opacity: 1 }, { opacity: 0 }], DURATION_MS.faster, 0, true);
  };
  /**
   * 正在播与已播之间换了身份的行：内容从另一种身份的降档起步淡到现在的，不在换上的那一刻跳。起点取页面上
   * 另一种身份的行此刻的样子，降档的数值只写在队列行的样式里
   */
  const restyle = (before: QueueMotionItem, after: QueueMotionItem) => {
    const was = before.copy.dataset.kind;
    if (!was || was === after.node.dataset.kind) return;
    const sample = root.querySelector(`[data-queue-row][data-kind="${was}"] > *`);
    if (!sample) return;
    const { opacity, filter } = getComputedStyle(sample);
    for (const child of after.node.children) {
      if (child instanceof HTMLElement)
        animate(child, [{ opacity, filter, offset: 0 }], DURATION_MS.faster, 0, true);
    }
  };
  const interrupt = (event: Event) => {
    const target = event.target;
    if (
      event.type === 'scroll' &&
      target instanceof HTMLElement &&
      target.dataset.queueMotionScroll === String(target.scrollTop)
    )
      return;
    cancel();
    previous = null;
    // 滚动、拖动与开合优先，不在同一轮指针操作中恢复补位
    blockedUntil = performance.now() + DURATION_MS.slow;
    // 滚动期间同一份数据的提交不扫 DOM；停下后补一份快照，之后第一次数据变化才有基准可比
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      previous = measure();
    }, DURATION_MS.slow);
  };
  const scroller = root.closest('[data-queue-page]')?.parentElement;
  scroller?.addEventListener('scroll', interrupt);
  root.addEventListener('scroll', interrupt, true);
  root.addEventListener('wheel', interrupt, { passive: true });
  const pointer = () => {
    cancel();
    previous = measure();
  };
  root.addEventListener('pointerdown', pointer);

  return {
    update(state: QueueMotionState) {
      const oldState = lastState;
      if (state.reduced !== oldState?.reduced) cancel();
      // 刷新期间原 DOM 和滚动高度仍在，只等可信快照，不另造悬空的等待层
      waiting = state.pending ?? false;
      if (state.pending) return;
      lastState = state;
      if (revision === state.revision && performance.now() < blockedUntil) return;
      const now = measure();
      if (revision === state.revision) {
        if (!animations.size) previous = now;
        return;
      }
      // 连续更新从旧动画的可见位置继续；先采位置，再释放动画到最终布局
      if (previous && animations.size) {
        previous = new Map(
          [...previous].map(([key, item]) => [
            key,
            item.node.isConnected ? { ...item, rect: item.node.getBoundingClientRect() } : item,
          ]),
        );
      }
      cancel();
      // 拖放松手后留着的空位：数据读回了才撤，补位的起点是留着空位时的位置
      settleDropGap(root, lane);
      const final = measure();
      const before = previous;
      revision = state.revision;
      previous = final;
      // 换页的入场动画期间整个队列滚动区在位移，这期间队列各段不另做补位
      const entering = root
        .closest('[data-queue-page]')
        ?.parentElement?.getAnimations()
        .some((a) => a.playState === 'running');
      if (entering) previous = null;
      if (
        !before ||
        performance.now() < blockedUntil ||
        entering ||
        root.querySelector('[data-lifted]')
      )
        return;
      const changedCurrent = oldState?.current !== state.current;
      // 不是换曲引起的「接下来」变化是用户增删、挪动了播放序列，走列表增删配方：被删的行先淡出，余下的行再补位，
      // 新行等让位之后淡入；只有挪动时，被挪的行与让位的行都走重排的时长
      const edited = lane === 'upnext' && !changedCurrent;
      const removed = [...before.values()].filter((item) => !final.has(item.key) && item.visible);
      const inserted = [...final.values()].filter((item) => !before.has(item.key) && item.visible);
      const delay =
        (lane === 'queued' || edited) && removed.length && !changedCurrent ? DURATION_MS.faster : 0;
      let shifted = false;
      for (const item of before.values()) {
        const next = final.get(item.key);
        const ambiguous =
          state.ambiguous?.has(item.handle) || oldState?.ambiguous?.has(item.handle);
        if (!next) {
          // 视口边缘回收不算移除；来源切换只对仍在视口的离开项做短退场
          if (state.keys?.has(item.key) || !item.visible) continue;
          const played = item.handle === state.current;
          if (edited) {
            exit(item, 0, 0);
            continue;
          }
          // 往回切时正在播的那首退回「接下来」，往下走；往前接续时向上
          if (lane === 'earlier') {
            exit(item, 0, ambiguous ? 0 : state.backward ? 12 : -12);
            continue;
          }
          exit(
            item,
            ambiguous ? 0 : lane === 'queued' && !played ? 16 : 0,
            ambiguous || (lane === 'queued' && !played) ? 0 : -12,
          );
        } else if (!ambiguous) {
          const delta = item.rect.top - next.rect.top;
          if (
            (item.visible || next.visible) &&
            Math.abs(delta) > 1 &&
            Math.abs(delta) < root.clientHeight
          ) {
            shifted = true;
            const duration =
              (lane === 'queued' || edited) && !removed.length && !inserted.length
                ? DURATION_MS.normal
                : DURATION_MS.fast;
            animate(
              next.node,
              [{ transform: `translateY(${delta}px)` }, { transform: 'translateY(0)' }],
              duration,
              delay,
            );
          }
          if (lane === 'earlier') restyle(item, next);
        }
      }
      for (const item of inserted) {
        if (oldState?.keys?.has(item.key)) continue;
        if (lane === 'queued')
          enter(
            item.node,
            state.ambiguous?.has(item.handle) ? 0 : 16,
            0,
            DURATION_MS.fast,
            DURATION_MS.faster,
          );
        else if (changedCurrent) enter(item.node, 0, state.backward ? -12 : 12, 0);
        else if (edited)
          animate(
            item.node,
            [{ opacity: 0 }, { opacity: 1 }],
            DURATION_MS.faster,
            shifted ? delay + DURATION_MS.fast : delay,
            true,
          );
      }
    },
    dispose() {
      cancel();
      clearTimeout(settleTimer);
      previous = null;
      scroller?.removeEventListener('scroll', interrupt);
      root.removeEventListener('scroll', interrupt, true);
      root.removeEventListener('wheel', interrupt);
      root.removeEventListener('pointerdown', pointer);
    },
  };
}
