import {
  ArrowClockwise16Regular,
  ArrowCollapseAll16Regular,
  ArrowExpandAll16Regular,
  ChevronDown16Regular,
  ChevronRight16Regular,
  Delete16Regular,
  FolderOpen16Regular,
  Library16Regular,
  Pin16Regular,
  PinOff16Regular,
  VideoClip16Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../../../i18n/locale.ts';
import type { ContextMenuCommand } from '../../../kit/context-menu/contextMenuItems.ts';
import { isVideoPath } from '../../../track/mediaKind.ts';
import type { TablePoint } from '../../../table/tableItems.ts';
import { TrackContextMenu } from '../../../track/TrackContextMenu.tsx';
import { trackDiagnosis } from '../../../covers/coverDiagnosis.ts';
import { GO_TO_ITEMS, type TrackMenuGroups } from '../../../track/trackMenuEntries.ts';
import { trackDisplayTitle } from '../../../track/trackDisplayTitle.ts';
import { useTrackMenuRating } from '../../../track/useTrackMenuRating.ts';
import type { FoldersTarget } from './foldersActions.ts';
import { useFoldersMenu } from './useFoldersMenu.ts';
import { useService } from '../../../kit/useService.ts';
import { foldersKey } from '../foldersServices.ts';
import { foldersPrefsAtom } from '../foldersPrefs.ts';
import { foldersTreeAtom } from '../tree/foldersTree.ts';
import { ratingsKey } from '../../../track/trackRatings.ts';

export interface FoldersMenuProps {
  readonly target: FoldersTarget;
  readonly point: TablePoint;
  onClose(): void;
  isCurrent?(): boolean;
}

export function FoldersMenu({ target, point, onClose, isCurrent }: FoldersMenuProps) {
  const t = useAtomValueRawSync(translateAtom);
  const folders = useService(foldersKey);
  const ratings = useService(ratingsKey);
  const { pins } = useAtomValueRawSync(foldersPrefsAtom);
  const catalog = useAtomValueRawSync(foldersTreeAtom);
  const menu = useFoldersMenu(target);
  const rating = useTrackMenuRating(t, ratings, menu.tracks ?? [], menu.ratingStamp, true);
  const single = target.trackMenu && target.tracks?.length === 1 ? target.tracks[0] : undefined;
  const anchor = target.anchor ?? single;
  const ready = { nodes: target.nodes, tracks: menu.tracks ?? undefined };
  const node = target.nodes.length === 1 ? target.nodes[0] : undefined;
  const directory = !target.tracks || target.nodeMenu;
  const expand = (open: boolean) => () => {
    for (const item of target.nodes) void folders.tree.expand(item.key, open);
  };
  const expandAll = (open: boolean) => () =>
    void folders.tree.expandRecursive(
      target.nodes.map((item) => item.key),
      open,
    );
  const page: ContextMenuCommand[] = [];
  if (directory)
    page.push(
      {
        kind: 'command',
        id: 'expand',
        label: t('folders.expand'),
        icon: <ChevronDown16Regular />,
        onSelect: expand(true),
      },
      {
        kind: 'command',
        id: 'collapse',
        label: t('folders.collapse'),
        icon: <ChevronRight16Regular />,
        onSelect: expand(false),
      },
      {
        kind: 'command',
        id: 'expand-recursive',
        label: t('folders.expandRecursive'),
        icon: <ArrowExpandAll16Regular />,
        onSelect: expandAll(true),
      },
      {
        kind: 'command',
        id: 'collapse-recursive',
        label: t('folders.collapseRecursive'),
        icon: <ArrowCollapseAll16Regular />,
        onSelect: expandAll(false),
      },
    );
  if (directory && node && menu.realDirectory)
    page.push({
      kind: 'command',
      id: 'explore',
      label: t('folders.explore'),
      icon: <FolderOpen16Regular />,
      onSelect: () => void folders.actions.explore(node),
    });
  if (target.header && node) {
    const pinned = pins.some((pin) => pin.key === node.key);
    page.push({
      kind: 'command',
      id: 'pin',
      label: t(pinned ? 'folders.unpin' : 'folders.pin'),
      icon: pinned ? <PinOff16Regular /> : <Pin16Regular />,
      onSelect: () => folders.prefs.pin(node),
    });
  }
  if (target.header)
    page.push({
      kind: 'command',
      id: 'refresh',
      label: t('folders.refresh'),
      icon: <ArrowClockwise16Regular />,
      disabled: catalog.status === 'loading',
      onSelect: () => void folders.tree.retry(),
    });
  if (target.trackMenu && target.tracks?.length) {
    const tracks = target.tracks;
    page.push({
      kind: 'command',
      id: 'trash',
      label: t('folders.trash'),
      icon: <Delete16Regular />,
      onSelect: () => folders.trash.prepare(tracks),
    });
  }
  const groups: Omit<TrackMenuGroups, 'info'> = {
    play: [
      'play',
      'play-next',
      'enqueue',
      // 只有右键单个视频文件时出；执行与「播放」同一条路，起播成功后才进视频页
      ...(single && isVideoPath(single.path)
        ? [
            {
              kind: 'command' as const,
              id: 'play-watch',
              label: t('folders.playWatch'),
              icon: <VideoClip16Regular />,
              disabled: menu.loading || !menu.tracks?.length,
              onSelect: () => void folders.playAndWatch(ready),
            },
          ]
        : []),
      'create-station',
    ],
    keep: [
      'send-to',
      'rating',
      ...(directory
        ? [
            {
              kind: 'command' as const,
              id: 'autoplaylist',
              label: t('folders.autoplaylist'),
              icon: <Library16Regular />,
              disabled: menu.loading || !menu.tracks?.length,
              onSelect: () => void folders.actions.autoplaylist(target),
            },
          ]
        : []),
    ],
    goTo: target.trackMenu ? GO_TO_ITEMS : [],
    page,
  };
  return (
    <TrackContextMenu
      at={point}
      isCurrent={isCurrent}
      targetKey={JSON.stringify([
        target.nodes.map((item) => item.key),
        target.tracks?.map((item) => item.handle),
        target.nodeMenu,
      ])}
      title={
        single
          ? trackDisplayTitle(single)
          : target.tracks && !target.nodeMenu
            ? t('folders.trackCount', { count: target.tracks.length })
            : (node?.name ?? t('folders.selected', { count: target.nodes.length }))
      }
      subtitle={
        menu.loading
          ? t('folders.loading')
          : single
            ? [single.artist, single.album].filter(Boolean).join(' - ')
            : anchor
              ? t('context.clickedTitle', { title: trackDisplayTitle(anchor) })
              : undefined
      }
      groups={groups}
      usable={!menu.loading && !!menu.tracks?.length}
      multiple={!!target.tracks && target.tracks.length > 1 && !target.nodeMenu}
      targets={menu.targets}
      handlers={{
        play: () => void folders.actions.run(ready, 'play'),
        next: () => void folders.actions.run(ready, 'next'),
        enqueue: () => void folders.actions.run(ready, 'queue'),
        sendToNew: () => void folders.actions.run(ready, 'new'),
        sendTo: ({ guid }) => void folders.actions.run(ready, { guid }),
      }}
      anchor={anchor ?? null}
      tracks={menu.tracks ?? []}
      diagnose={anchor ? () => trackDiagnosis(anchor) : undefined}
      rating={rating}
      tree={menu.tree}
      runCommand={(command) => void folders.actions.native(menu.tree, command)}
      treeLimited={(menu.tracks?.length ?? 0) > 500}
      retryTree={menu.retry}
      onClose={onClose}
    />
  );
}
