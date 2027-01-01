import {
  ArrowShuffle16Regular,
  ChevronDown16Regular,
  ChevronRight16Regular,
} from '@fluentui/react-icons';
import type { LibraryTrack } from 'foo-webview-sdk';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect } from 'react';
import { translateAtom } from '../i18n/locale.ts';
import type { Translate } from '../i18n/translate.ts';
import { pluralAtom } from '../i18n/plural.ts';
import type { TablePoint } from '../table/tableItems.ts';
import { TrackContextMenu } from '../track/TrackContextMenu.tsx';
import { trackDiagnosis } from '../covers/coverDiagnosis.ts';
import {
  GO_TO_ITEMS,
  type TrackMenuGroups,
  type TrackMenuItem,
} from '../track/trackMenuEntries.ts';
import { useTrackMenuRating } from '../track/useTrackMenuRating.ts';
import { MENU_HANDLES_LIMIT } from './albumMenu.ts';
import { trackPathOf } from '../host/libraryContract.ts';
import { trackMenuAtom } from './trackMenu.ts';
import { useService } from '../kit/useService.ts';
import { LIBRARY_SOURCE } from '../playback/playbackSource.ts';
import { pathHandlers, trackActionsKey } from '../track/trackActions.ts';
import { albumListKey } from './album-list/albumList.ts';
import { ratingsKey } from '../track/trackRatings.ts';
import { FACT_GAP } from '../kit/factGap.ts';

export interface TrackMenuProps {
  readonly at: TablePoint | null;
  readonly onClose: () => void;
  readonly isCurrent?: () => boolean;
  /** 本页自己的命令，在「属性」之前单独一组 */
  readonly extra?: readonly TrackMenuItem[];
  readonly group?: {
    readonly label: string;
    readonly collapsed: boolean;
    readonly toggle: () => void;
    readonly expandSiblings: () => void;
  };
}

/** 发送到新播放列表时的名字：同一张专辑就用专辑名，否则写「某首等 N 首」 */
export function batchNameOf(
  tracks: readonly Pick<LibraryTrack, 'title' | 'album'>[],
  t: Translate,
): string {
  const first = tracks[0];
  return new Set(tracks.map((track) => track.album)).size === 1 && first?.album
    ? first.album
    : t('trackMenu.batchName', {
        first: first?.title ?? '',
        count: tracks.length,
        rest: Math.max(0, tracks.length - 1),
      });
}

export function TrackMenu({ at, onClose, isCurrent, extra, group }: TrackMenuProps) {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const menu = useAtomValueRawSync(trackMenuAtom);
  const trackActions = useService(trackActionsKey);
  const albumList = useService(albumListKey);
  const ratings = useService(ratingsKey);
  const open = at !== null;
  useEffect(() => {
    if (open) return () => albumList.menu.close();
  }, [open, albumList]);
  const { tracks, anchor } = menu;
  const rating = useTrackMenuRating(t, ratings, tracks, menu.ratingStamp, open);
  const paths = tracks.map(trackPathOf);
  const single = tracks.length === 1 ? tracks[0] : undefined;

  const count = t(plural(tracks.length, 'trackMenu.selectedOne', 'trackMenu.selected'), {
    count: tracks.length,
  });
  const artists = new Set(tracks.map((track) => track.artist));
  const meta = single ? single.artist : artists.size === 1 ? tracks[0]?.artist : undefined;
  const batchName = batchNameOf(tracks, t);
  const base = pathHandlers(trackActions, paths, batchName, LIBRARY_SOURCE);
  // 单选且页面给了沿列表起播的做法：「播放」与双击一样，接着往下播；多选时页面可以换掉播放与发送
  const handlers =
    single && menu.play && !group
      ? { ...base, play: menu.play }
      : menu.batch && !group
        ? { ...base, ...menu.batch }
        : base;
  const groups: TrackMenuGroups = group
    ? {
        play: [
          { action: 'play', label: t('context.playGroup') },
          {
            kind: 'command',
            id: 'shuffle-group',
            label: t('context.shuffleGroup'),
            icon: <ArrowShuffle16Regular />,
            disabled: !paths.length,
            onSelect: () =>
              void trackActions.playPaths(
                paths,
                Math.floor(Math.random() * paths.length),
                LIBRARY_SOURCE,
              ),
          },
          'play-next',
          'enqueue',
        ],
        keep: ['send-to', 'rating'],
        page: [
          {
            kind: 'command',
            id: 'toggle-group',
            label: t(group.collapsed ? 'context.expandGroup' : 'context.collapseGroup'),
            icon: group.collapsed ? <ChevronRight16Regular /> : <ChevronDown16Regular />,
            onSelect: group.toggle,
          },
          {
            kind: 'command',
            id: 'expand-siblings',
            label: t('context.expandSiblings'),
            icon: <ChevronDown16Regular />,
            onSelect: group.expandSiblings,
          },
        ],
      }
    : {
        play: ['play', 'play-next', 'enqueue', 'create-station'],
        keep: ['send-to', 'rating'],
        goTo: GO_TO_ITEMS,
        page: extra,
      };
  return (
    <TrackContextMenu
      at={at}
      isCurrent={isCurrent}
      surfaceAttributes={{ 'data-track-menu': true }}
      targetKey={JSON.stringify([tracks.map((track) => track.handle), anchor?.handle])}
      title={group?.label ?? (single ? single.title || single.path : count)}
      subtitle={
        group
          ? count
          : !single && anchor
            ? [meta, t('context.clickedTitle', { title: anchor.title || anchor.path })]
                .filter(Boolean)
                .join(FACT_GAP)
            : meta
      }
      groups={groups}
      usable={paths.length > 0}
      multiple={tracks.length > 1}
      targets={menu.targets}
      handlers={handlers}
      anchor={anchor}
      tracks={tracks}
      diagnose={anchor ? () => trackDiagnosis(anchor) : undefined}
      rating={rating}
      tree={menu.tree}
      runCommand={(node) => void trackActions.runCommandIn(menu.tree, node)}
      treeLimited={tracks.length > MENU_HANDLES_LIMIT}
      retryTree={() => void albumList.menu.retry()}
      onClose={() => {
        albumList.menu.close();
        onClose();
      }}
    />
  );
}
