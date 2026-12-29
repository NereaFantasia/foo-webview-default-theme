import type { InsertedRowOptions } from 'foo-webview-sdk';
import { settle } from '../../../host/hostCall.ts';
import { createPlaylist } from '../../../host/hostPlaylists.ts';
import { playKeepingQueue } from '../../../host/queueCommands.ts';
import type { Store } from '../../../kit/store.ts';
import { ensureLibraryView } from '../../../playback/libraryView.ts';
import { placeInSequence, type PlaySequenceFace } from '../../../playback/playSequence.ts';
import type { TrackListFace } from '../../../track/trackListActions.ts';

export type FoldersWrite = 'play' | 'next' | 'queue' | 'new' | { readonly guid: string };
/**
 * `inserted` 是加到已有列表时交给宿主的选中处理，见 `insertedRowsIn`。下一首播放与加入队列改写播放序列，自己取专用列表的锁，
 * 正忙时答 `'busy'`；起播与建列表由调用方独占
 */
export async function foldersWrite(
  store: Store,
  host: TrackListFace & {
    playlist: PlaySequenceFace['playlist'];
    player: PlaySequenceFace['player'];
  },
  paths: readonly string[],
  action: FoldersWrite,
  name: string,
  index: number,
  current: () => boolean,
  inserted?: InsertedRowOptions,
): Promise<boolean | 'busy'> {
  if (!current() || paths.length === 0) return false;
  if (action === 'next' || action === 'queue')
    return placeInSequence(store, host, paths, action === 'next' ? 'next' : 'last', current);
  if (typeof action === 'object' || action === 'new') {
    const created = action === 'new' ? await createPlaylist(host, name) : null;
    if (!current()) {
      if (created?.success === true && host.playlist.remove)
        await settle(() => host.playlist.remove!(created.guid));
      return false;
    }
    const guid =
      typeof action === 'object' ? action.guid : created?.success === true ? created.guid : null;
    if (!guid) return false;
    const added = await settle(() => host.library.addToPlaylist([...paths], guid, inserted));
    return current() && added?.success === true && added.added === paths.length;
  }
  const list = await ensureLibraryView(host, current);
  if (!list || !current()) return false;
  if (action === 'play') {
    if (index < 0 || index >= paths.length) return false;
    const cleared = await settle(() => host.playlist.clear(list.guid));
    if (!current() || cleared?.success !== true) return false;
  }
  const added = await settle(() => host.library.addToPlaylist([...paths], list.guid));
  if (!current() || added?.success !== true || added.added !== paths.length) return false;
  return playKeepingQueue(host, list.guid, index, undefined, current);
}
