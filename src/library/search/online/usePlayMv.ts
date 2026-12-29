import { useSetAtom } from 'jotai/react';
import { useCallback } from 'react';
import type { MessageKey } from '../../../i18n/en.ts';
import { useService } from '../../../kit/useService.ts';
import { historyKey } from '../../../nav/navHistory.ts';
import { musicClientKey } from '../../../playback/musicClient.ts';
import { requestedMvAtom } from '../../../playback/onlineLaunch.ts';
import { queueKey } from '../../../playback/queue/queueServices.ts';
import { mvTrackRef, type MusicTrack } from '../../../server/musicObjects.ts';
import { onlinePlayKey } from './onlinePlay.ts';

/**
 * 立刻播放一首在线曲目，播放列表、队列与来源不变，放完接着原来的下一首。没能起播时答 false。
 * 歌曲与它的 MV 之间切换都用它
 */
export function useInterject() {
  const player = useService(onlinePlayKey);
  const { commands } = useService(queueKey);
  return useCallback(
    async (track: MusicTrack): Promise<boolean> => {
      const [path] = player.paths([track]) ?? [];
      return path !== undefined && (await commands.playHandle(path));
    },
    [player, commands],
  );
}

/** 立刻播放一支 MV（见 `useInterject`），起播后进视频页。没能起播时调用 `onFailed` */
export function usePlayVideo(onFailed?: (message: MessageKey) => void) {
  const interject = useInterject();
  const history = useService(historyKey);
  const request = useSetAtom(requestedMvAtom);
  return useCallback(
    async (video: MusicTrack) => {
      request(video.ref);
      if (!(await interject(video))) return onFailed?.('songs.playFailed');
      history.navigate({ id: 'video' }, 'drill');
    },
    [interject, history, request, onFailed],
  );
}

/**
 * 「播放 MV」：取到 MV 的曲目记录后交给 `usePlayVideo`。曲目没有 MV 时什么也不做；
 * 取不到 MV 或没能起播时调用 `onFailed`
 */
export function usePlayMv(onFailed?: (message: MessageKey) => void) {
  const music = useService(musicClientKey);
  const playVideo = usePlayVideo(onFailed);
  const request = useSetAtom(requestedMvAtom);
  return useCallback(
    (song: MusicTrack) => {
      if (!song.mv) return;
      const ref = mvTrackRef(song.mv);
      request(ref);
      void (async () => {
        const [found] = await music
          .tracks({ platform: ref.platform, ids: [ref.id] })
          .catch(() => []);
        if (!found) return onFailed?.('songs.playFailed');
        await playVideo(found);
      })();
    },
    [music, playVideo, request, onFailed],
  );
}
