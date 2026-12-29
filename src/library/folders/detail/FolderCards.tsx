import { Button } from '@fluentui/react-components';
import { Tooltip } from '../../../kit/Tooltip.tsx';
import {
  ChevronRight16Regular,
  Folder16Regular,
  MoreHorizontal20Regular,
  Play16Filled,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../../../i18n/locale.ts';
import { PrimaryPlayButton } from '../../../theme/PrimaryPlayButton.tsx';
import { CoverGrid } from '../../cover-tile/CoverGrid.tsx';
import type { TileMetrics } from '../../cover-tile/tileGeometry.ts';
import type { TablePoint } from '../../../table/tableItems.ts';
import type { FoldersTarget } from '../actions/foldersActions.ts';
import type { FolderNode } from '../tree/foldersModel.ts';
import type { FolderGroup } from './foldersStructure.ts';
import { FolderArt } from './FolderArt.tsx';
import styles from './FolderCards.module.css';
import { useService } from '../../../kit/useService.ts';
import { foldersKey } from '../foldersServices.ts';

/** 卡片的几何：封面下面隔 8px 是名字一行（20px）与曲目数一行（24px） */
const CARD_METRICS: TileMetrics = { gap: 16, textHeight: 52, lineHeight: 20 };

interface Entry {
  readonly node: FolderNode;
  /** 取封面用的那一首；只列目录、不读曲目时没有 */
  readonly first: FolderGroup['tracks'][number] | undefined;
}

export interface FolderCardsProps {
  readonly groups: readonly FolderGroup[];
  readonly directories?: readonly FolderNode[];
  /** 封面的目标边长，像素 */
  readonly size: number;
  onMenu(target: FoldersTarget, point: TablePoint): void;
}
export function FolderCards({ groups, directories, size, onMenu }: FolderCardsProps) {
  const t = useAtomValueRawSync(translateAtom);
  const folders = useService(foldersKey);
  const entries: readonly Entry[] =
    directories?.map((node) => ({ node, first: undefined })) ??
    groups.map((group) => ({ node: group.node, first: group.tracks[0] }));
  return (
    <div className={styles.root}>
      <CoverGrid
        shape={{ ...CARD_METRICS, size }}
        items={entries}
        keyOf={(entry) => entry.node.key}
        render={({ node, first }) => (
          <div
            className={styles.card}
            onContextMenu={(event) => {
              event.preventDefault();
              onMenu({ nodes: [node] }, { x: event.clientX, y: event.clientY });
            }}
          >
            <button
              type="button"
              className={styles.open}
              data-press-menu
              data-tip={node.absolutePath}
              aria-description={node.absolutePath}
              aria-label={t('folders.enter', { name: node.name })}
              onClick={() => void folders.visit(node.key)}
            >
              <FolderArt track={first} size={size} side="var(--tile-size)" />
              <span className={styles.name}>
                <Folder16Regular />
                <span>{node.name}</span>
                <ChevronRight16Regular />
              </span>
            </button>
            <span className={styles.play}>
              <PrimaryPlayButton
                shape="circular"
                icon={<Play16Filled />}
                aria-label={t('folders.play')}
                data-tip={t('folders.play')}
                tabIndex={-1}
                onClick={() => void folders.actions.run({ nodes: [node] }, 'play')}
              />
            </span>
            <div className={styles.footer}>
              <span>{t('folders.trackCount', { count: node.count })}</span>
              <Tooltip content={t('common.more')} relationship="label">
                <Button
                  size="small"
                  appearance="transparent"
                  icon={<MoreHorizontal20Regular />}
                  onClick={(event) => {
                    const rect = event.currentTarget.getBoundingClientRect();
                    onMenu({ nodes: [node] }, { x: rect.x, y: rect.bottom });
                  }}
                />
              </Tooltip>
            </div>
          </div>
        )}
      />
    </div>
  );
}
