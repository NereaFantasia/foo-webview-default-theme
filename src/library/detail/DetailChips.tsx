import { makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import type { ReactElement, ReactNode } from 'react';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { ObjectLink } from '../../nav/ObjectLink.tsx';
import type { ObjectRef } from '../../nav/objectRef.ts';
import { ELEVATION_RING, TRAY_SURFACE } from '../../theme/keyTray.ts';
import styles from './DetailChips.module.css';

/** 一个信息块 */
export interface DetailChip {
  readonly text: string;
  /** 字前面表示类别的图标，高 16；同一种信息在各页用同一枚 */
  readonly icon?: ReactElement;
  /** 代替字画出来的标记；`text` 仍用于复制与悬停说明 */
  readonly mark?: ReactNode;
  /** 悬停时的说明；不给时写块上的字 */
  readonly tooltip?: string;
  /** 字可点时给它的去向；打不开时只显示。给了之后键盘停在链接上，块本身不再停 */
  readonly to?: ObjectRef | null;
}

// 与页头的圆键同一种质感，投影浅得多：信息块不是键，不浮起来
const useStyles = makeStyles({
  chip: {
    position: 'relative',
    '@media (forced-colors: none)': {
      ...TRAY_SURFACE,
      boxShadow: `${tokens.shadow2}, ${ELEVATION_RING}`,
    },
  },
});

/** 同一类的几个词，中间用细竖线隔开；用作信息块的 `mark` */
export function ChipWords({ words }: { readonly words: readonly string[] }) {
  return (
    <span className={styles.words}>
      {words.map((word) => (
        <span key={word}>{word}</span>
      ))}
    </span>
  );
}

const icon = (chip: DetailChip) => chip.icon && <span className={styles.icon}>{chip.icon}</span>;

/**
 * 信息块：只陈述信息、不是键。每项一个带高光的圆角矩形，放不下时换行。
 * 专辑、歌单与单曲页的头部和封面墙的下拉共用；质感的变量由祖先上的 `useKeyTrayVarStyles` 给
 */
export function DetailChips({
  chips,
  copy,
  oneLine = false,
}: {
  readonly chips: readonly DetailChip[];
  /** 给了时单击没有去向的块复制上面的字 */
  readonly copy?: ((text: string) => void) | null;
  /** 只占一行、高 24，放不下的几项不显示 */
  readonly oneLine?: boolean;
}) {
  const classes = useStyles();
  const shown = chips.filter((chip) => chip.text !== '');
  if (!shown.length) return null;
  const chipClass = mergeClasses(styles.chip, classes.chip);
  return (
    <span className={styles.chips} data-one-line={oneLine || undefined}>
      {shown.map((chip, index) => (
        <Tooltip key={index} content={chip.tooltip ?? chip.text} relationship="description">
          {copy && !chip.to ? (
            <button
              type="button"
              className={chipClass}
              data-press="off"
              data-detail-chip
              onClick={() => copy(chip.text)}
            >
              {icon(chip)}
              {chip.mark ?? <span className={styles.text}>{chip.text}</span>}
            </button>
          ) : (
            <span className={chipClass} tabIndex={chip.to ? undefined : 0} data-detail-chip>
              {icon(chip)}
              {chip.mark ?? (
                <span className={styles.text}>
                  {chip.to ? <ObjectLink to={chip.to}>{chip.text}</ObjectLink> : chip.text}
                </span>
              )}
            </span>
          )}
        </Tooltip>
      ))}
    </span>
  );
}
