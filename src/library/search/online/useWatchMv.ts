import { useCallback } from 'react';
import type { MessageKey } from '../../../i18n/en.ts';
import { mvRefOf, type MusicTrack } from '../../../server/musicObjects.ts';
import { usePlayMv } from './usePlayMv.ts';

/**
 * 播放搜到的一支 MV：搜索结果不带可取的清晰度，起播前由 `usePlayMv` 另取完整的一份。
 * 答这一首是不是 MV；不是时什么也不做，由调用方照曲目播放
 */
export function useWatchMv(onFailed: (message: MessageKey) => void) {
  const playMv = usePlayMv(onFailed);
  return useCallback(
    (track: MusicTrack): boolean => {
      const mv = mvRefOf(track.ref);
      if (mv) playMv({ ...track, mv });
      return mv !== null;
    },
    [playMv],
  );
}
