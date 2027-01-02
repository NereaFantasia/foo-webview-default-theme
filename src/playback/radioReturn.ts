import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { settle } from '../host/hostCall.ts';
import { RADIO_RETURN_PLAYLIST } from '../host/hostPlaylists.ts';
import { trackPathOf } from '../host/libraryContract.ts';
import { waitForHost, type HostReadyFace } from '../host/waitForHost.ts';
import { recordOf } from '../kit/localPref.ts';
import type { Store } from '../kit/store.ts';
import type { TrackActionsService } from '../track/trackActions.ts';
import { playCopyOf, restoreAroundPlaying } from './libraryView.ts';
import { trackKeyOf, type PlaybackState } from './playbackContract.ts';
import { LIBRARY_SOURCE, parseSource, type PlaybackSource } from './playbackSource.ts';
import type { UpNextView } from './queue/upNextModel.ts';
import { seekWhenReady } from './resumePoint.ts';

export interface RadioReturnHost extends HostReadyFace {
  readonly playlist: Pick<
    typeof fb.playlist,
    | 'getAll'
    | 'getPlaying'
    | 'getTracks'
    | 'insertTracks'
    | 'removeTracks'
    | 'playTrack'
    | 'duplicate'
    | 'remove'
    | 'reorderPlaylists'
  >;
  readonly queue: Pick<typeof fb.queue, 'insertNext' | 'getCount' | 'playNow'>;
  readonly player: Pick<typeof fb.player, 'getCurrentTrackIndex' | 'seek'>;
}

export interface RadioReturnDeps {
  readonly host?: RadioReturnHost;
  readonly actions: Pick<TrackActionsService, 'playWith'>;
  readonly source: Atom<PlaybackSource | null>;
  readonly state: Atom<Pick<PlaybackState, 'track' | 'position' | 'canSeek'>>;
  readonly upNext: Atom<Pick<UpNextView, 'list' | 'total' | 'sourceCount'>>;
  /** 重新载入之前那一页留下的回去的地方；副本已不在时启动后即收回 */
  readonly kept?: ReturnPoint | null;
}

/** 回去的地方：副本的 GUID、开电台时在播的那一行、它的曲目键与进度（秒）、当时的播放来源 */
export interface ReturnPoint {
  readonly guid: string;
  readonly row: number;
  /** 当时在播的那一首不在列表里时是它的路径，它应插在第 `row` 行；在列表里时为 null */
  readonly insert: string | null;
  readonly key: string;
  readonly position: number;
  readonly source: PlaybackSource | null;
}

/** 读回上一页写下的 `ReturnPoint`，有一项不对就答 null */
export function readReturnPoint(value: unknown): ReturnPoint | null {
  const { guid, row, insert, key, position, source } = recordOf(value);
  const from = source === null ? null : parseSource(source);
  return typeof guid === 'string' &&
    typeof row === 'number' &&
    (insert === null || typeof insert === 'string') &&
    typeof key === 'string' &&
    typeof position === 'number' &&
    from !== undefined
    ? { guid, row, insert, key, position, source: from }
    : null;
}

export interface RadioReturn {
  /** 有副本、能回去 */
  readonly available: Atom<boolean>;
  /** 电台起播前调用：把正在播的列表复制成隐藏的副本。已有副本时不再留，回去回到最早那一份 */
  save(): Promise<void>;
  /** 删掉副本；电台结束时调用 */
  drop(): Promise<void>;
  /**
   * 换回副本，来源记回原来的，然后删掉副本。正在播的还是原来那一首时它接着放，只换掉它前后的曲目；
   * 否则从原来那一行起播并跳回进度。起播失败时副本留着，答 false
   */
  back(): Promise<boolean>;
  /** 此刻回去的地方，页面卸载时写进重新载入的记录 */
  point(): ReturnPoint | null;
}

/**
 * 回到开电台之前的播放序列。副本是 foobar2000 里一张名字在宿主保留名单里的列表，界面上不出现。回去的地方只在
 * 内存里，页面重新载入时由调用方经 `kept` 交回；foobar2000 重启后不再提供回去。启动时与每次留副本前删掉
 * 不用的副本
 */
export function createRadioReturn(store: Store, deps: RadioReturnDeps): RadioReturn {
  const host = deps.host ?? fb;
  let point = deps.kept ?? null;
  const availableAtom = atom(point !== null);
  const publish = () => store.set(availableAtom, point !== null);

  const playingKey = () => trackKeyOf(store.get(deps.state).track);

  /** 删掉不是这一份的副本；这一份已经不在时不再提供回去 */
  async function sweep(): Promise<void> {
    const all = await settle(() => host.playlist.getAll());
    if (all?.success !== true) return;
    if (point && !all.playlists.some((list) => list.guid === point?.guid)) {
      point = null;
      publish();
    }
    for (const list of all.playlists)
      if (list.name === RADIO_RETURN_PLAYLIST && list.guid !== point?.guid)
        await settle(() => host.playlist.remove(list.guid));
  }

  /**
   * 在播的不在任何列表里（从播放历史重播、按路径插播的一首）时，它播完后接着播的是哪张列表的第几行。
   * 推算不出接着播哪一行时（如随机顺序）取第 0 行；没有在播的列表时为 null
   */
  async function resumeSpot(): Promise<{ readonly guid: string; readonly row: number } | null> {
    const { list, total, sourceCount } = store.get(deps.upNext);
    if (list) return { guid: list.guid, row: sourceCount - total };
    const playing = await settle(() => host.playlist.getPlaying());
    return playing?.success === true && playing.guid !== undefined
      ? { guid: playing.guid, row: 0 }
      : null;
  }

  void waitForHost(host).done.then((ready) => (ready ? sweep() : undefined));

  return {
    available: availableAtom,
    point: () => point,
    async save() {
      if (point) return;
      await sweep();
      const at = await settle(() => host.player.getCurrentTrackIndex());
      if (at?.success !== true) return;
      const { track, position } = store.get(deps.state);
      const source = store.get(deps.source);
      const { playlistGuid, index } = at;
      const listed =
        playlistGuid !== null && index !== null ? { guid: playlistGuid, row: index } : null;
      const spot = listed ?? (track && (await resumeSpot()));
      if (!spot) return;
      const copy = await settle(() => host.playlist.duplicate(spot.guid, RADIO_RETURN_PLAYLIST));
      if (copy?.success !== true) return;
      point = {
        guid: copy.guid,
        row: spot.row,
        insert: listed || !track ? null : trackPathOf(track),
        key: trackKeyOf(track),
        position,
        source,
      };
      publish();
    },
    async drop() {
      const kept = point;
      point = null;
      publish();
      if (kept) await settle(() => host.playlist.remove(kept.guid));
    },
    async back() {
      const kept = point;
      if (!kept) return false;
      // 先摘掉，起播换掉电台来源时 `drop` 不会删到这一份
      point = null;
      publish();
      const { guid, row, key } = kept;
      let { insert } = kept;
      let resumed = false;
      const unchanged = () => key !== '' && playingKey() === key;
      const played = await deps.actions.playWith(async () => {
        const after = insert === null ? row + 1 : row;
        resumed = unchanged() && (await restoreAroundPlaying(host, guid, row, after, unchanged));
        if (resumed) return true;
        if (insert !== null) {
          const path = insert;
          const added = await settle(() => host.playlist.insertTracks(guid, row, [path]));
          // 插不进时从接着播的那一行起播；插进后起播失败，再回去时不重复插
          if (added?.success === true && added.addedCount > 0) insert = null;
        }
        return playCopyOf(host, guid, row);
      }, kept.source ?? LIBRARY_SOURCE);
      if (!played) {
        point = { ...kept, insert };
        publish();
        return false;
      }
      await settle(() => host.playlist.remove(guid));
      if (!resumed) seekWhenReady(store, deps.state, host, key, kept.position);
      return true;
    },
  };
}
