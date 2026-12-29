import { Library32Regular, Search48Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../../i18n/locale.ts';
import { EmptyState } from '../../kit/EmptyState.tsx';
import type { BrowsePhase } from './albumBrowse.ts';
import styles from './BrowseEmptyState.module.css';
import { AddFoldersAction } from '../AddFoldersAction.tsx';

export interface BrowseEmptyStateProps {
  readonly phase: Extract<BrowsePhase, 'disabled' | 'empty' | 'noMatch'>;
}

/** 网格上没有图块可画时占住它的位置：媒体库没开、库是空的、过滤后一张不剩 */
export function BrowseEmptyState({ phase }: BrowseEmptyStateProps) {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <div className={styles.root} data-browse-empty={phase}>
      {phase === 'noMatch' ? (
        <EmptyState icon={<Search48Regular />} title={t('album.noMatch')} />
      ) : (
        <EmptyState
          icon={<Library32Regular />}
          title={t(phase === 'disabled' ? 'album.disabledTitle' : 'album.empty')}
          detail={phase === 'disabled' ? t('album.disabledDetail') : undefined}
        >
          <AddFoldersAction />
        </EmptyState>
      )}
    </div>
  );
}
