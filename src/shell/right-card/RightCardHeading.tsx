import { Button, mergeClasses } from '@fluentui/react-components';
import { ArrowLeft20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../../i18n/locale.ts';
import { NavKeyTray, useNavKeyStyles } from '../../kit/NavKeyTray.tsx';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import type { RightCardPage } from './rightCard.ts';
import { useRightCard } from './rightCardContext.ts';
import styles from './RightCardHeading.module.css';

/** 右侧卡下一级页面的返回键。没有历史可退时回到 `home` 那一页 */
export function RightCardBackKey({ home }: { readonly home: RightCardPage }) {
  const t = useAtomValueRawSync(translateAtom);
  const controls = useViewControlStyles();
  const keys = useNavKeyStyles();
  const { card } = useRightCard();
  return (
    <NavKeyTray round>
      <Tooltip content={t('nav.back')} relationship="label">
        <Button
          type="button"
          appearance="subtle"
          shape="circular"
          className={mergeClasses(controls.icon, keys.round)}
          icon={<ArrowLeft20Regular />}
          onClick={() => {
            if (!card.history.back()) card.history.replace({ id: home });
          }}
        />
      </Tooltip>
    </NavKeyTray>
  );
}

/** 右侧卡各页下一级的标题行 */
export function RightCardHeading({
  title,
  home,
  note,
}: {
  readonly title: string;
  /** 行首返回键的归处；省略时这一行不出返回键 */
  readonly home?: RightCardPage;
  /** 标题行右端的次要文字 */
  readonly note?: string;
}) {
  return (
    <div className={styles.root}>
      {home && <RightCardBackKey home={home} />}
      <strong>{title}</strong>
      {note && <span className={styles.note}>{note}</span>}
    </div>
  );
}
