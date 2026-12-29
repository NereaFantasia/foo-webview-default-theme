import type { Track } from 'foo-webview-sdk';
import { media, player, playlist, type MediaContainerTrack } from 'foo-webview-sdk/bridge';
import { atom, type Atom, type createStore } from 'jotai/vanilla';
import { settle } from '../host/hostCall.ts';
import {
  onlineInfoOf,
  onlineRefOf,
  onlineTracksAtom,
  onlineVideoTrack,
} from '../playback/onlineTracks.ts';
import type { MusicRef } from '../server/musicObjects.ts';
import type { MusicVideo, MusicVideoSubtitle, MusicVideoTier } from '../server/musicVideo.ts';
import { videoExtensionOf } from '../track/mediaKind.ts';

export type VideoStatus =
  'idle' | 'loading' | 'none' | 'container' | 'subsong' | 'ready' | 'failed';

export interface VideoState {
  readonly status: VideoStatus;
  /**
   * 交给媒体元素的源：本地是容器文件的路径（不含子曲目后缀），在线曲目是本地后端视频路由的地址。
   * 仅在 status 为 ready 时有效
   */
  readonly path: string | null;
  /** 画面的视频轨：本地取自容器，在线取自后端报的画面参数；取不到时为 null */
  readonly track: MediaContainerTrack | null;
  /** 当前曲目/章节在容器时间轴上的物理起始偏移量（秒） */
  readonly timelineOffset: number;
  /** 宿主未识别的封装容器扩展名大写；仅在 status 为 container 时有效 */
  readonly format: string | null;
  /** 按起点排好的章节，起止都在容器时间轴上；不足两章时为空。仅在 status 为 ready 时有效 */
  readonly chapters: readonly VideoChapter[];
  /** 在线视频的章节取自置顶评论时为评论作者的名字，其余为 null */
  readonly chapterAuthor: string | null;
  /**
   * 宿主把章节拆成子曲目时，正在播的那一章在 `chapters` 里的下标，此时播放进度只覆盖这一章；
   * 整个文件是一首时为 null，所在章节按播放进度算
   */
  readonly playingChapter: number | null;
  /** 带同轨画面的在线曲目；本地文件与没有画面的在线曲目为 null */
  readonly online: MusicRef | null;
  /** 在线视频详情里的字幕；本地文件为空 */
  readonly subtitles: readonly MusicVideoSubtitle[];
  /** 在线视频的来源答复字幕要登录后才能取 */
  readonly subtitlesNeedLogin: boolean;
  /** 本地文件容器里的字幕轨，按容器顺序，含页面读不了的位图字幕；在线曲目为空。仅在 status 为 ready 时有效 */
  readonly subtitleTracks: readonly MediaContainerTrack[];
  /** 在线视频画质菜单的各档，从高到低；本地文件与不分档的来源为空 */
  readonly tiers: readonly MusicVideoTier[];
  /** 画质菜单里选中的档；自动时为 null。换曲时回到默认画质 */
  readonly tier: number | null;
  /** 正在放的那一档；来源不分档时为 null */
  readonly playingTier: Pick<MusicVideoTier, 'id' | 'name'> | null;
  /** 在当前元素上试播的画质。第一帧可用之前，菜单和预览仍以已确认的源为准 */
  readonly candidate?: {
    readonly path: string;
    readonly tier: number | null;
    readonly complete: (ready: boolean) => void;
  } | null;
}

/** 在线曲目的同轨画面 */
export interface OnlineVideoDeps {
  /** 向本地后端要视频路由与详情；`tier` 是选的档，不给时由来源挑 */
  readonly fetch: (ref: MusicRef, signal: AbortSignal, tier?: number) => Promise<MusicVideo>;
  /** 只要视频路由的路径。后端不向平台请求就答，画面不等详情 */
  readonly stream: (ref: MusicRef, signal: AbortSignal, tier?: number) => Promise<string>;
  /** 本地后端的端口；没连上时为 null。换了端口时重新要，旧端口与令牌已经失效 */
  readonly port: Atom<number | null>;
  /** 视频页正在显示。在线画面与详情到这时才取，不开视频页时不为每一首向平台要详情 */
  readonly showing: Atom<boolean>;
  /** 这个平台的视频开始播放时要哪一档；不给或答 undefined 时由来源挑 */
  readonly preferred?: (platform: MusicRef['platform']) => number | undefined;
  /** 刚点了播放、宿主还没换过去的 MV */
  readonly requested?: Atom<MusicRef | null>;
}

export interface VideoService {
  readonly state: Atom<VideoState>;
  /**
   * 跳到整个文件时间轴上的某一秒。宿主把章节拆成子曲目时，落在别的章就先在正在播放的列表里找到那一首来播，
   * 换过去之后再在章内跳；那一首不在当前曲目前后章节数那么多行之内、或没换过去时答 false。
   * 跳转排队执行，前一次换曲没完成时后一次等着；排着的只做最后一次，被取代的答 true 且不再跳
   */
  seekFile(seconds: number): Promise<boolean>;
  retry(): void;
  /**
   * 在线画面换到画质菜单的另一档，null 回到自动。画面原地换源，分节与字幕不动；
   * 切换失败时答 false，仍放原来那一档。换曲、离页或被新选择取代时答 true，不再提示
   */
  chooseTier(tier: number | null): Promise<boolean>;
  /** 在线画面的地址失效后重新向后端要，答新地址；不是在线画面时以失败兑现。跟随器的 `renew` 用它 */
  readonly renew: () => Promise<string>;
  dispose(): void;
}

type ContainerInfo = Exclude<
  Awaited<ReturnType<typeof media.getContainerInfo>>,
  { success: false }
>;

export type VideoChapter = NonNullable<ContainerInfo['chapters']>[number];

const SUBSONG_SUFFIX = /\|subsong:\d+$/;
/** 换章后等新曲目到位的上限，毫秒 */
const ARRIVAL_MS = 3000;
/** 从选档到新画面可用的等待上限，毫秒 */
const SWITCH_MS = 15_000;

/** 曲目所在的文件，去掉子曲目后缀 */
export function fileOf(track: Track): string {
  return (track.handle || track.path).replace(SUBSONG_SUFFIX, '');
}

const EMPTY: VideoState = {
  status: 'idle',
  path: null,
  track: null,
  timelineOffset: 0,
  format: null,
  chapters: [],
  chapterAuthor: null,
  playingChapter: null,
  online: null,
  subtitles: [],
  subtitlesNeedLogin: false,
  subtitleTracks: [],
  tiers: [],
  tier: null,
  playingTier: null,
};

const streamUrl = (port: number, stream: string) => `http://127.0.0.1:${port}${stream}`;

/**
 * 只留一个 edition 的章节：宿主不报哪个是缺省、哪些隐藏。整个文件一首时取第一个；
 * 拆成子曲目时每个 edition 的章节都是列表里的曲目，取正在播的那一章所属的
 */
function chaptersOf(info: ContainerInfo, edition: number): readonly VideoChapter[] {
  return sortedChapters((info.chapters ?? []).filter((item) => (item.edition ?? 0) === edition));
}

/** 不足两章时没有章节 */
function sortedChapters(list: readonly VideoChapter[]): readonly VideoChapter[] {
  return list.length < 2 ? [] : [...list].sort((a, b) => a.start - b.start);
}

function describe(track: Track, file: string, info: ContainerInfo): VideoState {
  const video = info.tracks.find((item) => item.type === 'video') ?? null;
  if (!info.recognized) {
    // 未识别封装但扩展名符合视频规格时提示容器不受支持，而非判定为纯音频
    const extension = videoExtensionOf(file);
    return extension
      ? { ...EMPTY, status: 'container', format: extension.toUpperCase() }
      : { ...EMPTY, status: 'none' };
  }
  if (!video) return { ...EMPTY, status: 'none' };
  const ready: VideoState = {
    ...EMPTY,
    status: 'ready',
    path: file,
    track: video,
    subtitleTracks: info.tracks.filter((item) => item.type === 'subtitle'),
  };
  if (track.subsong === 0) return { ...ready, chapters: chaptersOf(info, 0) };
  // 章节子曲目按对应章节起始时间对齐播放，未匹配到有效章节时不装载画面
  const chapter = info.chapters?.find((item) => item.subsong === track.subsong);
  if (!chapter) return { ...EMPTY, status: 'subsong', track: video };
  const chapters = chaptersOf(info, chapter.edition ?? 0);
  const playing = chapters.indexOf(chapter);
  return {
    ...ready,
    timelineOffset: chapter.start,
    chapters,
    playingChapter: playing < 0 ? null : playing,
  };
}

export function startVideo(
  store: ReturnType<typeof createStore>,
  current: Atom<Track | null>,
  host: Pick<typeof media, 'getContainerInfo'> = media,
  seek: (seconds: number) => Promise<void> = async (seconds) => {
    await player.seek(seconds);
  },
  online?: OnlineVideoDeps,
): VideoService {
  const state = atom<VideoState>(EMPTY);
  let disposed = false;
  let generation = 0;
  let key = '';
  /** 缓存最近容器元数据，同文件不同章节子曲目切换时直接复用而无需向宿主重复查询 */
  let cached: { readonly file: string; readonly info: ContainerInfo } | null = null;
  /** 这一代已经向后端要过在线画面 */
  let requested = false;
  /** 向后端要画面的请求，换代时中止 */
  let request = new AbortController();
  /** 这一首要的档：默认画质，或在画质菜单里选的 */
  let chosen: number | null = null;
  /** `chosen` 是在画质菜单里选的，重取画面时不再套用默认画质 */
  let picked = false;
  let cancelChoice: (() => void) | null = null;
  let preparing: { readonly name: string; readonly stop: AbortController } | null = null;

  /** 带同轨画面的在线曲目的引用；曲目信息还没取到时也是 null，取到后经 `recheck` 再判 */
  function onlineVideoOf(track: Track): MusicRef | null {
    const ref = onlineRefOf(track.path);
    return ref && onlineInfoOf(track.path, store.get(onlineTracksAtom))?.video ? ref : null;
  }

  async function readOnline(track: Track, mine: number): Promise<void> {
    const ref = online ? onlineVideoOf(track) : null;
    if (!online || !ref) {
      store.set(state, { ...EMPTY, status: 'none' });
      return;
    }
    store.set(state, { ...EMPTY, status: 'loading', online: ref });
    if (!store.get(online.showing)) return;
    requested = true;
    if (!picked) chosen = online.preferred?.(ref.platform) ?? null;
    const asked = chosen;
    // 详情要向平台取，画面地址不用：先拿到地址就先装载画面，详情到了再补上；详情取不到时画面照常
    const details = online.fetch(ref, request.signal, asked ?? undefined).catch(() => null);
    try {
      const stream = await online.stream(ref, request.signal, asked ?? undefined);
      const port = store.get(online.port);
      if (disposed || mine !== generation) return;
      store.set(
        state,
        port === null
          ? { ...EMPTY, status: 'failed', online: ref }
          : { ...EMPTY, status: 'ready', path: streamUrl(port, stream), online: ref, tier: asked },
      );
    } catch {
      if (!disposed && mine === generation)
        store.set(state, { ...EMPTY, status: 'failed', online: ref });
      return;
    }
    const video = await details;
    // 等详情期间换了档时，档位与画面参数以换档的答复为准
    if (!video || disposed || mine !== generation || chosen !== asked) return;
    const chapters = sortedChapters(video.chapters);
    store.set(state, {
      ...store.get(state),
      track: video.format && onlineVideoTrack(video.format),
      chapters,
      chapterAuthor: chapters.length ? video.chapterAuthor : null,
      subtitles: video.subtitles,
      subtitlesNeedLogin: video.subtitlesNeedLogin,
      ...tiersOf(video),
    });
  }

  function tiersOf(
    video: MusicVideo,
    same?: VideoState,
  ): Pick<VideoState, 'tiers' | 'tier' | 'playingTier'> {
    const playingTier = video.format?.tier ?? same?.playingTier ?? null;
    // 视频没有默认画质这一档时，菜单选中来源实际给的那一档
    const listed = chosen === null || picked || video.tiers.some((item) => item.id === chosen);
    return {
      tiers: video.tiers,
      tier: listed ? chosen : (playingTier?.id ?? null),
      playingTier,
    };
  }

  /** Apple MV 的声音与画面是两份文件。点播时就让后端打开画面，换曲后元素接着用同一次打开，不必等声音先开好 */
  function prepare(): void {
    const ref = online?.requested && store.get(online.requested);
    if (!online || ref?.platform !== 'am') return;
    const name = `${ref.platform}:${ref.id}`;
    if (preparing?.name === name) return;
    preparing?.stop.abort();
    const stop = new AbortController();
    preparing = { name, stop };
    void online
      .stream(ref, stop.signal, online.preferred?.(ref.platform))
      .then(async (stream) => {
        const port = store.get(online.port);
        if (port === null) return;
        const answer = await fetch(streamUrl(port, stream), {
          headers: { Range: 'bytes=0-0' },
          cache: 'no-store',
          signal: stop.signal,
        });
        await answer.body?.cancel();
      })
      // 没打开时由元素自己的请求重新打开，失败也由那一次报
      .catch(() => {})
      .finally(() => {
        if (preparing?.stop === stop) preparing = null;
      });
  }

  async function read(force = false): Promise<void> {
    const track = store.get(current);
    const nextKey = track ? `${track.path}|${track.subsong}` : '';
    if (!force && nextKey === key) return;
    if (nextKey !== key) {
      chosen = null;
      picked = false;
    }
    key = nextKey;
    const mine = ++generation;
    cancelChoice?.();
    requested = false;
    request.abort();
    request = new AbortController();
    if (!track) {
      cached = null;
      store.set(state, EMPTY);
      return;
    }
    const handle = track.handle || track.path;
    if (/^(?:https?|mms|rtsp):/i.test(handle)) {
      await readOnline(track, mine);
      return;
    }
    const file = handle.replace(SUBSONG_SUFFIX, '');
    if (!force && cached?.file === file) {
      store.set(state, describe(track, file, cached.info));
      return;
    }
    store.set(state, { ...EMPTY, status: 'loading' });
    const result = await settle(() => host.getContainerInfo(file));
    if (disposed || mine !== generation) return;
    if (!result || result.success === false) {
      cached = null;
      store.set(state, { ...EMPTY, status: 'failed' });
      return;
    }
    cached = { file, info: result };
    store.set(state, describe(track, file, result));
  }

  async function playChapterRow(index: number): Promise<boolean> {
    const value = store.get(state);
    const chapter = value.chapters[index];
    if (value.path === null || value.playingChapter === null || chapter?.subsong === undefined)
      return false;
    const handle = chapter.subsong === 0 ? value.path : `${value.path}|subsong:${chapter.subsong}`;
    const at = await settle(() => player.getCurrentTrackIndex());
    if (!at || at.success === false || at.playlistGuid === null || at.index === null) return false;
    const guid = at.playlistGuid;
    // 同一文件的各章在列表里通常连在一起，按章节的先后估出那一行，取离它最近的
    const guess = at.index + index - value.playingChapter;
    const span = value.chapters.length;
    const first = Math.max(0, at.index - span);
    const rows = Array.from({ length: at.index + span + 1 - first }, (_, i) => first + i);
    const found = await settle(() => playlist.getTracksAt(guid, rows, undefined, ['handle']));
    if (!found || found.success === false) return false;
    const row = found.tracks
      .flatMap((item) => (item.handle === handle && item.index !== undefined ? [item.index] : []))
      .sort((a, b) => Math.abs(a - guess) - Math.abs(b - guess))[0];
    if (row === undefined || disposed) return false;
    const played = await settle(() => playlist.playTrack(guid, row));
    return Boolean(played && played.success !== false);
  }

  /** 等正在播的换成这个文件的这一首；换到别的文件或超时答 false */
  function arrival(file: string, subsong: number): Promise<boolean> {
    return new Promise((resolve) => {
      const finish = (arrived: boolean) => {
        off();
        clearTimeout(timer);
        resolve(arrived);
      };
      const check = () => {
        const track = store.get(current);
        if (track && fileOf(track) === file && track.subsong === subsong) finish(true);
        else if (!track || fileOf(track) !== file) finish(false);
      };
      const off = store.sub(current, check);
      const timer = setTimeout(() => finish(false), ARRIVAL_MS);
      check();
    });
  }

  let seekSerial = 0;
  let seeking: Promise<unknown> = Promise.resolve();

  async function seekNow(seconds: number, mine: number): Promise<boolean> {
    const value = store.get(state);
    if (value.path === null || value.playingChapter === null) {
      await seek(seconds);
      return true;
    }
    let index = 0;
    value.chapters.forEach((item, at) => {
      if (item.start <= seconds) index = at;
    });
    const chapter = value.chapters[index];
    if (!chapter) return false;
    const local = Math.max(0, seconds - chapter.start);
    if (index !== value.playingChapter) {
      if (chapter.subsong === undefined || !(await playChapterRow(index))) return false;
      if (!(await arrival(value.path, chapter.subsong))) return false;
      // 换曲期间又有了新的跳转：位置交给它定，这一次不再跳
      if (mine !== seekSerial || disposed) return true;
    }
    await seek(local);
    return true;
  }

  function seekFile(seconds: number): Promise<boolean> {
    const mine = ++seekSerial;
    const run = seeking.then(() =>
      mine !== seekSerial || disposed ? true : seekNow(seconds, mine),
    );
    seeking = run.catch(() => {});
    return run;
  }

  function chooseTier(tier: number | null): Promise<boolean> {
    const value = store.get(state);
    const ref = value.online;
    if (!online || !ref || disposed || value.status !== 'ready' || !store.get(online.showing))
      return Promise.resolve(false);
    cancelChoice?.();
    return new Promise<boolean>((resolve) => {
      const controller = new AbortController();
      const cancel = () => finish(true);
      const finish = (ok: boolean, accepted?: { video: MusicVideo; path: string }) => {
        if (cancelChoice !== cancel) return;
        cancelChoice = null;
        clearTimeout(timer);
        controller.abort();
        const current = store.get(state);
        if (accepted) {
          const { video, path } = accepted;
          const same = path === current.path ? current : undefined;
          chosen = tier;
          picked = true;
          store.set(state, {
            ...current,
            path,
            candidate: null,
            track: video.format ? onlineVideoTrack(video.format) : (same?.track ?? null),
            ...tiersOf(video, same),
            // 画质列表单独取，偶发失败也要能再选
            tiers: video.tiers.length ? video.tiers : current.tiers,
          });
        } else if (current.candidate) {
          store.set(state, { ...current, candidate: null });
        }
        resolve(ok);
      };
      const timer = setTimeout(() => finish(false), SWITCH_MS);
      cancelChoice = cancel;
      void online.fetch(ref, controller.signal, tier ?? undefined).then(
        (video) => {
          if (cancelChoice !== cancel) return;
          const port = store.get(online.port);
          if (port === null) return finish(false);
          const current = store.get(state);
          const path = streamUrl(port, video.stream);
          // 自动与手选最高档可以共用同一条流，保留已缓冲的部分
          if (
            ref.platform === 'am' &&
            current.path &&
            video.format?.tier?.id === current.playingTier?.id &&
            current.playingTier
          )
            return finish(true, { video, path: current.path });
          // Apple 的档位详情不代表分片能读、画面能解，等同一个元素解出第一帧才确认
          if (ref.platform !== 'am' || current.path === path) return finish(true, { video, path });
          store.set(state, {
            ...current,
            candidate: {
              path,
              tier,
              complete: (ready) => finish(ready, ready ? { video, path } : undefined),
            },
          });
        },
        () => finish(false),
      );
    });
  }

  /** 曲目信息晚到且带着画面，或视频页刚显示、这一首还没要过画面时，重新判一次 */
  function recheck(): void {
    const track = store.get(current);
    const value = store.get(state);
    if (!online || !track || !onlineRefOf(track.path)) return;
    if (
      (value.status === 'none' && onlineVideoOf(track)) ||
      (value.status === 'loading' && value.online && !requested && store.get(online.showing))
    )
      void read(true);
  }

  const offs = [
    store.sub(current, () => void read()),
    ...(online
      ? [
          store.sub(onlineTracksAtom, recheck),
          ...(online.requested ? [store.sub(online.requested, prepare)] : []),
          store.sub(online.showing, () => {
            if (!store.get(online.showing)) cancelChoice?.();
            recheck();
          }),
          store.sub(online.port, () => {
            cancelChoice?.();
            if (store.get(state).online && store.get(online.port) !== null) void read(true);
          }),
        ]
      : []),
  ];
  void read(true);
  return {
    state,
    seekFile,
    retry: () => {
      if (!disposed) void read(true);
    },
    chooseTier,
    async renew() {
      const { online: ref, path, candidate } = store.get(state);
      if (!online || !ref || disposed) throw new Error('不是在线画面');
      const signal = request.signal;
      const tier = (candidate ? candidate.tier : chosen) ?? undefined;
      const stream =
        ref.platform === 'am'
          ? await online.stream(ref, signal, tier)
          : (await online.fetch(ref, signal, tier)).stream;
      const port = store.get(online.port);
      const current = store.get(state);
      if (signal.aborted || (candidate?.path ?? path) !== (current.candidate?.path ?? current.path))
        throw new DOMException('画面已切换', 'AbortError');
      if (port === null) throw new Error('本地后端没有连上');
      return streamUrl(port, stream);
    },
    dispose() {
      disposed = true;
      cancelChoice?.();
      preparing?.stop.abort();
      generation += 1;
      request.abort();
      for (const off of offs) off();
    },
  };
}
