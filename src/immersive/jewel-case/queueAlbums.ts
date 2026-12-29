import type { LibraryTrack } from 'foo-webview-sdk';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { atom } from 'jotai/vanilla';
import { useEffect, useMemo } from 'react';
import { albumKeyOf, type AlbumKey } from '../../host/libraryContract.ts';
import { useService } from '../../kit/useService.ts';
import { onlineListKey, onlineListsKey, type OnlineList } from '../../playback/onlineLists.ts';
import {
  onlineInfoOf,
  onlineKey,
  onlinePathBeside,
  onlineTracksAtom,
  onlineTracksKey,
  withOnlineTrack,
} from '../../playback/onlineTracks.ts';
import { trackKeyOf } from '../../playback/playbackContract.ts';
import { upNextTrackOf, type UpNextTrack } from '../../playback/queue/upNextModel.ts';
import type { MusicTrack } from '../../server/musicObjects.ts';
import type { CoverflowItem } from '../scene/coverflowItems.ts';
import { albumShelfKey } from './albumShelf.ts';
import type { AlbumRun } from './albumRuns.ts';

/** 选中项停留达到此时长（毫秒）后才读取所在的专辑，滚动经过的盒子不读取 */
const SETTLE_MS = 200;
/** 保留的本地专辑张数，超出时先移除最早读取的 */
const KEEP = 8;

/** 已读取的本地专辑，各专辑的曲目按碟号、曲号排列 */
const localAlbumsAtom = atom<ReadonlyMap<AlbumKey, readonly LibraryTrack[]>>(new Map());

/**
 * 读取选中的曲目所在的整张专辑，读取的结果由 `useAlbumLookup` 查找。
 * 本地专辑在媒体库的专辑清单更新后重新读取，在线专辑与在线列表页共用数据
 */
export function useReadAlbum(track: UpNextTrack | null): void {
  const store = useStore();
  const shelf = useService(albumShelfKey);
  const onlineLists = useService(onlineListsKey);
  const onlineTracks = useService(onlineTracksKey);
  const albumOf = useAtomValueRawSync(shelf.albumOf);
  const album = track && albumOf(track);
  useEffect(() => {
    if (!album) return;
    let live = true;
    const timer = setTimeout(() => {
      void shelf.readAlbum(album).then(
        (tracks) => {
          if (!live) return;
          const next = new Map(store.get(localAlbumsAtom));
          next.delete(albumKeyOf(album));
          next.set(albumKeyOf(album), tracks);
          for (const key of [...next.keys()].slice(0, -KEEP)) next.delete(key);
          store.set(localAlbumsAtom, next);
        },
        // 读取失败时，曲目表仍列出队列中的曲目
        () => {},
      );
    }, SETTLE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [store, shelf, album]);

  const online = useAtomValueRawSync(onlineTracksAtom);
  const ref = track && onlineInfoOf(track.path, online)?.album?.ref;
  const platform = ref?.platform;
  const id = ref?.id;
  useEffect(() => {
    if (!platform || !id) return;
    const list: OnlineList = { kind: 'album', ref: { platform, id } };
    let release: (() => void) | undefined;
    let live = true;
    const timer = setTimeout(() => {
      release = onlineLists.want(list);
      // 记录展示信息，使曲目表中不在队列里的曲目播放后立即显示曲名
      void onlineLists.tracks(list).then((tracks) => {
        if (live && tracks) onlineTracks.remember(tracks);
      });
    }, SETTLE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
      release?.();
    };
  }, [onlineLists, onlineTracks, platform, id]);
}

/**
 * 将在线专辑的曲目转换为可以播放的曲目，占位地址的端口与音质取自同一专辑中已在队列里的曲目 `path`。
 * ID 不能放进占位地址的曲目不包含在结果中
 */
function onlineAlbumTracks(tracks: readonly MusicTrack[], path: string): UpNextTrack[] {
  const infos = new Map(tracks.map((track) => [onlineKey(track.ref), track]));
  return [...infos.values()].flatMap(({ ref }) => {
    const own = onlinePathBeside(path, ref);
    return own ? [withOnlineTrack(upNextTrackOf({ handle: own, path: own }), infos)] : [];
  });
}

/** 查找曲目所在的整张专辑，按专辑的顺序排列。尚未读取或没有所属的专辑时为 null */
export function useAlbumLookup(): (track: UpNextTrack) => readonly UpNextTrack[] | null {
  const albumOf = useAtomValueRawSync(useService(albumShelfKey).albumOf);
  const local = useAtomValueRawSync(localAlbumsAtom);
  const lists = useAtomValueRawSync(useService(onlineListsKey).lists);
  const online = useAtomValueRawSync(onlineTracksAtom);
  return useMemo(
    () => (track) => {
      const ref = onlineInfoOf(track.path, online)?.album?.ref;
      if (ref) {
        const list = lists.get(onlineListKey({ kind: 'album', ref }));
        return list?.phase === 'ready' ? onlineAlbumTracks(list.items, track.path) : null;
      }
      const album = local.size > 0 ? albumOf(track) : null;
      return (album && local.get(albumKeyOf(album))) ?? null;
    },
    [albumOf, local, lists, online],
  );
}

/**
 * 曲目表与封底列出的条目。`album` 是该段所在的整张专辑，为 null 或不包含该段的任何曲目时只列出该段。
 * 该段中不属于 `album` 的曲目排在最后
 *
 * 专辑中的曲目属于该段或正在播放时，使用条目表中的条目。其余曲目不在条目表中，以播放记录的条目表示：
 * 两者都按句柄播放，播放后队列保持不变
 */
export function listedItems(
  run: AlbumRun,
  items: readonly CoverflowItem[],
  album: readonly UpNextTrack[] | null,
): readonly CoverflowItem[] {
  const own = items.slice(run.first, run.first + run.count);
  const keys = new Set(album?.map(trackKeyOf));
  const rest = own.filter((item) => !keys.has(trackKeyOf(item.track)));
  if (!album || rest.length === own.length) return own;
  const playing = items.filter((item) => item.kind === 'current');
  const known = new Map([...own, ...playing].map((item) => [trackKeyOf(item.track), item]));
  const listed = album.map((track): CoverflowItem => {
    const key = trackKeyOf(track);
    return known.get(key) ?? { kind: 'played', key: `album:${key}`, track };
  });
  return [...listed, ...rest];
}
