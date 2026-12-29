import { Button, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { Target20Regular } from '@fluentui/react-icons';
import type { VirtualItem } from '@tanstack/react-virtual';
import { useAtomValueRawSync } from 'jotai/react';
import {
  useId,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react';
import { translateAtom } from '../i18n/locale.ts';
import { Tooltip } from '../kit/Tooltip.tsx';
import type { TypeSearch } from '../kit/typeSearch.ts';
import { durationVar } from '../motion/timing.ts';
import { keyHint } from '../nav/commandRegistry.ts';
import { LOCATE_PLAYING_KEYS } from '../nav/trackTableKeys.ts';
import { useCommand } from '../nav/useCommand.ts';
import { colorSchemeAtom } from '../theme/colorScheme.ts';
import { useFloatKeyStyles, useKeyTrayVarStyles } from '../theme/keyTray.ts';
import type { ScrollFrame } from './useScrollFrame.ts';

/**
 * 正在播放的那一首滚出视口时，表格右下角出现定位键。定位键不进 Tab 次序与无障碍树，键盘用 F2。调用方按取行方式二选一：
 *
 * - `'items'`：行都在条目流里。列表在条目流里找那一首，找到才出现定位键，F2 由列表登记
 * - `PageLocate`：行按需取，表格认不出没取到的行。页面判定这张表含不含那一首并负责定位，F2 由页面登记
 */
export type TableLocate = 'items' | PageLocate;

/** 页面判定与定位，见 `TableLocate` */
export interface PageLocate {
  /** 这张表含正在播放的曲目。为假时不出现定位键 */
  readonly active: boolean;
  /** 滚到正在播放的那一行并落焦点 */
  readonly locate: () => void;
}

interface LocateKeyProps<I> {
  readonly locate: TableLocate;
  /** 每个虚拟行一项，下标与虚拟行相同 */
  readonly items: readonly I[];
  /** 一项在判定里怎么算：曲目行给与 `playingKey` 同一套的键；分组标题、占位这类不是曲目的给 null；还没取到的给 undefined */
  readonly keyOf: (item: I) => string | null | undefined;
  readonly visible: readonly VirtualItem[];
  readonly scroller: RefObject<HTMLElement | null>;
  readonly frame: ScrollFrame;
  /** 停止时为空串 */
  readonly playingKey: string;
  readonly typeSearch: TypeSearch | undefined;
  readonly dragging: boolean;
  /** 表格根元素：点击定位键后焦点交给它 */
  readonly root: RefObject<HTMLElement | null>;
  /** 见 `TrackTableHandle.reveal` */
  readonly reveal: (index: number, select: boolean) => boolean;
  /** 行跟着页面滚动：表格按内容高，定位键要贴住页面视口的底边 */
  readonly pageScroll: boolean;
}

const useStyles = makeStyles({
  // 右缘对齐表格内容，下缘让开播放栏胶囊
  slot: {
    position: 'absolute',
    zIndex: 2,
    right: 'var(--table-inset-end, 0px)',
    bottom: `calc(${tokens.spacingVerticalXXL} + var(--player-inset, 0px))`,
    transitionProperty: 'opacity',
    transitionDuration: durationVar('faster'),
    transitionTimingFunction: tokens.curveLinear,
  },
  // 零高的吸底条：表格比视口长时停在视口底边，键挂在它上面。吸底时浏览器已让开滚动元素的下内边距，
  // 各页把它设成 `--table-bottom-inset`，这里扣回去，键离可见底边的距离与表格自己滚动时相同
  dock: {
    position: 'sticky',
    zIndex: 2,
    bottom: `calc(${tokens.spacingVerticalXXL} + var(--player-inset, 0px) - var(--table-bottom-inset, 0px))`,
    flexShrink: 0,
    height: 0,
  },
  // 行跟着页面滚时表格没有内边距，内容右缘就是表格右缘
  docked: { right: 0, bottom: 0 },
  hidden: { opacity: 0, pointerEvents: 'none' },
});

const NO_SUBSCRIBE = () => () => {};

/**
 * 表格右下角的定位键。它随滚动出现与消失，不进 Tab 次序。treegrid 只容纳行，它也不进无障碍树。
 * 打字即跳的提示与定位键在同一角，提示显示期间定位键隐藏。拖动重排时定位键也隐藏
 *
 * 点击后定位键先隐藏，那一行进入视口后恢复常规判定。定位没有落到行上时，定位键保持隐藏，直到换曲
 */
export function LocateKey<I>(props: LocateKeyProps<I>) {
  const { locate, items, keyOf, playingKey, typeSearch, root, reveal } = props;
  const t = useAtomValueRawSync(translateAtom);
  const classes = useStyles();
  const float = useFloatKeyStyles();
  const keyVars = useKeyTrayVarStyles();
  const scheme = useAtomValueRawSync(colorSchemeAtom);
  const id = useId();
  const fromItems = locate === 'items';
  // 同一首在条目流里出现几次时，落到第一处
  const found = useMemo(
    () =>
      fromItems && playingKey !== '' ? items.findIndex((item) => keyOf(item) === playingKey) : -1,
    [fromItems, items, keyOf, playingKey],
  );
  const run = () => {
    if (locate !== 'items') locate.locate();
    else if (found >= 0) reveal(found, false);
  };
  useCommand({
    id: `table.locate${id}`,
    layer: 'widget',
    keys: LOCATE_PLAYING_KEYS,
    enabled: () => fromItems && document.activeElement === root.current,
    run,
  });
  const shown = usePlayingShown(props);
  const typing = useSyncExternalStore(
    typeSearch?.subscribe ?? NO_SUBSCRIBE,
    () => (typeSearch?.state.text ?? '') !== '',
  );
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (dismissed !== null && (shown === true || dismissed !== playingKey)) setDismissed(null);
  const open =
    (locate === 'items' ? found >= 0 : locate.active) &&
    playingKey !== '' &&
    shown === false &&
    !typing &&
    !props.dragging &&
    dismissed === null;
  const key = (
    <div
      className={mergeClasses(
        classes.slot,
        props.pageScroll && classes.docked,
        !open && classes.hidden,
      )}
      data-table-locate={open ? 'shown' : 'hidden'}
      aria-hidden
    >
      <Tooltip
        content={t('table.locatePlaying')}
        keys={keyHint(LOCATE_PLAYING_KEYS)}
        relationship="inaccessible"
      >
        <Button
          className={mergeClasses(float.key, keyVars[scheme])}
          appearance="secondary"
          shape="circular"
          icon={<Target20Regular />}
          tabIndex={-1}
          // 按下时不取焦点，点击后焦点交给表格
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            setDismissed(playingKey);
            run();
            root.current?.focus({ preventScroll: true });
          }}
        />
      </Tooltip>
    </div>
  );
  return props.pageScroll ? <div className={classes.dock}>{key}</div> : key;
}

/**
 * 正在播放的那一首有没有一行整行落在行的可见区里。可见区扣掉吸顶列头与底部内边距，只露出一部分的行不算。
 * 滚动时随时重判。可见区里有没取到的行、或什么都没画时判不出，保持上一次的结果；一次都没判出时为 null
 */
function usePlayingShown<I>(props: LocateKeyProps<I>): boolean | null {
  const { items, keyOf, visible, scroller, frame, playingKey } = props;
  const [shown, setShown] = useState<boolean | null>(null);
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box) return;
    const judge = () => {
      const top = box.scrollTop + frame.stickyTop;
      const bottom = box.scrollTop + box.clientHeight - frame.bottomInset;
      let known = false;
      for (const virtual of visible) {
        if (virtual.end <= top || virtual.start >= bottom) continue;
        const item = items[virtual.index];
        if (item === undefined) continue;
        const key = keyOf(item);
        if (key === undefined) return;
        known = true;
        const whole = virtual.start >= top && virtual.end <= bottom;
        if (whole && key === playingKey) {
          setShown(true);
          return;
        }
      }
      if (known) setShown(false);
    };
    judge();
    box.addEventListener('scroll', judge, { passive: true });
    return () => box.removeEventListener('scroll', judge);
  }, [scroller, items, keyOf, visible, frame, playingKey]);
  return shown;
}
