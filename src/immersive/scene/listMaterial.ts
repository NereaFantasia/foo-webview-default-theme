const FOREGROUND = 'var(--colorNeutralForeground1)';
const ACCENT = 'var(--accent)';

const overlay = (color: string, percent: number) =>
  `color-mix(in srgb, ${color} ${percent}%, transparent)`;

/**
 * 队列页与历史页的行与节头：平时不画底，直接透出沉浸背景，行与行之间是一条细线（列外壳样式）。
 * 悬停叠前景色 8%，选中叠封面强调色 24%，选中又悬停叠 30%；叠层只提亮不去色，背景的颜色透得过来，降级与减弱透明度时不变。
 * 名字就是队列行、节头与列表样式读的那一组（清单见 `scene/cardVariables.ts`），列外壳以下的页面直接继承
 */
export const LIST_VARIABLES: Readonly<Record<`--${string}`, string>> = {
  '--queue-card-hover': overlay(FOREGROUND, 8),
  '--queue-card-selected': overlay(ACCENT, 24),
  '--queue-card-selected-hover': overlay(ACCENT, 30),
};
