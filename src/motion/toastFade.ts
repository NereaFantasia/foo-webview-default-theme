type Frames = Parameters<Element['animate']>[0];

function isFade(frames: Frames): boolean {
  if (Array.isArray(frames)) return frames.some((frame) => 'opacity' in frame);
  return frames !== null && 'opacity' in frames;
}

/**
 * Fluent 的通知在外层容器上播淡入淡出，播完也留着。外层有不透明度动画时，通知自己的背景模糊不生效，
 * 看上去是实底。让这一段改在通知自己身上播，占位的展开与收拢仍留在容器上；Fluent 照样等它播完
 *
 * 在通知的布局副作用里调用，早于容器播入场
 */
export function fadeOnToast(toast: HTMLElement): void {
  const holder = toast.closest<HTMLElement>('.fui-ToastContainer');
  if (!holder) return;
  const animate = holder.animate;
  holder.animate = (frames, options) =>
    animate.call(isFade(frames) ? toast : holder, frames, options);
}
