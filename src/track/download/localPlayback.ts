// 把已下载的文件登记到本地后端：在线播放同一首时，音频路由据此改读文件，占位地址不变

import { atom, type Atom } from 'jotai/vanilla';
import type { Store } from '../../kit/store.ts';
import {
  isLocalMusicPath,
  LOCAL_FILES_LIMIT,
  type LocalMusicFile,
} from '../../server/localFiles.ts';
import { MUSIC_QUALITIES, type MusicQuality, type MusicRef } from '../../server/musicObjects.ts';
import { comparableTier, fileKey, type DownloadedFiles } from './downloadedFiles.ts';
import type { DownloadItem } from './records.ts';
import { sourceMark } from './tags.ts';

export interface LocalPlaybackDeps {
  readonly files: Atom<DownloadedFiles | null>;
  readonly items: Atom<readonly DownloadItem[]>;
  /** 已连上的本地后端这次启动的标识，没连上时为 null。重新启动后端口可能不变，清单却没有了 */
  readonly backend: Atom<string | null>;
  /** 正在播放的在线曲目，写法同 `sourceMark`；不是在线曲目时为 null */
  readonly playing: Atom<string | null>;
  send(files: readonly LocalMusicFile[]): Promise<void>;
}

const rank = (quality: MusicQuality) => MUSIC_QUALITIES.indexOf(quality);

/** 键是 `sourceMark`；同一首有几个文件时留档位最高的 */
function localFiles(files: DownloadedFiles | null, items: readonly DownloadItem[]) {
  const found = new Map<string, LocalMusicFile>();
  const add = (ref: MusicRef, path: string, quality: MusicQuality | null, gain: boolean) => {
    if (!quality || !isLocalMusicPath(path)) return;
    const mark = sourceMark(ref);
    const tier = comparableTier(ref.platform, quality);
    const kept = found.get(mark);
    if (kept && rank(kept.quality) >= rank(tier)) return;
    found.set(mark, { ref, path, quality: tier, ...(gain ? { gain: true } : {}) });
  };
  for (const { track, ref, quality, gain } of files?.values() ?? [])
    if (ref) add(ref, track.absolutePath, quality, gain);
  // 媒体库里没有的文件：刚完成、还没收进媒体库，或下载位置不在媒体库里
  for (const { status, track, path, quality } of items)
    if (status === 'done' && path && !files?.has(fileKey(path)))
      add(track.ref, path, quality ?? null, false);
  return found;
}

const same = (a: ReadonlyMap<string, LocalMusicFile>, b: ReadonlyMap<string, LocalMusicFile>) =>
  JSON.stringify([...a.values()]) === JSON.stringify([...b.values()]);

export function startLocalPlayback(store: Store, deps: LocalPlaybackDeps): { dispose(): void } {
  const current = atom((get) => localFiles(get(deps.files), get(deps.items)));
  /** 最近一次送出的清单与收到它的后端 */
  let sent: {
    readonly backend: string;
    readonly files: ReadonlyMap<string, LocalMusicFile>;
  } | null = null;

  function push(): void {
    const backend = store.get(deps.backend);
    if (backend === null) return;
    const before = sent?.backend === backend ? sent.files : null;
    const files = new Map(store.get(current));
    const playing = store.get(deps.playing);
    // 播放器跳转时按字节位置续读，途中换文件会接错：正在播放的这一首沿用原来的登记，换曲后再更新
    if (before && playing !== null) {
      const kept = before.get(playing);
      if (kept) files.set(playing, kept);
      else files.delete(playing);
    }
    if (before ? same(before, files) : !files.size) return;
    const mine = { backend, files };
    sent = mine;
    void deps.send([...files.values()].slice(0, LOCAL_FILES_LIMIT)).catch(() => {
      // 登记失败时清掉，下次变化再送
      if (sent === mine) sent = null;
    });
  }

  const offs = [current, deps.backend, deps.playing].map((source) => store.sub(source, push));
  push();
  return {
    dispose() {
      for (const off of offs) off();
    },
  };
}
