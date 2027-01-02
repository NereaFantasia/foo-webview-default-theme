import type { LocatedTrack } from 'foo-webview-sdk';
import { fb } from 'foo-webview-sdk/bridge';
import { log } from '../diagnostics/eventLog.ts';
import { LIBRARY_VIEW_PLAYLIST } from '../host/hostPlaylists.ts';
import type { Store } from '../kit/store.ts';
import { readOnlineAddress } from '../server/onlineAddress.ts';
import { playbackOrderAtom } from './playback.ts';
import { playlistsAtom } from './playlists.ts';
import { playbackFollowsCursorAtom } from './queue/upNext.ts';

/**
 * 从在线曲目换到专用列表以外的本地曲目时，记一条运行日志 `sequence.left`，附上决定下一首的宿主状态。
 * 主题用专用列表起播在线曲目，接着放的也应在这张列表里。用户在别的列表点选起播（`play`）时不记
 *
 * - `by`：换曲的命令，自然放完时为 `end`
 * - `from`：在线那一首所在的列表，`kept` 还在，`removed` 已被删除，`none` 表示它没有列表位置
 * - `to`：换到的曲目在播放列表里（`playlist`），或没有列表位置（`none`）
 * - `queued`：下一首来自插播队列
 */
export function startSequenceExitLog(
  store: Store,
  host: { readonly on: typeof fb.on } = fb,
): { dispose(): void } {
  let last: LocatedTrack | null = null;
  let by = 'end';
  // 自然放完时，队首被取走的通知可能晚于换曲事件，那时按上一次报来的条数判断
  let advanced = false;
  let waiting = 0;

  const listOf = (guid: string | undefined) => {
    const { items, hidden } = store.get(playlistsAtom);
    return [...items, ...hidden].find((list) => list.guid === guid);
  };

  function check(from: LocatedTrack, to: LocatedTrack): void {
    if (by === 'play' || !readOnlineAddress(from.path) || readOnlineAddress(to.path)) return;
    if (to.playlistGuid !== undefined) {
      const name = listOf(to.playlistGuid)?.name;
      // 目录还没跟上的是刚建好就起播的列表，同样由主题起播
      if (name === undefined || name === LIBRARY_VIEW_PLAYLIST) return;
      if (to.playlistGuid === from.playlistGuid) return;
    }
    const kept = listOf(from.playlistGuid) ? 'kept' : 'removed';
    log.info('media', 'sequence.left', {
      by,
      from: from.playlistGuid === undefined ? 'none' : kept,
      to: to.playlistGuid === undefined ? 'none' : 'playlist',
      queued: advanced || waiting > 0,
      followCursor: store.get(playbackFollowsCursorAtom) ?? 'unknown',
      order: store.get(playbackOrderAtom) ?? 'unknown',
    });
  }

  const offs = [
    host.on('playback:starting', ({ command }) => {
      by = command;
    }),
    host.on('playback:queueChanged', ({ origin, count }) => {
      if (origin === 'playback_advance') advanced = true;
      waiting = count;
    }),
    host.on('playback:trackChanged', (track) => {
      if (last) check(last, track);
      last = track;
      by = 'end';
      advanced = false;
    }),
  ];
  return {
    dispose() {
      for (const off of offs) off();
    },
  };
}
