/** 粘住的节头的高，CSS 像素 */
export const LIST_HEAD_HEIGHT = 64;

/**
 * 沉浸视图队列页、历史页里行的外观变量。两处写、一处读：
 * - 列外壳（`CardColumn`）写状态底与已播行的内容档（`scene/listMaterial.ts`），另写渐隐带高 `--queue-fade`
 * - 这里写形状：行与行之间没有缝，悬停与选中的底圆角 8，封面 44，左右留白与节头相同，两边各对齐成一条线。上下留白各一条渐隐带高，
 *   静止时第一行与整组上沿齐，定位键浮在行上
 * - 节头粘在渐隐带下沿，字与缩略图比右侧卡大一档
 * - 读的一边是队列行与队列列表的样式（`playback/queue/`），每个变量都带缺省值，右侧卡不给这些变量
 *
 * 一行上各属性归谁：`opacity` 与 `filter` 归列外壳样式里的滚动渐隐；`transform` 归入退场动效，虚拟行的位置改用 `top`；
 * 拖动提起的行变淡经 `--lifted-opacity` 读进渐隐的关键帧。新加特效先对这张表，不要两处写同一个属性
 */
export const CARD_VARIABLES = {
  '--queue-row-radius': 'var(--borderRadiusXLarge)',
  '--queue-row-pad': 'var(--spacingHorizontalL)',
  '--queue-cover': '44px',
  '--queue-cover-radius': 'var(--borderRadiusXLarge)',
  '--queue-pad-top': 'var(--queue-fade)',
  '--queue-pad-inline': '0px',
  '--queue-pad-bottom': 'var(--queue-fade)',
  '--queue-head-pad': 'var(--spacingHorizontalL)',
  '--queue-head-sub-size': 'var(--fontSizeBase200)',
  '--queue-sticky-top': 'var(--queue-fade)',
  '--queue-up-head-h': `${LIST_HEAD_HEIGHT}px`,
  '--queue-up-title-size': 'var(--fontSizeBase400)',
  '--queue-up-title-line': 'var(--lineHeightBase400)',
  '--queue-ghost-radius': 'var(--borderRadius3XLarge)',
} as const;
