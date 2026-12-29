import { Button } from '@fluentui/react-components';
import { Edit20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import type { ReactNode } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { useSearchSession } from './searchContext.ts';
import styles from './SearchHeader.module.css';

/** 结果页头：查询词与编辑键，右端是来源菜单；没有在线来源时不给 `source` */
export function SearchHeader({
  text,
  source,
}: {
  readonly text: string;
  readonly source?: ReactNode;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const viewControls = useViewControlStyles();
  const session = useSearchSession();
  return (
    <header className={styles.header}>
      <div className={styles.heading}>
        <h1 data-tip={text}>{text}</h1>
        <Tooltip content={t('search.edit')} relationship="label">
          <Button
            className={viewControls.icon}
            appearance="subtle"
            icon={<Edit20Regular />}
            aria-label={t('search.edit')}
            onClick={() => session.show(text)}
          />
        </Tooltip>
      </div>
      {source && <div className={styles.source}>{source}</div>}
    </header>
  );
}
