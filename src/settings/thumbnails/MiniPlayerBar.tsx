import type { PlayerBarSize, SizedPlayerBarStyle } from '../../theme/playerBarStyle.ts';
import { Block, Dot } from './MiniShapes.tsx';

/** 播放控制组：乱序、上一首、播放、下一首、循环，播放键在 `x`；`step` 是键距 */
function Keys({ x, y, step }: { readonly x: number; readonly y: number; readonly step: number }) {
  return (
    <>
      {[-2, -1, 0, 1, 2].map((slot) => {
        const main = Math.abs(slot) < 2;
        return (
          <Dot key={slot} x={x + slot * step} y={y} r={main ? 9 : 8} tone={main ? 'hard' : 'mid'} />
        );
      })}
    </>
  );
}

/** 右边的工具：输出设备、音量条、桌面歌词，底栏另有迷你与沉浸键；从 `right` 往左排 */
function Tools({
  right,
  y,
  bar,
}: {
  readonly right: number;
  readonly y: number;
  readonly bar?: boolean;
}) {
  let cursor = right;
  const dots: number[] = [];
  for (let index = 0; index < (bar ? 3 : 1); index += 1) {
    dots.push(cursor - 9);
    cursor -= 32;
  }
  return (
    <>
      {dots.map((x) => (
        <Dot key={x} x={x} y={y} r={9} tone="mid" />
      ))}
      <Block x={cursor - 100} y={y - 2} w={100} h={4} tone="soft" />
      <Block x={cursor - 100} y={y - 2} w={66} h={4} tone="hard" />
      <Dot x={cursor - 126} y={y} r={9} tone="mid" />
    </>
  );
}

/** 显示屏：封面、曲名与署名；`progress` 为真时贴底画一条进度线 */
function Lcd({
  x,
  y,
  w,
  h,
  progress = false,
}: {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly progress?: boolean;
}) {
  const text = x + h + 12;
  return (
    <>
      <Block x={x} y={y} w={w} h={h} r={8} tone="elevated" />
      <Block x={x + 1} y={y + 1} w={h - 2} h={h - 2} r={7} tone="mid" />
      <Block x={text} y={y + h * 0.18} w={Math.min(130, w * 0.28)} h={11} tone="hard" />
      <Block x={text} y={y + h * 0.5} w={Math.min(96, w * 0.2)} h={9} tone="soft" />
      <Block x={x + w - 150} y={y + h * 0.18} w={64} h={11} tone="soft" />
      <Dot x={x + w - 24} y={y + h / 2} r={6} tone="mid" />
      {progress && (
        <>
          <Block x={text} y={y + h - 7} w={w - h - 36} h={3} tone="soft" />
          <Block x={text} y={y + h - 7} w={(w - h - 36) * 0.32} h={3} tone="accent" />
        </>
      )}
    </>
  );
}

/** 独立的进度条，两端是已播与总长；底栏的大、中档用 */
function Through({ x, y, w }: { readonly x: number; readonly y: number; readonly w: number }) {
  return (
    <>
      <Block x={x} y={y - 3} w={26} h={6} tone="mid" />
      <Block x={x + 36} y={y - 1.5} w={w - 72} h={3} tone="soft" />
      <Block x={x + 36} y={y - 1.5} w={(w - 72) * 0.3} h={3} tone="accent" />
      <Block x={x + w - 26} y={y - 3} w={26} h={6} tone="mid" />
    </>
  );
}

function BottomBar({ size }: { readonly size: PlayerBarSize }) {
  if (size === 'large')
    return (
      <>
        <Through x={108} y={722} w={1140} />
        <Block x={32} y={720} w={64} h={64} r={6} tone="mid" />
        <Block x={108} y={742} w={150} h={14} tone="hard" />
        <Block x={108} y={765} w={110} h={11} tone="soft" />
        <Keys x={640} y={758} step={40} />
        <Tools right={1247} y={758} bar />
      </>
    );
  if (size === 'medium')
    return (
      <>
        <Through x={16} y={726} w={1248} />
        <Keys x={86} y={766} step={28} />
        <Lcd x={340} y={742} w={600} h={48} />
        <Tools right={1259} y={766} bar />
      </>
    );
  return (
    <>
      <Keys x={86} y={772} step={28} />
      <Lcd x={430} y={750} w={420} h={44} progress />
      <Tools right={1259} y={772} bar />
    </>
  );
}

function TitlebarBar({ size }: { readonly size: PlayerBarSize }) {
  return (
    <>
      {[100, 140, 184, 226].map((x) => (
        <Dot key={x} x={x} y={24} r={9} tone="mid" />
      ))}
      {size === 'large' && (
        <>
          <Lcd x={320} y={2} w={640} h={48} progress />
          <Dot x={1100} y={24} r={9} tone="mid" />
          <Dot x={1130} y={24} r={9} tone="mid" />
        </>
      )}
      {size === 'medium' && <Lcd x={370} y={4} w={540} h={46} progress />}
      {size === 'small' && <Lcd x={430} y={8} w={420} h={40} progress />}
    </>
  );
}

function CapsuleBar({ size }: { readonly size: PlayerBarSize }) {
  if (size === 'large')
    return (
      <>
        <Block x={332} y={684} w={868} h={100} r={12} tone="elevated" />
        <Block x={340} y={692} w={84} h={84} r={6} tone="mid" />
        <Block x={436} y={698.5} w={684} h={3} tone="soft" />
        <Block x={436} y={698.5} w={684 * 0.3} h={3} tone="accent" />
        <Block x={1128} y={696} w={58} h={6} tone="mid" />
        <Block x={436} y={722} w={150} h={13} tone="hard" />
        <Block x={436} y={744} w={110} h={11} tone="soft" />
        <Block x={436} y={764} w={76} h={10} tone="soft" />
        <Keys x={766} y={744} step={40} />
        <Tools right={1146} y={744} />
        <Dot x={1172} y={744} r={9} tone="mid" />
      </>
    );
  if (size === 'medium')
    return (
      <>
        <Block x={332} y={712} w={868} h={72} r={12} tone="elevated" />
        <Block x={344} y={710.5} w={844} h={3} tone="soft" />
        <Block x={344} y={710.5} w={844 * 0.3} h={3} tone="accent" />
        <Keys x={426} y={748} step={28} />
        <Lcd x={546} y={724} w={440} h={48} />
        <Tools right={1176} y={748} />
      </>
    );
  return (
    <>
      <Block x={332} y={724} w={868} h={60} r={12} tone="elevated" />
      <Keys x={426} y={754} step={28} />
      <Lcd x={566} y={732} w={400} h={44} progress />
      <Tools right={1176} y={754} />
    </>
  );
}

/** 缩略图里的播放栏：分档的三种形态、三档大小各一版，几何取自真实界面（1280 × 800 的窗口） */
export function MiniPlayerBar({
  bar,
  size,
}: {
  readonly bar: SizedPlayerBarStyle;
  readonly size: PlayerBarSize;
}) {
  if (bar === 'bottom') return <BottomBar size={size} />;
  if (bar === 'titlebar') return <TitlebarBar size={size} />;
  return <CapsuleBar size={size} />;
}
