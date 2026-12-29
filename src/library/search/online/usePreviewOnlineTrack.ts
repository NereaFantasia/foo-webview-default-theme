import { useCallback, useContext } from 'react';
import { useService } from '../../../kit/useService.ts';
import { onlineKey, withOnlineTrack } from '../../../playback/onlineTracks.ts';
import type { MusicTrack } from '../../../server/musicObjects.ts';
import { TablePreviewContext } from '../../../table/tableContext.ts';
import { onlinePlayKey } from './onlinePlay.ts';

/** 把在线列表里落到的曲目交给右侧卡的信息页。没有占位地址时（后端没连上一类）保持原来的预览 */
export function usePreviewOnlineTrack(): (track: MusicTrack) => void {
  const preview = useContext(TablePreviewContext);
  const player = useService(onlinePlayKey);
  return useCallback(
    (track) => {
      const path = preview && player.paths([track])?.[0];
      if (!path) return;
      const bare = {
        handle: path,
        path,
        absolutePath: path,
        subsong: 0,
        title: '',
        artist: '',
        artists: [],
        album: '',
        trackNumber: 0,
        discNumber: 0,
        duration: 0,
        rating: 0,
      };
      preview(withOnlineTrack(bare, new Map([[onlineKey(track.ref), track]])));
    },
    [preview, player],
  );
}
