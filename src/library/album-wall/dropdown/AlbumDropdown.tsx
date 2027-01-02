import { Button, makeStyles, mergeClasses } from '@fluentui/react-components';
import { Tooltip } from '../../../kit/Tooltip.tsx';
import { Dismiss16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { translateAtom } from '../../../i18n/locale.ts';
import styles from './AlbumDropdown.module.css';
import { DropdownBed } from './AlbumDropdownArt.tsx';
import { AlbumDropdownContent } from './AlbumDropdownContent.tsx';
import { dropdownFrame, dropdownPanelWidth } from '../albumDropdown.ts';
import { snapToDevicePixel } from '../albumGridLayout.ts';
import type { RowLayout } from '../../cover-tile/tileGeometry.ts';
import type { MenuPoint } from '../../albumMenu.ts';
import { albumKeyOf } from '../../../host/libraryContract.ts';
import { pixelStep, type FoldState } from './foldClock.ts';
import type { FoldSlotView } from './wallFold.ts';
import type { FoldPainter } from './useAlbumDropdown.ts';
import type { TracksMemory } from './useTracksMemory.ts';
import { REFLOW_KEY_ATTR } from '../../cover-tile/tileReflow.ts';
import { dropdownReflowKey } from '../wallReflow.ts';
import { useViewControlStyles } from '../../../theme/controlStyles.ts';
import { colorSchemeAtom } from '../../../theme/colorScheme.ts';
import { STEADY_SCALE } from '../../../motion/steadyText.ts';

/** 同行切换不同专辑时曲目加载超时阈值，单位毫秒；超时后旧内容置灰且头部显示加载动画 */
const DIM_AFTER_MS = 300;
/** 展开时内容从上方移到位，走的是下面几行的几成：比它们慢，看着在墙的下面一层 */
const PARALLAX = 0.3;
/** 露出这么高时上沿的阴影全显，CSS 像素；再矮就跟着减淡，合拢时不留一道黑线 */
const SILL_FULL = 24;
/** 同一行换一张时，字与曲目往左右错开多远，CSS 像素 */
const SWAP_SLIDE = 32;

const useStyles = makeStyles({
  close: { position: 'absolute' },
});

const clamp = (value: number) => Math.min(1, Math.max(0, value));

/**
 * 换张换到几成时各部分的样子，`side` 是新的在旧的右边（1）还是左边（-1）。旧的字先淡完，新的再出来；封面与底
 * 盖着旧的淡入，中间没有两张都淡掉的一刻
 */
const SWAP_PARTS: Readonly<Record<string, (swap: number, side: number) => Keyframe>> = {
  bed: (swap) => ({ opacity: swap }),
  cover: (swap) => ({ opacity: clamp(1.6 * swap) }),
  in: (swap, side) => ({
    opacity: clamp(1.8 * swap - 0.4),
    translate: `${side * SWAP_SLIDE * (1 - swap)}px 0`,
    scale: STEADY_SCALE,
  }),
  out: (swap, side) => ({
    opacity: clamp(1 - 3 * swap),
    translate: `${-side * SWAP_SLIDE * swap}px 0`,
    scale: STEADY_SCALE,
  }),
};

export interface AlbumDropdownProps {
  readonly view: FoldSlotView;
  /** 被点的图块在行里的列 */
  readonly column: number;
  /** 条目在行层坐标系中的垂直坐标，单位 CSS 像素 */
  readonly top: number;
  /** 上方已展开的面板数量，用于折叠分组联动平移（见 `foldGroups`） */
  readonly group: number;
  readonly row: RowLayout;
  readonly rowIndex: number;
  /** 此刻的样子，按下拉的身份 */
  readonly stateOf: (id: number) => FoldState;
  /** 登记自己的关键帧，答撤销的函数 */
  readonly attach: (id: number, paint: FoldPainter) => () => void;
  /** 与封面墙交接曲目区的样子 */
  readonly memory: TracksMemory;
  readonly onClose: () => void;
  readonly onMenu: (point: MenuPoint) => void;
}

/**
 * 封面墙行内展开的专辑：墙从被点那一行下面分开，露出下面一层
 *
 * 布局高度在首帧即为目标值。底贴着下面几行一起移动，它的下沿就是露出的边；内容往回移，净走得比底慢。
 * 开合的时钟经 `attach` 取关键帧，只动位移与不透明度，动画期间各部分都不重画
 */
export const AlbumDropdown = memo(function AlbumDropdown(props: AlbumDropdownProps) {
  const { view, row, attach, stateOf } = props;
  const t = useAtomValueRawSync(translateAtom);
  const classes = useStyles();
  const controls = useViewControlStyles();
  const scheme = useAtomValueRawSync(colorSchemeAtom);
  const { previous } = view;
  const width = dropdownPanelWidth(row);
  const frame = dropdownFrame(width);
  // 换成更矮的一张时先按原来的高画，露出的部分才有底
  const extent = Math.max(view.panel, Math.ceil(stateOf(view.id).visible));
  const direction = previous ? Math.sign(props.column - previous.column) || 1 : 1;

  // 内容多走的一段占底高的几成。起点取整到设备像素，见 `pixelStep`；之后不变，改高时内容才不跳
  const [lag] = useState(() => {
    const step = pixelStep(window.devicePixelRatio || 1);
    return (Math.round((PARALLAX * view.panel) / step) * step) / view.panel;
  });

  const well = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const ground = useRef<HTMLDivElement>(null);
  const front = useRef<HTMLDivElement>(null);
  const shade = useRef<HTMLDivElement>(null);
  const sill = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const parts = [...(well.current?.querySelectorAll<HTMLElement>('[data-swap]') ?? [])];
    const paint: FoldPainter = (states) => [
      // 曲目在展开途中才到，`STEADY_SCALE` 让文字不按半路的位置对齐；内容在底里面，底带了就够
      [
        sheet.current,
        states.map((at) => ({ translate: `0 ${at.visible - extent}px`, scale: STEADY_SCALE })),
      ],
      [
        front.current,
        states.map(({ visible, open, depth }) => ({
          translate: `0 ${extent - visible - lag * depth * (1 - open)}px`,
        })),
      ],
      [
        ground.current,
        states.every(({ depth }) => depth === extent)
          ? []
          : states.map(({ depth }) => ({ scale: `1 ${depth / extent}` })),
      ],
      [shade.current, states.map(({ open }) => ({ opacity: 1 - open }))],
      [sill.current, states.map(({ visible }) => ({ opacity: Math.min(1, visible / SILL_FULL) }))],
      ...parts.map((part): [HTMLElement, Keyframe[]] => {
        const look = SWAP_PARTS[part.dataset['swap'] ?? ''];
        return [part, look ? states.map(({ swap }) => look(swap, direction)) : []];
      }),
    ];
    return attach(view.id, paint);
  });

  const [dim, setDim] = useState(false);
  const waiting = view.waiting !== null;
  useEffect(() => {
    setDim(false);
    if (!waiting) return;
    const timer = setTimeout(() => setDim(true), DIM_AFTER_MS);
    return () => clearTimeout(timer);
  }, [waiting]);

  const vars: CSSProperties & Record<`--${string}`, string> = {
    '--panel-height': `${view.panel}px`,
    '--panel-extent': `${extent}px`,
    '--panel-padding': `${frame.padding}px`,
    '--panel-gap': `${frame.gap}px`,
    '--head-height': `${frame.head}px`,
    '--cover-size': `${frame.cover}px`,
  };
  const contents = previous ? [previous.album, view.album] : [view.album];
  const enters = (album: (typeof contents)[number]) => previous !== null && album === view.album;
  return (
    <div
      role="row"
      aria-rowindex={props.rowIndex + 1}
      data-fold-slot={view.id}
      data-fold={props.group || undefined}
      {...{ [REFLOW_KEY_ATTR]: dropdownReflowKey(view.id) }}
      data-closing={view.closing || undefined}
      data-scheme={scheme}
      data-narrow={frame.narrow || undefined}
      className={styles.slot}
      style={{
        ...vars,
        transform: `translateY(${snapToDevicePixel(props.top)}px)`,
        width,
      }}
    >
      <div
        className={styles.panel}
        role="gridcell"
        aria-colspan={row.perRow}
        aria-label={view.album.name}
        data-album-dropdown={albumKeyOf(view.album)}
      >
        <div ref={well} className={styles.well}>
          <div ref={sheet} className={styles.sheet} data-dropdown-sheet>
            <div ref={ground} className={styles.ground} aria-hidden>
              {contents.map((album) => (
                <DropdownBed key={albumKeyOf(album)} album={album} enter={enters(album)} />
              ))}
            </div>
            <div className={styles.stage}>
              <div ref={front} className={styles.front}>
                {contents.map((album) => {
                  const leave = album !== view.album;
                  return (
                    <AlbumDropdownContent
                      key={albumKeyOf(album)}
                      album={album}
                      moving={!leave && view.moving}
                      dim={!leave && dim}
                      panelWidth={width}
                      panelHeight={leave && previous ? previous.panel : view.panel}
                      enter={enters(album)}
                      leave={leave}
                      memory={leave || view.closing ? null : props.memory}
                      onMenu={props.onMenu}
                    />
                  );
                })}
                <Tooltip content={t('album.dropdownClose')} relationship="label">
                  <Button
                    className={mergeClasses(classes.close, controls.icon, styles.close)}
                    appearance="subtle"
                    shape="circular"
                    icon={<Dismiss16Regular />}
                    data-dropdown-close
                    onClick={props.onClose}
                  />
                </Tooltip>
              </div>
            </div>
            <div ref={shade} className={styles.shade} aria-hidden />
            <div className={styles.lip} aria-hidden />
          </div>
          <div ref={sill} className={styles.sill} aria-hidden />
        </div>
      </div>
    </div>
  );
});
