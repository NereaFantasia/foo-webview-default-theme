import { Play20Filled } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import type { DragEvent, ReactElement, ReactNode } from 'react';
import { translateAtom } from '../../../i18n/locale.ts';
import type { TablePoint } from '../../../table/tableItems.ts';
import { colorSchemeAtom } from '../../../theme/colorScheme.ts';
import { PrimaryPlayButton } from '../../../theme/PrimaryPlayButton.tsx';
import { menuAt } from '../online/OnlineItems.tsx';
import { Marked } from '../../../track/TitleMarks.tsx';
import styles from './BestCard.module.css';

/**
 * 最佳匹配的卡片：封面完整露出，同一张封面化开作底。点卡片打开这一项，右下角的键起播。
 * 封面由调用方给，边长与圆角读 `--tile-size`、`--tile-radius`
 */
export function BestCard({
  art,
  round = false,
  title,
  titleMark,
  detail,
  keysTheme,
  dataset,
  onOpen,
  onPlay,
  onMenu,
  onDragStart,
}: {
  readonly art: ReactNode;
  /** 艺人的圆形头像 */
  readonly round?: boolean;
  readonly title: string;
  /** 标题后的标记 */
  readonly titleMark?: ReactNode;
  /** 种类与署名一类的一行字 */
  readonly detail: string;
  /** 用封面的颜色画播放键 */
  keysTheme(key: ReactElement): ReactNode;
  readonly dataset?: Readonly<Record<`data-${string}`, string | true | undefined>>;
  onOpen(): void;
  /** 不给时没有播放键 */
  onPlay?: (() => unknown) | undefined;
  onMenu?: ((at: TablePoint) => void) | undefined;
  onDragStart?: ((event: DragEvent<HTMLElement>) => void) | undefined;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const scheme = useAtomValueRawSync(colorSchemeAtom);
  return (
    <div
      className={styles.card}
      data-scheme={scheme}
      data-round={round || undefined}
      data-best-match
      {...dataset}
      draggable={onDragStart !== undefined}
      onDragStart={onDragStart}
      onContextMenu={onMenu && ((event) => menuAt(event, onMenu))}
    >
      <div className={styles.glow} aria-hidden>
        {art}
      </div>
      <button
        type="button"
        className={styles.open}
        aria-label={title}
        aria-description={detail}
        data-tip={[title, detail].filter(Boolean).join('\n')}
        data-press-menu
        onClick={onOpen}
      />
      <div className={styles.art} aria-hidden>
        {art}
      </div>
      <div className={styles.foot}>
        <div className={styles.labels} aria-hidden>
          <Marked mark={titleMark}>
            <span className={styles.title}>{title}</span>
          </Marked>
          <span className={styles.detail}>{detail}</span>
        </div>
        {onPlay &&
          keysTheme(
            <PrimaryPlayButton
              shape="circular"
              size="large"
              className={styles.play}
              icon={<Play20Filled />}
              aria-label={t('search.play', { title })}
              onClick={onPlay}
            />,
          )}
      </div>
    </div>
  );
}
