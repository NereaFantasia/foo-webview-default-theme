import { Button, makeStyles, shorthands, mergeClasses, tokens } from '@fluentui/react-components';
import { ChevronLeft16Regular, ChevronRight16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { useSuppressibleTip } from '../../kit/useSuppressibleTip.ts';
import { durationVar } from '../../motion/timing.ts';
import { colorSchemeAtom } from '../../theme/colorScheme.ts';
import { KEY_GLYPH_STATES, TRAY_SURFACE, useKeyTrayVarStyles } from '../../theme/keyTray.ts';
import type { RailPager } from './HomeRail.tsx';
import styles from './RowPager.module.css';

type Direction = 1 | -1;
const opposite = (direction: Direction): Direction => (direction === 1 ? -1 : 1);

const useStyles = makeStyles({
  key: {
    position: 'relative',
    width: '28px',
    minWidth: '28px',
    height: '28px',
    padding: '0',
    transitionProperty: 'color, scale',
    transitionDuration: durationVar('faster'),
    transitionTimingFunction: tokens.curveLinear,
    '@media (forced-colors: none)': {
      ...shorthands.borderWidth(0),
      ...TRAY_SURFACE,
      ...KEY_GLYPH_STATES,
      // 置灰的键悬停时 Fluent 另设透明底，也要盖过去
      ':hover': { backgroundColor: 'var(--key-fill)' },
      ':hover:active,:active:focus-visible': { backgroundColor: 'var(--key-fill)' },
    },
  },
});

/** 滚轮攒够这么多像素才翻一组：触控板的一次轻扫是许多个小增量 */
const WHEEL_STEP = 40;
/** 翻过一组后，在这段时长（毫秒）内不再响应滚轮：滚轮的一格只翻一组，让平滑滚动有时间走完 */
const WHEEL_REST_MS = 350;

/**
 * 在翻页键上滚动滚轮翻页：向下或向右翻下一组，向上或向左翻上一组。
 * 指针确实移到翻页键上之后才接管滚轮。整页滚动时它从静止的指针下面经过不算，不会把页面的滚动截走
 */
function useWheelPaging(
  pager: RailPager,
  turn: (direction: Direction, target: EventTarget | null) => void,
) {
  const box = useRef<HTMLDivElement>(null);
  const latest = useRef({ pager, turn });
  useLayoutEffect(() => {
    latest.current = { pager, turn };
  });
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    let armed = false;
    let total = 0;
    let rest = 0;
    // 内容滚动后浏览器补发的指针事件没有位移，只有真正移动才算移上来
    const arm = (event: PointerEvent) => {
      if (event.movementX || event.movementY) armed = true;
    };
    const disarm = () => {
      armed = false;
      total = 0;
    };
    const wheel = (event: WheelEvent) => {
      if (!armed || event.ctrlKey) return;
      event.preventDefault();
      if (event.timeStamp < rest) return;
      const along = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      // 增量以行或页为单位时（多是鼠标滚轮），一格就足够翻一组
      total += event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? along : along * WHEEL_STEP;
      if (Math.abs(total) < WHEEL_STEP) return;
      const direction = total > 0 ? 1 : -1;
      total = 0;
      rest = event.timeStamp + WHEEL_REST_MS;
      const { pager, turn } = latest.current;
      if (direction > 0 ? !pager.end : !pager.start) turn(direction, event.target);
    };
    element.addEventListener('pointermove', arm);
    element.addEventListener('pointerleave', disarm);
    element.addEventListener('wheel', wheel, { passive: false });
    return () => {
      element.removeEventListener('pointermove', arm);
      element.removeEventListener('pointerleave', disarm);
      element.removeEventListener('wheel', wheel);
    };
  }, []);
  return box;
}

/** 标尺一次露出的刻度数，页数更多时当前页留在中间 */
const SHOWN_TICKS = 5;
/** 停手这么久（毫秒）后，标尺换回那一侧的键 */
const RULER_MS = 1100;

/** 一页一根刻度，当前页那根更长 */
function Ruler({ index, total }: { readonly index: number; readonly total: number }) {
  const shown = Math.min(SHOWN_TICKS, total);
  const from = Math.max(0, Math.min(total - shown, index - 1 - Math.floor(SHOWN_TICKS / 2)));
  const vars: CSSProperties & Record<`--${string}`, number> = { '--shown': shown, '--from': from };
  return (
    <span className={styles.ruler} style={vars} aria-hidden>
      <span className={styles.ticks}>
        {Array.from({ length: total }, (_, at) => (
          <i key={at} data-current={at === index - 1 || undefined} />
        ))}
      </span>
    </span>
  );
}

/**
 * 标题行右端的翻页键：两枚浮起的圆键，在上面滚动滚轮也能翻页。翻页时一侧的键让位给标尺，标出当前是第几页。
 * 指针所在的一侧始终是键，标尺在另一侧，滚轮来回翻也不换边。停手 `RULER_MS` 后，或指针离开这一侧时，
 * 让位的键恢复显示。让位期间它仍可点击、可聚焦。
 * 停在第一页时不显示上一页键，到最后一页时下一页键置灰；两者都仍可聚焦，键盘连按到底时焦点不会丢失。
 * 整组只有一条悬停提示，写明第几页、共几页，标尺显示时收起；两个键各自只有无障碍名称
 */
export function RowPager({ pager }: { readonly pager: RailPager }) {
  const t = useAtomValueRawSync(translateAtom);
  const classes = useStyles();
  const vars = useKeyTrayVarStyles()[useAtomValueRawSync(colorSchemeAtom)];
  /** 标尺在哪一侧 */
  const [ruler, setRuler] = useState<Direction | null>(null);
  const tip = useSuppressibleTip(ruler !== null);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const restore = () => {
    window.clearTimeout(timer.current);
    setRuler(null);
  };
  /** `kept` 是仍显示键的一侧 */
  const turn = (direction: Direction, kept: Direction) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setRuler(null), RULER_MS);
    setRuler(opposite(kept));
    pager.page(direction);
  };
  const box = useWheelPaging(pager, (direction, target) => {
    const slot = target instanceof Element ? target.closest<HTMLElement>('[data-side]') : null;
    // 指针在两键之间时沿用上一次的一侧
    if (!slot) turn(direction, ruler === null ? direction : opposite(ruler));
    else turn(direction, slot.dataset['side'] === 'next' ? 1 : -1);
  });
  const side = (direction: Direction) => {
    const back = direction < 0;
    const away = ruler === direction;
    return (
      // 让位的键会缩小，离开与否按大小不变的外框算
      <span
        className={styles.slot}
        data-side={back ? 'previous' : 'next'}
        data-pager-ruler={away || undefined}
        onPointerLeave={restore}
      >
        <span className={styles.face} data-first={(back && pager.start) || undefined}>
          <Button
            appearance="subtle"
            shape="circular"
            className={classes.key}
            icon={back ? <ChevronLeft16Regular /> : <ChevronRight16Regular />}
            aria-label={t(back ? 'home.previousPage' : 'home.nextPage')}
            disabledFocusable={back ? pager.start : pager.end}
            onClick={() => turn(direction, direction)}
            onFocus={() => {
              if (away) restore();
            }}
          />
        </span>
        <Ruler index={pager.index} total={pager.total} />
      </span>
    );
  };
  return (
    <Tooltip
      content={t('home.pageOf', { page: pager.index, total: pager.total })}
      relationship="description"
      visible={tip.visible}
      onVisibleChange={tip.onVisibleChange}
    >
      <div ref={box} className={mergeClasses(styles.pager, vars)}>
        {side(-1)}
        {side(1)}
      </div>
    </Tooltip>
  );
}
