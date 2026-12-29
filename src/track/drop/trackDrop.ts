import type { fb } from 'foo-webview-sdk/bridge';
import { settle } from '../../host/hostCall.ts';
import { createPlaylist } from '../../host/hostPlaylists.ts';
import type { Store } from '../../kit/store.ts';
import {
  insertInSequence,
  revertInsert,
  type InsertInSequenceFace,
} from '../../playback/playSequence.ts';
import { NEW_PLAYLIST_DROP, QUEUE_DROP, type DropLoad, type DropResult } from './dropTarget.ts';

/** 页面内拖起的一批曲目 */
export interface TrackBatch {
  /** 跟着指针的小卡上写的名字与首数 */
  readonly title: string;
  /** 松手后才取得到曲目、事先不知道首数时为 null */
  readonly count: number | null;
  /** 落在「新建」上时新列表的名字 */
  readonly name: string;
  /** 只能加入播放队列。在线曲目的地址随本地后端的端口变化，存进播放列表后会失效 */
  readonly queueOnly?: boolean;
  /** 从播放列表页拖起时给出：`move` 在同一张列表里挪到第 `before` 行之前 */
  readonly from?: { readonly guid: string; move(before: number): void };
  /** 曲目的路径，按显示顺序，写法见 `trackPathOf`；取不到时答 null。松手后才调用 */
  paths(): Promise<readonly string[] | null>;
}

export interface TrackDropFace extends InsertInSequenceFace {
  playlist: InsertInSequenceFace['playlist'] & Pick<typeof fb.playlist, 'create' | 'remove'>;
}

/** 追加到末尾：宿主把超过行数的位置截到末尾 */
const APPEND = 0x7fffffff;

const FAILED: DropResult = { failed: 'album.commandFailed' };
const QUEUE_FAILED: DropResult = { failed: 'online.queueFailed' };

/** 页面内拖起的曲目怎么加进去 */
export function createTrackLoads(
  store: Store,
  host: TrackDropFace,
): (batch: TrackBatch) => DropLoad {
  async function insert(
    guid: string,
    before: number,
    paths: readonly string[],
  ): Promise<DropResult> {
    const answer = await settle(() => host.playlist.insertTracks(guid, before, [...paths]));
    if (answer?.success !== true) return FAILED;
    const { countBefore, addedCount: count } = answer;
    return { guid, start: Math.min(before, countBefore), count };
  }

  return (batch) => ({
    from: batch.from?.guid ?? null,
    queueOnly: batch.queueOnly ?? false,
    async add(target, spot) {
      if (spot && spot.list === batch.from?.guid) {
        batch.from.move(spot.before);
        return 'moved';
      }
      const paths = await settle(() => batch.paths());
      if (!paths?.length) return target === QUEUE_DROP ? QUEUE_FAILED : FAILED;
      if (target === QUEUE_DROP) {
        const placed = await insertInSequence(store, host, paths, spot);
        if (placed === 'busy') return { failed: 'album.busy' };
        if (!placed) return QUEUE_FAILED;
        return { ...placed, revert: (version) => revertInsert(host, placed, version) };
      }
      if (target !== NEW_PLAYLIST_DROP) return insert(target, spot?.before ?? APPEND, paths);
      const created = await createPlaylist(host, batch.name);
      if (created?.success !== true) return FAILED;
      const added = await insert(created.guid, APPEND, paths);
      if (added === FAILED) await settle(() => host.playlist.remove(created.guid));
      return added;
    },
  });
}
