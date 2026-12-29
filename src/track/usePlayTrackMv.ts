import type { Track } from 'foo-webview-sdk';
import { useAtomValueRawSync, useSetAtom } from 'jotai/react';
import { useService } from '../kit/useService.ts';
import { historyKey } from '../nav/navHistory.ts';
import { requestedMvAtom } from '../playback/onlineLaunch.ts';
import { onlineInfoOf, onlinePathBeside, onlineTracksAtom } from '../playback/onlineTracks.ts';
import { queueKey } from '../playback/queue/queueServices.ts';
import { mvTrackRef } from '../server/musicObjects.ts';
import { trackActionsKey } from './trackActions.ts';

/**
 * 已交给 fb2k 的一首在线歌曲的「播放 MV」：立即播放它的 MV 并进视频页，播放列表与队列不变，放完接着原来的下一首。
 * 没有 MV 时为 null
 */
export function usePlayTrackMv(
  track: Partial<Pick<Track, 'path'>> | null | undefined,
): (() => void) | null {
  const online = useAtomValueRawSync(onlineTracksAtom);
  const { commands } = useService(queueKey);
  const history = useService(historyKey);
  const actions = useService(trackActionsKey);
  const request = useSetAtom(requestedMvAtom);
  if (!track?.path) return null;
  const mv = onlineInfoOf(track.path, online)?.mv;
  const ref = mv && mvTrackRef(mv);
  const path = ref && onlinePathBeside(track.path, ref);
  if (!path) return null;
  return () => {
    request(ref);
    void actions
      .command(() => commands.playHandle(path))
      .then((played) => {
        if (played) history.navigate({ id: 'video' }, 'drill');
      });
  };
}
