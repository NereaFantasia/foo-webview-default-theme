import type { Atom } from 'jotai/vanilla';
import { serviceKey } from '../../../kit/serviceKey.ts';
import { onlineListSubject, type OnlineListSubject } from '../../../nav/places.ts';
import type { MusicStatusService } from '../../../playback/musicStatus.ts';
import type { launchOnline } from '../../../playback/onlineLaunch.ts';
import type { RecordedSource } from '../../../playback/playbackSource.ts';
import type { Store } from '../../../kit/store.ts';
import { statusSource } from '../../../server/musicProtocol.ts';
import { onlineAddress } from '../../../server/onlineAddress.ts';
import type { OnlineTracksService } from '../../../playback/onlineTracks.ts';
import type { MusicQuality, MusicTrack } from '../../../server/musicObjects.ts';
import type { AudioMix } from '../../../server/musicMix.ts';
import type { TrackActionsService } from '../../../track/trackActions.ts';

/** 一次起播或入队最多带的在线曲目数 */
export const ONLINE_PLAY_LIMIT = 2000;

export interface OnlinePlayDeps {
  /** 后端监听的端口，没连上时为 null */
  readonly port: Atom<number | null>;
  /** 后端已判停：端口还留着，但交给 fb2k 的地址打不开 */
  readonly failed: Atom<boolean>;
  /** 加入时的档位；已在队列里的保持加入时的档位 */
  readonly quality: Atom<MusicQuality>;
  readonly mix?: Atom<AudioMix>;
  readonly loudness?: Atom<boolean>;
  readonly actions: Pick<TrackActionsService, 'playAddresses' | 'playAround' | 'queuePaths'>;
  readonly tracks: Pick<OnlineTracksService, 'remember'>;
  /** 平台在能力里声明了音频扩展名时，占位地址用它；没给时都按档位取 */
  readonly status?: Pick<MusicStatusService, 'state'>;
  /** 起播前核对能否打开。没给时直接起播，打不开的一首由 fb2k 跳过 */
  readonly launch?: typeof launchOnline;
}

/** 在线搜索起播的来源：回到那次查询 */
export const onlineSearchSource = (query: string): RecordedSource => ({
  kind: 'online',
  subject: query,
  name: query,
});

const LIST_SOURCES = {
  album: 'onlineAlbum',
  playlist: 'onlinePlaylist',
  artist: 'onlineArtist',
  // 每日推荐按歌单记：单击来源同样回到这张列表
  daily: 'onlinePlaylist',
} as const satisfies Record<OnlineListSubject['kind'], RecordedSource['kind']>;

/** 在线列表起播的来源：写「专辑 · 名字」这类，单击回到这张列表。只记是哪张列表，不记从哪里打开、定位哪一首 */
export const onlineListSource = ({ kind, ref, title }: OnlineListSubject): RecordedSource => ({
  kind: LIST_SOURCES[kind],
  subject: onlineListSubject({ kind, ref, title }),
  name: title,
});

export interface OnlinePlay {
  /**
   * 已加载的曲目换进专用列表，从所点的第 `index` 首起播，来源记成 `source`。
   * 超过上限时只带上含所点那首的一段；ID 放不进占位地址的曲目跳过。后端没连上、已判停或所点那首没有地址时答 false。
   * 起播前核对能否打开，打不开时原因另行提示，见 `launchOnline`
   */
  play(tracks: readonly MusicTrack[], index: number, source: RecordedSource): Promise<boolean>;
  /** 同 `play`，但所点那首正在专用列表里播着时接着放，不重新起播（`TrackActionsService.playAround`） */
  playAround(
    tracks: readonly MusicTrack[],
    index: number,
    source: RecordedSource,
  ): Promise<boolean>;
  /**
   * 先放 `first`，`tracks` 接在后面，来源记成 `source`；`first` 正在专用列表里播着时接着放（`playAround`）。
   * `first` 是媒体库文件或已交给 fb2k 的占位地址时给路径，否则给曲目
   */
  playAfter(
    first: string | MusicTrack,
    tracks: readonly MusicTrack[],
    source: RecordedSource,
  ): Promise<boolean>;
  /** `next` 插到队首，否则接在队尾 */
  queue(tracks: readonly MusicTrack[], next: boolean): Promise<boolean>;
  /** 这些曲目交给 fb2k 的占位地址，并记下它们的展示信息。至多 `ONLINE_PLAY_LIMIT` 首，一首都没有时为 null */
  paths(tracks: readonly MusicTrack[]): readonly string[] | null;
  /** 这首交给 fb2k 的占位地址；后端没连上、已判停或 ID 放不进占位地址时为 null */
  path(track: Pick<MusicTrack, 'ref'>): string | null;
}

export function createOnlinePlay(store: Store, deps: OnlinePlayDeps): OnlinePlay {
  const launch = (
    paths: readonly string[],
    index: number,
    run: (index: number) => Promise<boolean>,
  ) => (deps.launch ? deps.launch(store, paths, index, run) : run(index));

  /** 能放进占位地址的曲目与它们的地址，顺序不变；后端没连上或已判停时为 null */
  function addresses<T extends Pick<MusicTrack, 'ref'>>(tracks: readonly T[]) {
    const port = store.get(deps.port);
    if (port === null || store.get(deps.failed)) return null;
    const quality = store.get(deps.quality);
    const mix = deps.mix ? store.get(deps.mix) : 'stereo';
    const read = deps.status ? store.get(deps.status.state) : null;
    const music = read?.status === 'ready' ? read.music : null;
    const loudness = !!music?.appleLoudness && !!deps.loudness && store.get(deps.loudness);
    const kept: { readonly track: T; readonly path: string }[] = [];
    for (const track of tracks) {
      const capabilities = music && statusSource(music, track.ref.platform)?.capabilities;
      const chosen = mix !== 'stereo' && capabilities?.mixes?.includes(mix) ? mix : 'stereo';
      const path = onlineAddress(
        port,
        track.ref,
        quality,
        capabilities?.audioExtension,
        chosen,
        loudness,
      );
      if (path) kept.push({ track, path });
    }
    return kept;
  }

  /** 含第 `index` 首的至多 `ONLINE_PLAY_LIMIT` 首的地址，与所点那首在其中的位置；记下这些曲目 */
  function picked(tracks: readonly MusicTrack[], index: number) {
    const start = Math.max(0, Math.min(index, tracks.length - ONLINE_PLAY_LIMIT));
    const clicked = tracks[index];
    const kept = addresses(tracks.slice(start, start + ONLINE_PLAY_LIMIT));
    const at = kept?.findIndex((item) => item.track === clicked) ?? -1;
    if (!kept || at < 0) return null;
    deps.tracks.remember(kept.map((item) => item.track));
    return { paths: kept.map((item) => item.path), at };
  }

  function paths(tracks: readonly MusicTrack[]): readonly string[] | null {
    const kept = addresses(tracks.slice(0, ONLINE_PLAY_LIMIT));
    if (!kept?.length) return null;
    deps.tracks.remember(kept.map((item) => item.track));
    return kept.map((item) => item.path);
  }

  return {
    async play(tracks, index, source) {
      const found = picked(tracks, index);
      if (!found) return false;
      return launch(found.paths, found.at, (at) =>
        deps.actions.playAddresses(found.paths, at, source),
      );
    },
    async playAround(tracks, index, source) {
      const found = picked(tracks, index);
      if (!found) return false;
      return launch(found.paths, found.at, (at) =>
        deps.actions.playAround(found.paths, at, source),
      );
    },
    async playAfter(first, tracks, source) {
      const kept = addresses([
        ...(typeof first === 'string' ? [] : [first]),
        ...tracks.slice(0, ONLINE_PLAY_LIMIT - 1),
      ]);
      if (!kept?.length) return false;
      deps.tracks.remember(kept.map((item) => item.track));
      const added = kept.map((item) => item.path);
      const list = typeof first === 'string' ? [first, ...added] : added;
      return launch(list, 0, (at) => deps.actions.playAround(list, at, source));
    },
    paths,
    path: (track) => addresses([track])?.[0]?.path ?? null,
    async queue(tracks, next) {
      const found = paths(tracks);
      return found ? deps.actions.queuePaths(found, next) : false;
    },
  };
}

export const onlinePlayKey = serviceKey<OnlinePlay>('onlinePlay');
