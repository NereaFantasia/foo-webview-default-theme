import { useAtomValueRawSync } from 'jotai/react';
import { capsuleBlurAtom } from '../theme/playerBarStyle.ts';

/** 由上到下的几条带：下沿离卡片上缘的距离与模糊半径，最后一条以下是清楚的内容 */
const BANDS = [
  { end: 28, radius: 16 },
  { end: 50, radius: 8 },
  { end: 70, radius: 3.6 },
  { end: 87, radius: 1.4 },
] as const;
/** 相邻两条带的过渡宽度（高斯的 σ） */
const BLEND = 6.5;
/** 带以下不再处理的起点：最后一条的过渡在这里已经结束 */
const REST = 108;
/** 滤镜区域离元素边缘的余量，容纳伸出卡片的页面背景 */
const MARGIN = 32;
const TOP = -64;
/** 滤镜区域的宽高，大于任何窗口即可，浏览器只算看得见的部分 */
const EXTENT = 8000;

/** 页面滚过开头一段时逐级加深，序号与 `CentralView.module.css` 的 `page-blur` 对应；0 级不改变画面 */
const STEPS = [0, 0.25, 0.5, 0.75, 1] as const;

const STRIP = { x: -MARGIN, y: TOP, width: EXTENT, height: REST - TOP };
/** 权重柔化之前的范围，上下各多出一段，柔化时边缘不变淡 */
const WEIGHT = { x: -MARGIN, y: 2 * TOP, width: EXTENT, height: 2 * (REST - TOP) };

/**
 * 页面内容的渐进模糊：越靠卡片上缘越糊
 *
 * 各条带各自从原图模糊一次，乘上自己的权重再相加，权重处处和为 1。不要改成后一层接着前一层的结果做：
 * 一个中间结果被用两次，浏览器就算两次，层数一多滚动会掉帧
 * 每条带由「从顶到自己下沿」减去「从顶到上一条下沿」得到，不能各画各的矩形：缩放比例不是整数时下沿落在半个像素上，
 * 相邻两个矩形都往外取整，重叠的一行权重算两次，柔化后成为横向的亮带
 */
function PageBlurFilter({ step, strength }: { readonly step: number; readonly strength: number }) {
  const parts = strength > 0 ? [...BANDS, { end: 2 * REST, radius: 0 }] : [];
  return (
    <filter
      id={`page-blur-${step}`}
      filterUnits="userSpaceOnUse"
      primitiveUnits="userSpaceOnUse"
      x={-MARGIN}
      y={TOP}
      width={EXTENT}
      height={EXTENT}
      colorInterpolationFilters="sRGB"
    >
      {parts.map(({ end, radius }, index) => {
        const source = radius > 0 ? `blur${index}` : 'SourceGraphic';
        return [
          radius > 0 && (
            <feGaussianBlur
              key={`blur${index}`}
              {...STRIP}
              in="SourceGraphic"
              stdDeviation={radius * strength}
              result={source}
            />
          ),
          <feFlood
            key={`cover${index}`}
            {...WEIGHT}
            height={end - WEIGHT.y}
            result={`cover${index}`}
          />,
          index > 0 && (
            <feComposite
              key={`band${index}`}
              {...WEIGHT}
              in={`cover${index}`}
              in2={`cover${index - 1}`}
              operator="out"
              result={`band${index}`}
            />
          ),
          <feGaussianBlur
            key={`weight${index}`}
            {...STRIP}
            in={index > 0 ? `band${index}` : 'cover0'}
            stdDeviation={`0 ${BLEND}`}
            result={`weight${index}`}
          />,
          <feComposite
            key={`part${index}`}
            {...STRIP}
            in={source}
            in2={`weight${index}`}
            operator="in"
            result={index === 0 ? 'sum0' : `part${index}`}
          />,
          index > 0 && (
            <feComposite
              key={`sum${index}`}
              {...STRIP}
              in={`sum${index - 1}`}
              in2={`part${index}`}
              operator="lighter"
              result={`sum${index}`}
            />
          ),
        ];
      })}
      {parts.length > 0 ? (
        <>
          <feFlood {...STRIP} result="strip" />
          <feComposite
            in="SourceGraphic"
            in2="strip"
            operator="out"
            x={-MARGIN}
            y={TOP}
            width={EXTENT}
            height={EXTENT}
            result="rest"
          />
          <feMerge>
            <feMergeNode in="rest" />
            <feMergeNode in={`sum${parts.length - 1}`} />
          </feMerge>
        </>
      ) : (
        <feOffset in="SourceGraphic" />
      )}
    </filter>
  );
}

/**
 * 渐进模糊的滤镜定义，由中央区挂到页面上（`CentralView.module.css`）。悬浮栏的背景模糊关掉时不给定义
 */
export function PageBlurFilters() {
  const blurred = useAtomValueRawSync(capsuleBlurAtom);
  if (!blurred) return null;
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden>
      {STEPS.map((strength, step) => (
        <PageBlurFilter key={step} step={step} strength={strength} />
      ))}
    </svg>
  );
}
