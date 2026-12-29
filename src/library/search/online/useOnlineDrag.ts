import { useMemo, type DragEvent } from 'react';
import { useService } from '../../../kit/useService.ts';
import { onlineListsKey } from '../../../playback/onlineLists.ts';
import type { MusicAlbum, MusicPlaylist, MusicTrack } from '../../../server/musicObjects.ts';
import { beginTrackDrag } from '../../../track/drop/beginTrackDrag.ts';
import { dropsKey } from '../../../track/drop/drops.ts';
import { onlinePlayKey } from './onlinePlay.ts';

export interface OnlineDrag {
  /** 拖起几首曲目，`lead` 是按下的那一首，小卡写它的曲名 */
  tracks(event: DragEvent, tracks: readonly MusicTrack[], lead: MusicTrack): void;
  /** 拖起一张专辑或歌单，曲目在松手后取；歌单只加入已取到的曲目，手上没有时取第一页 */
  list(event: DragEvent, item: MusicAlbum | MusicPlaylist): void;
}

/** 拖起在线曲目、专辑与歌单，在 `dragstart` 里调用。它们只能加入播放队列 */
export function useOnlineDrag(): OnlineDrag {
  const drops = useService(dropsKey);
  const player = useService(onlinePlayKey);
  const lists = useService(onlineListsKey);
  return useMemo(() => {
    const begin = (
      event: DragEvent,
      title: string,
      count: number | null,
      tracks: () => Promise<readonly MusicTrack[] | null>,
    ) =>
      beginTrackDrag(drops, event, {
        title,
        name: title,
        count,
        queueOnly: true,
        async paths() {
          const found = await tracks();
          return found && player.paths(found);
        },
      });
    return {
      tracks: (event, tracks, lead) =>
        begin(event, lead.title, tracks.length, () => Promise.resolve(tracks)),
      list(event, item) {
        const album = 'releaseDate' in item;
        begin(event, item.title, album ? item.trackCount : null, () =>
          lists.tracks({ kind: album ? 'album' : 'playlist', ref: item.ref }),
        );
      },
    };
  }, [drops, player, lists]);
}
