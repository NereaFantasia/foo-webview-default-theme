import { useArrowNavigationGroup } from '@fluentui/react-components';
import { ChevronRight16Regular, Search48Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import type { ReactElement } from 'react';
import { translateAtom } from '../i18n/locale.ts';
import { EmptyState } from '../kit/EmptyState.tsx';
import { SettingsCard } from './SettingsCard.tsx';
import { SettingsGroup } from './SettingsGroup.tsx';
import { sectionOf, type SettingsSection } from './settingsNav.ts';
import styles from './SettingsResults.module.css';
import type { SettingsHit } from './settingsSearch.ts';

export interface SettingsResultsProps {
  readonly hits: readonly SettingsHit[];
  /** 目录里的分区，结果的图标取自所在的分区 */
  readonly sections: readonly { readonly id: SettingsSection; readonly icon: ReactElement }[];
  /** 窄页的页顶已有分区名，结果的标题只留给读屏 */
  readonly narrow: boolean;
  onOpen(hit: SettingsHit): void;
}

/** 查找设置的结果：每项一张可点的卡，说明行是它所在的位置 */
export function SettingsResults({ hits, sections, narrow, onOpen }: SettingsResultsProps) {
  const t = useAtomValueRawSync(translateAtom);
  const arrows = useArrowNavigationGroup({ axis: 'vertical' });
  if (hits.length === 0)
    return <EmptyState icon={<Search48Regular />} title={t('settings.findNone')} />;
  return (
    <SettingsGroup group="results" title={t('settings.findResults')} titleHidden={narrow}>
      <div className={styles.list} data-settings-results {...arrows}>
        {hits.map((hit) => {
          const section = sections.find(({ id }) => id === sectionOf(hit.entry.page));
          return (
            section && (
              <SettingsCard
                key={`${hit.entry.page}/${hit.entry.card ?? ''}/${hit.entry.title}`}
                icon={section.icon}
                title={hit.title}
                description={hit.path}
                onClick={() => onOpen(hit)}
              >
                {() => <ChevronRight16Regular />}
              </SettingsCard>
            )
          );
        })}
      </div>
    </SettingsGroup>
  );
}
