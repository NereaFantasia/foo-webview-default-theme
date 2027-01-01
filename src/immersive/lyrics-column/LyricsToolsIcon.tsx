import { useId } from 'react';

// 播放栏的键给键里所有 svg 定尺寸，不能嵌 Fluent 图标组件，路径取自 CommentText20Regular、
// CommentText20Filled 与 Wrench16Filled
const LYRICS_PATH =
  'M15.4 13.84h-4.92L6.21 17H6.2v-3.16H4.6c-.9 0-1.6-.71-1.6-1.56V5.57C3 4.7 3.7 4 4.6 4h10.8c.9 0 1.6.71 1.6 1.57v6.7c0 .86-.7 1.57-1.6 1.57m-10 3.76a1 1 0 0 0 1.4.2l4.01-2.96h4.59c1.44 0 2.6-1.15 2.6-2.56V5.57A2.6 2.6 0 0 0 15.4 3H4.6A2.6 2.6 0 0 0 2 5.57v6.7a2.6 2.6 0 0 0 2.6 2.57h.6v2.17q0 .33.2.6M9.5 10H15a.5.5 0 0 0 0-1H9.5a.5.5 0 0 0 0 1m-2-1H5a.5.5 0 0 0 0 1h2.5a.5.5 0 0 0 0-1M5 11a.5.5 0 0 0 0 1h5.5a.5.5 0 0 0 0-1zm7.5 1a.5.5 0 0 1 0-1H15a.5.5 0 0 1 0 1z';
const LYRICS_SOLID_PATH =
  'M5.4 17.6a1 1 0 0 0 1.4.2l4.01-2.96h4.59c1.44 0 2.6-1.15 2.6-2.56V5.57A2.6 2.6 0 0 0 15.4 3H4.6A2.6 2.6 0 0 0 2 5.57v6.7a2.6 2.6 0 0 0 2.6 2.57h.6v2.17q0 .33.2.6M9.5 10a.5.5 0 0 1 0-1H15a.5.5 0 0 1 0 1zm-2-1a.5.5 0 0 1 0 1H5a.5.5 0 0 1 0-1zM5 11h5.5a.5.5 0 0 1 0 1H5a.5.5 0 0 1 0-1m7.5 1a.5.5 0 0 1 0-1H15a.5.5 0 0 1 0 1z';
const WRENCH_PATH =
  'M11 1a4 4 0 0 0-3.9 4.91l-5.05 5.24a1.99 1.99 0 0 0 2.85 2.77l5-5.07a4 4 0 0 0 5.06-4.39.5.5 0 0 0-.85-.28L12 6.29 9.7 4l2.12-2.12a.5.5 0 0 0-.29-.84z';
/** 把 16 栅格的扳手放到 20 栅格的右下角 */
const WRENCH_BOX = 'translate(7.4 7.4) scale(0.78)';
/** 沿扳手轮廓挖缝的描边宽，单位是扳手的 16 栅格，露在外面的缝是它的一半 */
const GAP_STROKE = 3.1;

/** 歌词工具的图标：歌词气泡的右下角压一把扳手 */
export function LyricsToolsIcon({ filled = false }: { readonly filled?: boolean }) {
  const mask = `lyrics-tools-${useId().replace(/[^\w-]/g, '')}`;
  return (
    <svg viewBox="0 0 20 20" width={20} height={20} fill="currentColor" aria-hidden="true">
      {/* 遮罩按明度取舍：白色保留，黑色挖去 */}
      <mask id={mask} maskUnits="userSpaceOnUse" x="0" y="0" width={20} height={20}>
        <rect width={20} height={20} fill="white" />
        <path
          transform={WRENCH_BOX}
          d={WRENCH_PATH}
          fill="black"
          stroke="black"
          strokeWidth={GAP_STROKE}
          strokeLinejoin="round"
        />
      </mask>
      <path d={filled ? LYRICS_SOLID_PATH : LYRICS_PATH} mask={`url(#${mask})`} />
      <path transform={WRENCH_BOX} d={WRENCH_PATH} />
    </svg>
  );
}
