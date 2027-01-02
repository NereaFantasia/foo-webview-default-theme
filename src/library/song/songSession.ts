import type { LibraryTrack, Track } from 'foo-webview-sdk';
import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { settle } from '../../host/hostCall.ts';
import { waitForHost } from '../../host/waitForHost.ts';
import type { Store } from '../../kit/store.ts';
import type { LyricsState } from '../../lyrics/lyricsService.ts';
import type { MusicClient } from '../../playback/musicClient.ts';
import { slimSavedTrackDetails, type SavedTrackDetails } from '../../server/musicFacts.ts';
import type { MusicRef } from '../../server/musicObjects.ts';
import { parseSourceMark } from '../../track/download/tags.ts';
import { findInfoTag, infoTags } from '../../track/info/trackInfoModel.ts';
import {
  startTrackInfo,
  type TrackInfoHost,
  type TrackInfoService,
} from '../../track/info/trackInfo.ts';
import type { Spectrogram } from '../../track/info/spectrogram.ts';
import type { SpectrogramCache } from '../../track/info/spectrogramCache.ts';
import type { TrackReadings, TrackSound } from '../../track/info/trackSound.ts';
import { findSongVersions } from './songVersions.ts';

export type SongHost = TrackInfoHost & {
  readonly library: Pick<typeof fb.library, 'getTracks' | 'query'>;
};

/** 单曲页要用、由 `app/` 接进来的几样 */
export interface SongDeps {
  /** 页面看得见时为真；为假时不读取，并中止尚未算完的声音数据 */
  readonly active: Atom<boolean>;
  sound(
    track: Atom<Track | null>,
    active: Atom<boolean>,
  ): { readonly sound: Atom<TrackSound>; dispose(): void };
  /** 一首的读数，存过的直接用；取不到时为 null，也可能拒绝 */
  readings(track: Track, signal: AbortSignal): Promise<TrackReadings | null>;
  readonly spectrogramCache?: SpectrogramCache;
  /** 解码整首并算声谱图，边算边交给 `report`；取不到音频或中止时答 false，也可能拒绝 */
  spectrogram(
    track: Track,
    signal: AbortSignal,
    report: (data: Spectrogram) => void,
  ): Promise<boolean>;
  lyrics(
    track: Atom<Track | null>,
    active: Atom<boolean>,
  ): { readonly state: Atom<LyricsState>; dispose(): void };
  readonly online: Pick<MusicClient, 'facts' | 'about' | 'videoFormat'> & {
    /** 已下载曲目持久化的单曲附带资料；没存过答 null */
    savedDetails?(ref: MusicRef): Promise<SavedTrackDetails | null>;
    /** 在线补取到已下载曲目附带资料后顺手落盘 */
    saveDetails?(ref: MusicRef, details: SavedTrackDetails): Promise<void>;
    /** 交给 fb2k 的占位地址；本地服务没连上时为 null */
    address(ref: MusicRef): Atom<string | null>;
    /** 本地服务已判停 */
    readonly offline: Atom<boolean>;
    /** 补取这一首的展示信息，结果进 `onlineTracksAtom` */
    want(ref: MusicRef): void;
    /** 本机的播放次数 */
    plays(ref: MusicRef): Promise<number>;
  };
}

/** `missing` 是文件读不到或平台上没有这一首；`offline` 是取在线曲目的本地服务用不了 */
export type SongPhase = 'loading' | 'ready' | 'missing' | 'offline';

/** 本地与在线曲目的单曲页都有的部分 */
export interface SongParts {
  readonly phase: Atom<SongPhase>;
  readonly sound: Atom<TrackSound>;
  readonly lyrics: Atom<LyricsState>;
  /** 决定页面高度的几样都有了结果，可以恢复离开时的滚动位置。联网取词时已留好位置，不等它 */
  readonly settled: Atom<boolean>;
  dispose(): void;
}

export interface SongSession extends SongParts {
  /** 媒体库里的这一行；不在媒体库里的文件由标签拼出，读到之前为 null */
  readonly track: Atom<LibraryTrack | null>;
  readonly info: TrackInfoService;
  readonly versions: Atom<readonly LibraryTrack[]>;
  /** 下载自在线平台的曲目所保留的单曲附带资料（声学分析、制作名单与语种）；普通本地文件为 null */
  readonly details: Atom<SavedTrackDetails | null>;
  /** 正在为来源为 Apple Music 的本地文件读取声学分析，期间声音区暂不闪出本机读数 */
  readonly detailsAwaiting: Atom<boolean>;
}

const NO_VERSIONS: readonly LibraryTrack[] = [];
const SUBSONG = /\|subsong:(\d+)$/;

/** 只有身份与曲名的曲目，其余字段取未知时的值 */
export function bareTrack(
  identity: Pick<Track, 'handle' | 'path' | 'absolutePath' | 'title'> & { subsong?: number },
): LibraryTrack {
  return {
    subsong: 0,
    index: 0,
    artist: '',
    artists: [],
    album: '',
    albumArtist: '',
    albumArtists: [],
    genre: '',
    genres: [],
    date: '',
    trackNumber: 0,
    discNumber: 0,
    duration: 0,
    fileSize: -1,
    bitrate: 0,
    sampleRate: 0,
    channels: 0,
    codec: '',
    rating: 0,
    ...identity,
  };
}

/** 不在媒体库里的文件：身份由句柄得出，标签由信息服务读到后叠上去 */
function trackOutsideLibrary(handle: string, title: string): LibraryTrack {
  const absolutePath = handle.replace(SUBSONG, '');
  return bareTrack({
    handle,
    path: `file://${absolutePath}`,
    absolutePath,
    subsong: Number(SUBSONG.exec(handle)?.[1] ?? 0),
    title,
  });
}

/** 一首本地曲目的单曲页数据，随页面打开与释放 */
export function openSong(
  store: Store,
  { handle, title }: { readonly handle: string; readonly title: string },
  deps: SongDeps,
  host: SongHost = fb,
): SongSession {
  const phase = atom<SongPhase>('loading');
  const track = atom<LibraryTrack | null>(null);
  const versions = atom<readonly LibraryTrack[] | null>(null);
  const details = atom<SavedTrackDetails | null>(null);
  const detailsAwaiting = atom(false);
  const waiter = waitForHost(host);
  let disposed = false;
  let generation = 0;
  let detailsGen = 0;
  let loadedSource = '';
  let off: (() => void) | undefined;

  async function load() {
    generation += 1;
    const mine = generation;
    const current = () => !disposed && mine === generation;
    const answer = await settle(() => host.library.getTracks([handle]));
    if (!current()) return;
    let row = (answer?.success === true ? answer.tracks[0] : undefined) as LibraryTrack | undefined;
    if (!row) {
      const file = await settle(() => host.metadata.read(handle));
      if (!current()) return;
      if (file?.success !== true) {
        store.set(phase, 'missing');
        return;
      }
      row = trackOutsideLibrary(handle, title);
    }
    store.set(track, row);
    store.set(phase, 'ready');
    const found = await findSongVersions(host, row);
    if (current()) store.set(versions, found);
  }

  const info = startTrackInfo(store, { track, active: deps.active, readsFile: true }, host);
  const sound = deps.sound(track, deps.active);
  const lyrics = deps.lyrics(track, deps.active);

  async function loadDetails(rawSource: string) {
    if (rawSource === loadedSource) return;
    loadedSource = rawSource;
    const mine = (detailsGen += 1);
    const active = () => !disposed && mine === detailsGen;
    const ref = parseSourceMark(rawSource);
    if (!ref) {
      store.set(details, null);
      store.set(detailsAwaiting, false);
      return;
    }
    store.set(details, null);
    store.set(detailsAwaiting, ref.platform === 'am');
    try {
      const saved = (await deps.online.savedDetails?.(ref).catch(() => null)) ?? null;
      if (!active()) return;
      if (saved) {
        store.set(details, saved);
        return;
      }
      if (store.get(deps.online.offline)) return;
      const [about, facts] = await Promise.all([
        deps.online.about(ref).catch(() => null),
        deps.online.facts(ref).catch(() => null),
      ]);
      if (!active()) return;
      const slim = slimSavedTrackDetails({ about, facts });
      if (!slim) return;
      store.set(details, slim);
      void deps.online.saveDetails?.(ref, slim).catch(() => {});
    } finally {
      if (active()) store.set(detailsAwaiting, false);
    }
  }

  const syncDetails = () => {
    const metadata = store.get(info.state).metadata;
    if (metadata.status !== 'ready') return;
    const source = findInfoTag(infoTags(metadata.value.tags), ['ONLINE_SOURCE'])[0] ?? '';
    void loadDetails(source);
  };
  const offInfo = store.sub(info.state, syncDetails);
  syncDetails();

  void waiter.done.then((ready) => {
    if (!ready || disposed) return;
    off = host.on('metadb:changed', (event) => {
      if (event.truncated || event.handles.includes(handle)) void load();
    });
    void load();
  });

  return {
    phase,
    track,
    info,
    sound: sound.sound,
    lyrics: lyrics.state,
    versions: atom((get) => get(versions) ?? NO_VERSIONS),
    details,
    detailsAwaiting,
    settled: atom((get) => {
      const { metadata, audio, file, statistics, replayGain } = get(info.state);
      const words = get(lyrics.state);
      return (
        get(versions) !== null &&
        [metadata, audio, file, statistics, replayGain].every(
          ({ status }) => status !== 'idle' && status !== 'loading',
        ) &&
        words.status !== 'idle' &&
        !(words.status === 'loading' && words.stage === 'local')
      );
    }),
    dispose() {
      disposed = true;
      waiter.cancel();
      off?.();
      offInfo();
      info.dispose();
      sound.dispose();
      lyrics.dispose();
    },
  };
}
