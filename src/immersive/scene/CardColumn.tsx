import type { CSSProperties, ReactNode, RefObject } from 'react';
import { LIST_HEAD_HEIGHT } from './cardVariables.ts';
import { LIST_VARIABLES } from './listMaterial.ts';
import { SIDE_EDGE, SIDE_MAX_WIDTH } from './sideBox.ts';
import styles from './CardColumn.module.css';

interface CardColumnProps {
  /** 写入根节点的 data-scene-element 标记 */
  readonly element: string;
  /** 列上沿相对侧栏顶部的位移与总高度（像素），与封面列对齐 */
  readonly top: number;
  readonly height: number;
  /** 渐隐带高（像素），取列表一行的高：行要在碰到滚动容器的裁切线之前淡完，带至少得有一行那么高 */
  readonly fade: number;
  /** 悬浮在列底的定位键 */
  readonly toolbar: ReactNode;
  /** 滚动容器的引用：供上层控制滚动位置 */
  readonly scrollerRef: RefObject<HTMLDivElement | null>;
  readonly children: ReactNode;
}

/**
 * 沉浸视图侧栏列的外壳（队列页、历史页共用）
 *
 * 只给位置、宽度与滚动容器，行与节头的外观由列表自己画（变量清单与归属见 `scene/cardVariables.ts`）；定位键悬浮在列底
 * 位置与宽度：上沿与高度由预设写进来（对齐封面列整组），左缘、右边距与宽度上限同歌词栏的文字区（`sideBox.ts`）
 * 滚动容器向上下各多伸出一条渐隐带（`fade`，写成 `--queue-fade`），带在整组之外，整组范围内的行是不透明的，
 * 静止时第一行与整组上沿齐；定位键仍锚在列底，不随容器伸出。上下两端的行随滚动淡出、变糊，写在样式里
 * 行的状态底写在这里（`scene/listMaterial.ts`）
 */
export function CardColumn(props: CardColumnProps) {
  const { element, top, height, fade, toolbar, scrollerRef, children } = props;
  const variables: CSSProperties & Record<`--${string}`, string> = {
    '--column-top': `${top}px`,
    '--column-height': `${height}px`,
    '--queue-fade': `${fade}px`,
    '--column-start': `${SIDE_EDGE.start}px`,
    '--column-end': `${SIDE_EDGE.end}px`,
    '--column-max': `${SIDE_MAX_WIDTH}px`,
    '--queue-reveal-top': `${fade + LIST_HEAD_HEIGHT}px`,
    '--queue-reveal-bottom': `${fade}px`,
    ...LIST_VARIABLES,
  };
  return (
    <div className={styles.frame} style={variables} data-scene-element={element}>
      <div ref={scrollerRef} className={styles.scroller}>
        {children}
      </div>
      {toolbar}
    </div>
  );
}
