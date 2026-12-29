import { useId } from 'react';
import {
  DEFAULT_PLAYER_SIZES,
  type PlayerBarSize,
  type PlayerBarStyle,
} from '../../theme/playerBarStyle.ts';
import { MiniPlayerBar } from './MiniPlayerBar.tsx';
import { Block, Dot } from './MiniShapes.tsx';
import styles from './MiniWindow.module.css';

function Sidebar() {
  const rows = Array.from({ length: 6 }, (_, index) => 184 + index * 40);
  return (
    <>
      <Block x={12} y={56} w={236} h={34} tone="field" />
      <circle cx={31} cy={72} r={6} className={styles.stroke} />
      <Block x={50} y={69} w={64} h={6} tone="soft" />
      <Block x={26} y={106} w={20} h={20} r={5} tone="mid" />
      <Block x={58} y={111} w={56} h={11} tone="mid" />
      <Block x={26} y={156} w={72} h={9} tone="soft" />
      {rows.map((y, index) => (
        <g key={y}>
          {index === 2 && <Block x={8} y={y - 4} w={240} h={34} r={6} tone="field" />}
          {index === 2 && <Block x={8} y={y + 6} w={3} h={14} tone="accent" />}
          <Block x={26} y={y} w={20} h={20} r={5} tone={index === 2 ? 'hard' : 'mid'} />
          <Block
            x={58}
            y={y + 5}
            w={52 + ((index * 23) % 48)}
            h={11}
            tone={index === 2 ? 'hard' : 'mid'}
          />
        </g>
      ))}
      <Block x={26} y={440} w={84} h={9} tone="soft" />
      {[0, 1, 2].map((index) => (
        <g key={index}>
          <Block x={26} y={468 + index * 38} w={18} h={18} r={4} tone="soft" />
          <Block x={58} y={472 + index * 38} w={86 + index * 22} h={10} tone="soft" />
        </g>
      ))}
    </>
  );
}

/** 专辑网格骨架示意层 */
function Albums() {
  return (
    <>
      <Block x={304} y={84} w={116} h={36} r={8} tone="hard" />
      <Block x={432} y={98} w={56} h={14} tone="soft" />
      <Block x={304} y={140} w={88} h={34} r={8} tone="field" />
      <Block x={402} y={140} w={280} h={34} r={8} tone="field" />
      <Block x={692} y={140} w={120} h={34} r={8} tone="field" />
      <Block x={822} y={140} w={144} h={34} r={8} tone="field" />
      {Array.from({ length: 8 }, (_, index) => {
        const x = 304 + (index % 4) * 238;
        const y = 196 + Math.floor(index / 4) * 296;
        return (
          <g key={index}>
            <Block x={x} y={y} w={200} h={200} r={10} tone="soft" />
            <Block x={x} y={y + 214} w={150} h={13} tone="hard" />
            <Block x={x} y={y + 238} w={100} h={11} tone="soft" />
          </g>
        );
      })}
    </>
  );
}

/** 主视图通顶时顶部的一行：左右两组键，`strip` 时中间是顶部悬浮栏 */
function NavRow({ strip }: { readonly strip: boolean }) {
  return (
    <>
      <Block x={292} y={20} w={36} h={36} tone="elevated" />
      <Block x={336} y={20} w={67} h={36} tone="elevated" />
      <Block x={411} y={20} w={36} h={36} tone="elevated" />
      {strip && (
        <>
          <Block x={504} y={20} w={400} h={36} tone="elevated" />
          <Dot x={530} y={38} r={7} tone="hard" />
          <Dot x={556} y={38} r={7} tone="hard" />
          <Dot x={582} y={38} r={7} tone="hard" />
          <Block x={608} y={25} w={26} h={26} r={4} tone="mid" />
          <Block x={646} y={33} w={96} h={11} tone="hard" />
          <Block x={752} y={34} w={72} h={9} tone="soft" />
          <Dot x={880} y={38} r={6} tone="mid" />
          <Block x={608} y={53} w={130} h={3} tone="accent" />
        </>
      )}
      <Block x={942} y={20} w={140} h={36} tone="elevated" />
      {[964, 996, 1028, 1060].map((x) => (
        <Dot key={x} x={x} y={38} r={7} tone="mid" />
      ))}
    </>
  );
}

/** 底部通栏各档的高度不同，内容卡的底边随之上移；其余形态的播放栏浮在卡上 */
const BOTTOM_CARD_END: Readonly<Record<PlayerBarSize, number>> = {
  large: 704,
  medium: 712,
  small: 744,
};

/** 聚焦时只取窗口里播放栏所在的一带（宽 1280、高 208），缩略图的宽高比要与它一致：`FOCUS_ASPECT` */
const FOCUS_HEIGHT = 208;
export const FOCUS_ASPECT = `1280 / ${FOCUS_HEIGHT}`;

/**
 * 主界面微缩视图，以 1280×800 标准版式等比缩放呈现侧边栏、网格与播放栏；`size` 是播放栏的档位，缺省取该形态的缺省档，
 * 对不分档的顶部悬浮栏无效。除标题栏形态外主视图贴住窗口的顶边与右边；播放栏在主视图里时主视图没有边线，朝侧边栏渐隐。`focus` 只取播放栏所在的一带：标题栏形态取窗口顶部，其余取底部，用来对比同一形态下各档的差别
 *
 * 文本与图标抽象为中性及强调色色块，自适应当前深浅配色
 */
export function MiniWindow({
  bar,
  size = bar === 'overhead' ? 'medium' : DEFAULT_PLAYER_SIZES[bar],
  focus = false,
}: {
  readonly bar: PlayerBarStyle;
  readonly size?: PlayerBarSize | undefined;
  readonly focus?: boolean;
}) {
  const key = useId().replace(/[^\w-]/g, '');
  const inside = bar === 'capsule' || bar === 'overhead';
  const full = bar !== 'titlebar';
  // 主视图贴住窗口的顶边与右边：这两边多画 12，圆角落在画面外
  const top = full ? -12 : 52;
  const cardWidth = full ? 1024 : 996;
  const cardHeight = (bar === 'bottom' ? BOTTOM_CARD_END[size] : inside ? 812 : 788) - top;
  return (
    <svg
      className={styles.root}
      viewBox={
        focus
          ? `0 ${bar === 'titlebar' ? 0 : 800 - FOCUS_HEIGHT} 1280 ${FOCUS_HEIGHT}`
          : '0 0 1280 800'
      }
      preserveAspectRatio="xMidYMid slice"
      aria-hidden
      focusable="false"
    >
      <defs>
        <clipPath id={`${key}-card`}>
          <rect x={268} y={top} width={cardWidth} height={cardHeight} rx={12} />
        </clipPath>
      </defs>
      <rect width={1280} height={800} className={styles.window} />
      {!full && (
        <>
          <Dot x={26} y={26} r={3} tone="mid" />
          <Dot x={40} y={26} r={3} tone="mid" />
          <Dot x={54} y={26} r={3} tone="mid" />
        </>
      )}
      <g transform={`translate(${inside ? 8 : 0} ${full ? -40 : 0})`}>
        <Sidebar />
      </g>
      <rect
        x={268}
        y={top}
        width={cardWidth}
        height={cardHeight}
        rx={12}
        className={inside ? styles.feathered : styles.pane}
      />
      <g clipPath={`url(#${key}-card)`}>
        <Albums />
      </g>
      {/* 主视图通顶时窗口三键落在它里面，与顶部的一行在同一条中线上 */}
      <g transform={full ? 'translate(0 10)' : undefined}>
        <Block x={1166} y={25} w={16} h={2} tone="mid" />
        <rect x={1208} y={17} width={14} height={14} rx={2} className={styles.stroke} />
        <path d="M1246 17l14 14M1260 17l-14 14" className={styles.stroke} />
      </g>
      {full && (
        <g transform="translate(0 -4)">
          <NavRow strip={bar === 'overhead'} />
        </g>
      )}
      {bar !== 'overhead' && <MiniPlayerBar bar={bar} size={size} />}
    </svg>
  );
}
