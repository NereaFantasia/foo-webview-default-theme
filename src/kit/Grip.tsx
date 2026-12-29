import styles from './Grip.module.css';

/**
 * 拖动手柄上的握条，放在手柄元素里作它的直接子元素。悬停一会儿出现，手柄键盘聚焦或带 `data-dragging` 时立即出现；
 * 拖动时取强调色，键盘聚焦时画焦点环。`shown` 为真时一直露出。尺寸由 `className` 给
 */
export function Grip({
  className,
  shown = false,
}: {
  readonly className?: string;
  readonly shown?: boolean;
}) {
  return (
    <span
      className={className ? `${styles.grip} ${className}` : styles.grip}
      data-shown={shown || undefined}
      aria-hidden="true"
    />
  );
}
