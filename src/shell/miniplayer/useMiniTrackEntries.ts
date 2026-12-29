import { useAtomValueRawSync, useStore } from 'jotai/react';
import { miniWindowAtom, miniWindowKey } from '../../host/miniWindow.ts';
import { batchAbilities } from '../../host/trackOrigin.ts';
import { translateAtom } from '../../i18n/locale.ts';
import type { ContextMenuEntry } from '../../kit/context-menu/contextMenuItems.ts';
import { useService } from '../../kit/useService.ts';
import { nowPlayingMenuKey } from '../../playback/now-playing/nowPlayingMenu.ts';
import { onlineInfoOf, onlineRefOf, onlineTracksAtom } from '../../playback/onlineTracks.ts';
import { sourcePlaylistAtom } from '../../playback/playbackSource.ts';
import { playlistsAtom } from '../../playback/playlists.ts';
import { pathOf } from '../../playback/queue/queueMenu.ts';
import { newListName } from '../../playback/queue/queueRowCommands.ts';
import type { UpNextTrack } from '../../playback/queue/upNextModel.ts';
import { trackSeed } from '../../playback/radioSeed.ts';
import { displayOf } from '../../track/displayTrack.ts';
import { useSendToMore } from '../../track/SendToMenu.tsx';
import { trackActionsKey } from '../../track/trackActions.ts';
import {
  trackMenuEntries,
  type GoToTarget,
  type TrackMenuItem,
} from '../../track/trackMenuEntries.ts';
import { useCreateStation } from '../../track/useCreateStation.ts';
import { useFavoriteMenu } from '../../track/useFavoriteMenu.ts';
import { useTrackGoTo } from '../../track/useTrackGoTo.ts';

/** 要去的地方在完整界面里：包一层，先回去再打开。没能回去时不打开 */
export function useAfterLeaving(): (open: () => void) => () => void {
  const store = useStore();
  const mini = useService(miniWindowKey);
  return (open) => () =>
    void mini.leave().then(() => {
      if (!store.get(miniWindowAtom).active) open();
    });
}

/** 菜单里作用于曲目的几组项，规则与页面的曲目菜单相同。不适用的一组是空的 */
export interface MiniTrackEntries {
  /** 含在线曲目时为空，它们不进媒体库 */
  readonly send: readonly ContextMenuEntry[];
  /** 只有在线曲目有 */
  readonly favorite: readonly ContextMenuEntry[];
  /** 这一组与下面两组只作用于一首，`tracks` 有多首时为空 */
  readonly album: readonly ContextMenuEntry[];
  readonly artist: readonly ContextMenuEntry[];
  readonly station: readonly ContextMenuEntry[];
}

/** `inSource` 为真表示曲目来自正在播放的那张列表，「发送到」不列它。打开菜单时调返回的函数取各组 */
export function useMiniTrackEntries(
  tracks: readonly UpNextTrack[],
  inSource: boolean,
): () => MiniTrackEntries {
  const t = useAtomValueRawSync(translateAtom);
  const online = useAtomValueRawSync(onlineTracksAtom);
  const store = useStore();
  const menu = useService(nowPlayingMenuKey);
  const actions = useService(trackActionsKey);
  const favorites = useFavoriteMenu();
  const openSendTo = useSendToMore();
  const afterLeaving = useAfterLeaving();
  const only = tracks.length === 1 ? (tracks[0] ?? null) : null;
  const goTo = useTrackGoTo(only);
  const station = useCreateStation(trackSeed(only, online));
  return () => {
    const paths = tracks.map(pathOf);
    const source = inSource ? store.get(sourcePlaylistAtom) : null;
    const targets = store
      .get(playlistsAtom)
      .items.filter(({ guid }) => guid !== source)
      .map(({ guid, name, isLocked }) => ({ guid, name, locked: isLocked }));
    const leaving = (target: GoToTarget): GoToTarget => ({
      ...target,
      // 完整界面停在那一页也要列出：选它就是回去
      here: false,
      open: target.open && afterLeaving(target.open),
    });
    const handlers = {
      play() {},
      next() {},
      enqueue() {},
      sendToNew() {
        const name = newListName(
          t,
          tracks.map((track) => displayOf(track, online, t)),
        );
        void menu.report(actions.sendPathsToNew(paths, name));
      },
      sendTo: (target: (typeof targets)[number]) =>
        void menu.report(actions.sendPathsTo(paths, target)),
    };
    const entries = (item: TrackMenuItem) =>
      trackMenuEntries([item], {
        t,
        usable: true,
        multiple: false,
        playNextBlocked: false,
        targets,
        handlers,
        sendToMore: afterLeaving(() => openSendTo(targets, handlers.sendTo)),
        goTo: goTo && {
          album: goTo.album && leaving(goTo.album),
          artists: goTo.artists.map(leaving),
        },
        rating: null,
        properties: null,
        more: [],
        station,
      });
    const refs = tracks.flatMap((track) => {
      const ref = onlineRefOf(track.path);
      return ref ? [{ ref, item: onlineInfoOf(track.path, online) }] : [];
    });
    return {
      send: tracks.length > 0 && batchAbilities(paths).libraryActions ? entries('send-to') : [],
      favorite: refs.length === tracks.length ? favorites('track', refs) : [],
      album: entries('go-to-album'),
      artist: entries('go-to-artist'),
      station: entries('create-station'),
    };
  };
}
