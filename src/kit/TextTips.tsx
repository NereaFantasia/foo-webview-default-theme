import { makeStyles, type PositioningVirtualElement } from '@fluentui/react-components';
import { useEffect, useRef, useState } from 'react';
import { pointerStill, SHOW_DELAY_MS, Tooltip, tooltipShown } from './Tooltip.tsx';

/** 比键自己的提示晚这么久，毫秒：键在带 `data-tip` 的行里时，先出键的提示，这里就不出了 */
const YIELD_MS = 60;
/** 比这更高的元素（封面卡片）提示贴着指针出，其余贴着元素的上沿，CSS 像素 */
const TALL = 64;
/** 内容比盒子高出这么多才算有行被截掉，CSS 像素。行高小于字形高度时也会多出几像素 */
const LINE_SLACK = 8;

interface Tip {
  readonly element: Element;
  readonly text: string;
  readonly target: PositioningVirtualElement;
}

const useStyles = makeStyles({
  box: { pointerEvents: 'none' },
  text: {
    display: '-webkit-box',
    overflow: 'hidden',
    WebkitBoxOrient: 'vertical',
    WebkitLineClamp: 10,
    whiteSpace: 'pre-line',
    overflowWrap: 'anywhere',
  },
});

/** 只留文字与数字：分隔符与排版方式不同不算画面上没有 */
const squash = (text: string) => text.replace(/[^\p{L}\p{N}]+/gu, '');

function cut(node: Element): boolean {
  return (
    node instanceof HTMLElement &&
    node.clientWidth > 0 &&
    (node.scrollWidth > node.clientWidth || node.scrollHeight > node.clientHeight + LINE_SLACK) &&
    getComputedStyle(node).overflowX !== 'visible' &&
    !!node.textContent &&
    // 封面悬停时放大，超出的是图
    !node.querySelector('img, canvas, video')
  );
}

/** 元素里有文字被截断。行内元素自己没有盒子，看它所在的块 */
function clipped(element: Element): boolean {
  let box = element;
  while (box.parentElement && getComputedStyle(box).display === 'inline') box = box.parentElement;
  return cut(box) || [...box.querySelectorAll('*')].some(cut);
}

/** 这条提示值不值得出：某一行画面上没有，或有文字被截断 */
export function tipWorth(element: Element, text: string): boolean {
  const seen = squash(element.textContent ?? '');
  return text.split('\n').some((line) => !seen.includes(squash(line))) || clipped(element);
}

/** 从指针所在的元素往外找第一条值得出的提示 */
function tipAt(from: Element, point: { readonly x: number; readonly y: number }): Tip | null {
  let element = from.closest('[data-tip]');
  while (element) {
    const text = element.getAttribute('data-tip');
    if (text && tipWorth(element, text)) {
      const holder = element;
      const getBoundingClientRect = () => {
        const box = holder.getBoundingClientRect();
        const x = Math.min(Math.max(point.x, box.left), box.right);
        const [top, bottom] = box.height > TALL ? [point.y, point.y] : [box.top, box.bottom];
        return { x, y: top, left: x, right: x, top, bottom, width: 0, height: bottom - top };
      };
      return { element, text, target: { getBoundingClientRect, contextElement: element } };
    }
    element = element.parentElement?.closest('[data-tip]') ?? null;
  }
  return null;
}

/** 里层已经处理过的那一次指针事件，外层不再认 */
let claimed: Event | null = null;

/**
 * 写了 `data-tip` 的元素的悬停提示，每个主题范围里挂一个。元素上只写提示的全文，可以分几行；提示里的内容
 * 画面上都有、又没有文字被截断时不出。用在文字与列表里的内容上：每一行不用各挂一个提示组件，停够时间才量。
 * 能用 Tab 走到的图标键仍用 `Tooltip`，它在键盘聚焦时也出，并给键命名；行里只用鼠标点的键写 `data-tip` 与 `aria-label`
 *
 * `scope` 是这个主题范围的根元素，不给时是整个文档；里层范围里的元素由里层出，颜色与那里一致。提示只给眼睛看，
 * 画面上没有的内容要另写 `aria-description`
 */
export function TextTips({ scope }: { readonly scope?: HTMLElement | null }) {
  const classes = useStyles();
  const [tip, setTip] = useState<Tip | null>(null);
  const open = useRef<Tip | null>(null);
  const show = (next: Tip | null) => {
    open.current = next;
    setTip(next);
  };
  useEffect(() => {
    if (scope === null) return;
    const root = scope ?? document;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const leave = () => {
      clearTimeout(timer);
      if (open.current) show(null);
    };
    const over = (event: Event) => {
      if (!(event instanceof PointerEvent) || !(event.target instanceof Element)) return;
      const { target, clientX: x, clientY: y } = event;
      if (claimed === event || event.pointerType === 'touch') return leave();
      claimed = event;
      clearTimeout(timer);
      if (open.current) {
        const next = tipAt(target, { x, y });
        if (next?.element !== open.current.element) show(next);
      } else if (target.closest('[data-tip]')) {
        timer = setTimeout(() => {
          if (!tooltipShown() && !pointerStill() && target.isConnected)
            show(tipAt(target, { x, y }));
        }, SHOW_DELAY_MS + YIELD_MS);
      }
    };
    const out = (event: Event) => {
      if (!(event instanceof PointerEvent)) return;
      const to = event.relatedTarget;
      if (!(to instanceof Node) || !root.contains(to)) leave();
    };
    root.addEventListener('pointerover', over);
    root.addEventListener('pointerout', out);
    root.addEventListener('pointerdown', leave, true);
    return () => {
      clearTimeout(timer);
      root.removeEventListener('pointerover', over);
      root.removeEventListener('pointerout', out);
      root.removeEventListener('pointerdown', leave, true);
    };
  }, [scope]);
  return (
    tip && (
      <Tooltip
        content={{
          children: <span className={classes.text}>{tip.text}</span>,
          className: classes.box,
        }}
        relationship="inaccessible"
        positioning={{ target: tip.target }}
        visible
        onVisibleChange={(_, data) => {
          if (!data.visible) show(null);
        }}
      />
    )
  );
}
