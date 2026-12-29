import { useAtomValueRawSync } from 'jotai/react';
import { useEffect } from 'react';
import type { ContextMenuEntry } from '../kit/context-menu/contextMenuItems.ts';
import { useService } from '../kit/useService.ts';
import {
  onlineInfoOf,
  onlineRefOf,
  onlineTracksAtom,
  onlineTracksKey,
} from '../playback/onlineTracks.ts';
import { useDownloadMenu } from './download/useDownloadMenu.ts';
import { useFavoriteMenu } from './useFavoriteMenu.ts';

/** 按地址给一批曲目出收藏与下载，全是在线曲目时才有。还没取过的展示信息顺带向后端要，收藏快照与下载用它 */
export function useOnlineTrackEntries(
  tracks: readonly { readonly path: string }[],
): ContextMenuEntry[] {
  const favoriteMenu = useFavoriteMenu();
  const downloadMenu = useDownloadMenu();
  const online = useAtomValueRawSync(onlineTracksAtom);
  const service = useService(onlineTracksKey);
  const picked = tracks.flatMap(({ path }) => {
    const ref = onlineRefOf(path);
    return ref ? [{ ref, item: onlineInfoOf(path, online) }] : [];
  });
  // 已取到和正在取的由服务跳过，每次渲染都交给它
  useEffect(() => {
    if (picked.length) service.want(picked.map(({ ref }) => ref));
  });
  return picked.length === tracks.length
    ? [...favoriteMenu('track', picked), ...downloadMenu(picked)]
    : [];
}
