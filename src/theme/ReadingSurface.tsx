import styles from './ReadingSurface.module.css';

/**
 * 边缘先取得窗口背景，填充随后绘制；两者互为同级，避免磨砂底截断边缘的背景取样
 * `frame` 只给主视图用：圆角与细边宽度按用户选的主视图外框绘制。`feather` 时没有边框，边缘羽化
 */
export function ReadingSurface({
  frame = false,
  feather = false,
}: {
  readonly frame?: boolean;
  readonly feather?: boolean;
}) {
  return (
    <div
      className={styles.root}
      data-reading-surface
      data-frame={frame || undefined}
      data-feather={feather || undefined}
      data-pane-anchor={frame ? 'fill' : undefined}
      aria-hidden="true"
    >
      <div className={styles.edge} data-reading-edge />
      <div className={styles.fill} data-reading-fill />
    </div>
  );
}
