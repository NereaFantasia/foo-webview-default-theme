import { Crop16Regular, Delete16Regular, Filter16Regular } from '@fluentui/react-icons';
import type { MenuCommand } from 'foo-webview-sdk';
import { fb } from 'foo-webview-sdk/bridge';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { useEffect, useRef } from 'react';
import type { MessageKey } from '../i18n/en.ts';
import { translateAtom } from '../i18n/locale.ts';
import { pluralAtom } from '../i18n/plural.ts';
import { ratingValueOf } from '../host/contextMenu.ts';
import { batchAbilities } from '../host/trackOrigin.ts';
import { onlineInfoOf, onlineTracksAtom } from '../playback/onlineTracks.ts';
import { countRows, rowsOf, type SelectionRanges } from '../table/rangeSelection.ts';
import type { TablePoint } from '../table/tableItems.ts';
import { TrackContextMenu } from '../track/TrackContextMenu.tsx';
import { trackDiagnosis } from '../covers/coverDiagnosis.ts';
import { GO_TO_ITEMS, hostRatingEntry, type TrackMenuGroups } from '../track/trackMenuEntries.ts';
import { useOnlineTrackEntries } from '../track/useOnlineTrackEntries.ts';
import { useTrackMenuRating } from '../track/useTrackMenuRating.ts';
import type { PlaylistMenuTracks } from './playlistMenuTracks.ts';
import { usePlaylistMenuTracks } from './usePlaylistMenuTracks.ts';
import { conditionChoices, type RowConditionField } from './filter/rowConditions.ts';
import { playlistsAtom } from '../playback/playlists.ts';
import { SEND_TO_INLINE_LIMIT } from './playlistTrackActions.ts';
import type { PlaylistView } from './playlistView.ts';
import { playPlaylistSelection } from './playPlaylistSelection.ts';
import { useService } from '../kit/useService.ts';
import { LIBRARY_SOURCE } from '../playback/playbackSource.ts';
import { trackActionsKey } from '../track/trackActions.ts';
import { playlistPageKey } from './playlistPageServices.ts';
import { playlistActionsKey } from './playlistActions.ts';
import { playlistRowsKey } from './playlistRows.ts';
import { ratingsKey } from '../track/trackRatings.ts';
import { keyHint } from '../nav/commandRegistry.ts';
import { REMOVE_TRACKS_KEYS } from '../nav/trackTableKeys.ts';
import { FACT_GAP } from '../kit/factGap.ts';

export interface PlaylistMenuTarget {
  readonly at: TablePoint;
  readonly ranges: SelectionRanges;
  readonly row: number;
  readonly contentVersion: number;
  readonly ratingTracks: PlaylistMenuTracks | null;
}

export interface PlaylistTrackMenuProps {
  readonly guid: string;
  readonly target: PlaylistMenuTarget | null;
  readonly view: PlaylistView;
  readonly total: number;
  readonly onClose: () => void;
  readonly isCurrent?: () => boolean;
  /** 菜单里的「播放」起播失败时传 `true`，再次起播时传 `false` */
  readonly onPlayFailed: (failed: boolean) => void;
}

const FILTER_LABELS: Record<RowConditionField, MessageKey> = {
  artist: 'playlistPage.filterArtist',
  album: 'playlistPage.filterAlbum',
  genre: 'playlistPage.filterGenre',
  year: 'playlistPage.filterYear',
};

export function PlaylistTrackMenu({
  guid,
  target,
  view,
  total,
  onClose,
  isCurrent,
  onPlayFailed,
}: PlaylistTrackMenuProps) {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const store = useStore();
  const page = useService(playlistPageKey);
  const playlistActions = useService(playlistActionsKey);
  const playlistRows = useService(playlistRowsKey);
  const trackActions = useService(trackActionsKey);
  const ratings = useService(ratingsKey);
  const selectedTracks = usePlaylistMenuTracks(guid, target);
  const onlineEntries = useOnlineTrackEntries(selectedTracks.tracks);
  const online = useAtomValueRawSync(onlineTracksAtom);
  const paths = selectedTracks.tracks.map((track) => track.path);
  // 选中的里有在线曲目时本菜单不出评分项，「更多命令」里宿主自己的评分随之不置灰
  const onlinePicked = !batchAbilities(paths).hostCommands;
  const directRating = useTrackMenuRating(
    t,
    ratings,
    selectedTracks.tracks,
    selectedTracks.stamps,
    target !== null,
  );
  const rating = selectedTracks.failed
    ? {
        ...directRating,
        disabled: false,
        reason: undefined,
        items: [
          { kind: 'status' as const, id: 'rating-read-failed', label: t('context.tracksFailed') },
          {
            kind: 'command' as const,
            id: 'rating-retry',
            label: t('menu.retry'),
            keepOpen: true,
            onSelect: selectedTracks.retry,
          },
        ],
      }
    : directRating;
  const { tree, known } = useAtomValueRawSync(page.menu.stateAtom);
  const open = target !== null;
  useEffect(() => {
    if (open) return () => page.menu.close();
  }, [open, page]);
  const lists = useAtomValueRawSync(playlistsAtom).items;
  const playAttempt = useRef(0);
  useEffect(
    () => () => {
      playAttempt.current += 1;
    },
    [],
  );
  const ranges = target?.ranges ?? [];
  const count = countRows(ranges);
  const inline = count <= SEND_TO_INLINE_LIMIT;
  const entry = lists.find((item) => item.guid === guid);
  const locked = entry?.isLocked ?? true;
  const anchor = target ? view.trackOf(target.row) : undefined;
  const single = count === 1 ? anchor : undefined;
  const first = view.trackOf(ranges[0]?.start ?? -1);
  const name =
    single?.album ||
    t('trackMenu.batchName', {
      first: first?.title ?? '',
      count,
      rest: Math.max(0, count - 1),
    });
  const valid = () =>
    target !== null &&
    store.get(playlistRows.stateOf(guid)).contentVersion === target.contentVersion &&
    (isCurrent?.() ?? true);
  const run = (node: MenuCommand) => {
    const value = ratingValueOf(known.rating, node);
    void page.menu.run(node).then((ok) => {
      if (ok && value !== null && inline)
        ratings.assume(
          rowsOf(ranges).flatMap((row) => view.trackOf(row) ?? []),
          value,
        );
    });
  };
  const groups: Omit<TrackMenuGroups, 'info'> = {
    play: [
      inline ? 'play' : { action: 'play', disabled: true, reason: t('context.selectionLimited') },
      'play-next',
      'enqueue',
      'play-mv',
      'create-station',
    ],
    keep: [
      ...onlineEntries,
      inline
        ? 'send-to'
        : {
            kind: 'command',
            id: 'send-to',
            label: t('albumDetail.sendTo'),
            disabled: !known.sendToDialog,
            onSelect: () => {
              if (known.sendToDialog) run(known.sendToDialog);
            },
          },
      'rating',
    ],
    goTo: GO_TO_ITEMS,
    page: [
      {
        kind: 'submenu',
        id: 'filter',
        label: t('playlistPage.filterBy'),
        icon: <Filter16Regular />,
        disabled: !anchor,
        detail: count > 1 ? t('trackMenu.clickedTrack') : undefined,
        items: (anchor ? conditionChoices(anchor) : []).map(
          ({ field, condition, usable }, index) => ({
            kind: 'command',
            id: `filter:${index}`,
            data: { 'data-filter': field },
            label: t(FILTER_LABELS[field]),
            detail: condition.value,
            disabled: !usable,
            onSelect: () => page.filter.addCondition(guid, condition),
          }),
        ),
      },
      {
        kind: 'command',
        id: 'remove',
        label: t('playlistPage.remove'),
        icon: <Delete16Regular />,
        keys: keyHint(REMOVE_TRACKS_KEYS),
        disabled: !count || locked,
        reason: locked ? t('playlist.lockedReason') : undefined,
        onSelect: () => void page.tracks.remove(guid),
      },
      {
        kind: 'command',
        id: 'crop',
        label: t('playlistPage.crop'),
        icon: <Crop16Regular />,
        disabled: !count || locked || view.shape === 'filtered' || count >= total,
        reason: locked ? t('playlist.lockedReason') : undefined,
        onSelect: () => void page.tracks.crop(guid),
      },
    ],
  };
  return (
    <TrackContextMenu
      at={target?.at ?? null}
      surfaceAttributes={{ 'data-playlist-track-menu': true }}
      objects={{
        paths,
        titles: selectedTracks.tracks.map(
          (track) => onlineInfoOf(track.path, online)?.title ?? track.title,
        ),
        keepSend: true,
      }}
      targetKey={JSON.stringify([guid, target?.contentVersion, ranges, target?.row])}
      title={
        single
          ? single.title || single.path
          : t(plural(count, 'album.menuTracksOne', 'album.menuTracks'), { count })
      }
      subtitle={
        single?.artist ??
        [entry?.name, anchor && t('context.clickedTitle', { title: anchor.title || anchor.path })]
          .filter(Boolean)
          .join(FACT_GAP)
      }
      isCurrent={valid}
      groups={groups}
      usable={count > 0}
      multiple={count > 1}
      tracks={selectedTracks.tracks}
      targets={lists
        .filter((item) => item.guid !== guid)
        .map((item) => ({ guid: item.guid, name: item.name, locked: item.isLocked }))}
      handlers={{
        play: () => {
          const attempt = ++playAttempt.current;
          onPlayFailed(false);
          // 单选：与双击同一条，沿这张列表从这一行往下播，来源记这张列表
          if (count === 1 && target) {
            void playlistActions.play(guid, target.row).then((ok) => {
              if (attempt === playAttempt.current) onPlayFailed(!ok);
            });
            return;
          }
          void playPlaylistSelection(fb, guid, ranges, valid, (paths) =>
            trackActions.playPaths(paths, 0, LIBRARY_SOURCE),
          ).then((ok) => {
            if (attempt === playAttempt.current) onPlayFailed(!ok);
          });
        },
        next: () => void page.tracks.queueNext(guid, ranges),
        enqueue: () => void page.tracks.queueLast(guid, ranges),
        sendToNew: () => void page.tracks.sendToNew(guid, ranges, name),
        sendTo: (into) => void page.tracks.sendTo(guid, ranges, into.guid),
      }}
      anchor={anchor ?? null}
      diagnose={anchor ? () => trackDiagnosis(anchor) : undefined}
      rating={inline ? rating : hostRatingEntry(t, known.rating, (node) => run(node))}
      ratingCovers={!onlinePicked && (!inline || !directRating.disabled)}
      covered={[{ command: !inline ? known.sendToDialog : null, label: t('albumDetail.sendTo') }]}
      tree={tree}
      runCommand={run}
      retryTree={() => void page.menu.prepare(guid)}
      onClose={() => {
        page.menu.close();
        onClose();
      }}
    />
  );
}
