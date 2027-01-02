import type { Track } from 'foo-webview-sdk';
import { fb, SpliceError, type PcmBuffer, type Splice } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { coverAnalysis, type CoverAnalysis } from '../../covers/coverAnalysis.ts';
import type { TrackArtwork } from '../../covers/trackArtwork.ts';
import { log } from '../../diagnostics/eventLog.ts';
import { settle } from '../../host/hostCall.ts';
import { versionAtLeast } from '../../host/hostInfo.ts';
import { diagnosticsAtom } from '../../host/infoCenter.ts';
import { trackOrigin } from '../../host/trackOrigin.ts';
import type { MessageKey } from '../../i18n/en.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { defineLocalPref, ON_OFF } from '../../kit/localPref.ts';
import type { Store } from '../../kit/store.ts';
import { accentRampAtom, coverAccentEnabledAtom } from '../../theme/accentState.ts';
import { baseAccentRampAtom } from '../../theme/baseAccent.ts';
import { rampFrom } from '../../theme/brandRamp.ts';
import { coverAccentOf } from '../../theme/coverPalette.ts';
import { playbackAtom, playbackOrderAtom } from '../playback.ts';
import { isMvTrack } from '../../server/musicObjects.ts';
import {
  loadOnlineInfo,
  onlineRefOf,
  onlineTracksAtom,
  withOnlineTrack,
  type OnlineTracksService,
} from '../onlineTracks.ts';
import { playbackFollowsCursorAtom } from '../queue/upNext.ts';
import type { AppleTracks } from './appleTracks.ts';
import type { AnalysedTrack, Arrangement, Span } from './autoMix.ts';
import { openAutoMixThread, SPARE_S } from './autoMixThread.ts';
import { forcedMixAtom, forcedPairs, loadForcedMix, noteMix, type Bypassed } from './forcedMix.ts';
import type { FoundBeats } from './foundBeats.ts';
import { TRAIL_S, transitionCue } from './transitionCue.ts';
import {
  balanceOf,
  gapOf,
  glide,
  levelOf,
  levelSpots,
  secondsOf,
  settleTime,
} from './transitionLevel.ts';
import {
  audibleEnd,
  ENDING_S,
  joinOf,
  LEVEL_RATE,
  OPENING_S,
  overlay,
  peakOf,
  type Excerpt,
  type Join,
} from './transitionMix.ts';

/** 有 `audio.createSplice` 的最低组件版本 */
const SPLICE_VERSION = '2.5.0';
/** 放到这么多秒就开始准备。早些准备好，之后拖到临近结尾处也不耽误对拍 */
const PREPARE_AT_S = 5;
/** 离结尾不少于这么多秒时现找节拍，再晚只用已经找好的 */
const FIND_TIME_S = 35;
/** 离曲目结束不到这么多秒时立即准备。对拍的过渡最早也从这时开始 */
const ENDING_SOON_S = ENDING_S + 5;
/** 对拍的过渡从排好到开始，至少留这么多秒解码、渲染并交给宿主 */
const LEAD_TIME_S = 8;
/** 采样率高于这个值时不对拍：渲染用时随采样率增加，来不及，Hz */
const FASTEST_RATE = 96_000;
/** 短于这个长度的曲目不叠，秒 */
const SHORTEST_S = 30;
/** 刚起播或刚跳转时宿主对不准播放位置，隔这么久再准备，毫秒 */
const RETRY_MS = 1000;
/** 每首最多因此再准备几次 */
const MOST_RETRIES = 3;

export const SONG_TRANSITIONS_KEY = 'default-theme.playback.song-transitions.v1';
const pref = defineLocalPref<boolean>({ key: SONG_TRANSITIONS_KEY, fallback: false, ...ON_OFF });

export const songTransitionsAtom: Atom<boolean> = pref.atom;
export const chooseSongTransitions = pref.set;

/** 装着的组件支持智能过渡。还没读到组件版本时为 false */
export const songTransitionsSupportedAtom: Atom<boolean> = atom((get) =>
  versionAtLeast(get(diagnosticsAtom)?.pluginVersion ?? '', SPLICE_VERSION),
);

/** foobar2000 自带的交叉渐变器。它要知道换曲位置，启用时宿主拒绝过渡 */
const CROSSFADER = '{AD158637-3B75-4749-A285-50362DCAF461}';

const dspConflictAtom = atom<string | null>(null);
/** 与智能过渡冲突的那个 DSP 的名称，没有时为 null。第三方的 DSP 在宿主拒绝过一次之后才认得出 */
export const songTransitionsDspAtom: Atom<string | null> = dspConflictAtom;

/**
 * 开着也不会生效的原因：播放顺序不是「默认」或「重复（列表）」、开了「播放跟随光标」，或启用的 DSP 与它冲突。
 * 前两种只在播放队列为空时成立，有曲目时接着放的就是队首
 */
export const songTransitionsBlockAtom: Atom<'order' | 'cursor' | 'dsp' | null> = atom((get) => {
  if (!get(pref.atom)) return null;
  const order = get(playbackOrderAtom);
  if (order !== null && order !== 'default' && order !== 'repeat-playlist') return 'order';
  if (get(playbackFollowsCursorAtom)) return 'cursor';
  return get(dspConflictAtom) === null ? null : 'dsp';
});

const BLOCK_LABELS = {
  order: 'songTransitions.blockedByOrder',
  cursor: 'songTransitions.blockedByCursor',
  dsp: 'songTransitions.blockedByDsp',
} as const satisfies Record<string, MessageKey>;

/** 开着也不会生效的原因，写给用户看的一句话。没有原因时为空字符串 */
export const songTransitionsBlockTextAtom: Atom<string> = atom((get) => {
  const block = get(songTransitionsBlockAtom);
  return block
    ? get(translateAtom)(BLOCK_LABELS[block], { dsp: get(songTransitionsDspAtom) ?? '' })
    : '';
});

/** 用到的 `PcmBuffer` 那几项 */
export type TransitionPcm = Pick<
  PcmBuffer,
  'start' | 'truncated' | 'frames' | 'sampleRate' | 'channels' | 'getChannelView' | 'release'
>;

export interface SongTransitionsFace {
  readonly on: typeof fb.on;
  readonly audio: Pick<typeof fb.audio, 'createSplice'> & {
    decodePcm(...args: Parameters<typeof fb.audio.decodePcm>): Promise<TransitionPcm>;
  };
  readonly player: Pick<typeof fb.player, 'getCurrentTrackIndex' | 'getStopAfterCurrent'>;
  readonly queue: Pick<typeof fb.queue, 'get'>;
  readonly playlist: Pick<typeof fb.playlist, 'getTracks'>;
  readonly dsp: Pick<typeof fb.dsp, 'getChain'>;
}

type Song = Pick<
  Track,
  | 'handle'
  | 'path'
  | 'title'
  | 'artist'
  | 'duration'
  | 'sampleRate'
  | 'channels'
  | 'album'
  | 'albumArtist'
  | 'trackNumber'
  | 'discNumber'
>;

/** 一段双声道音频。`start` 是实际取到的起点，曲内位置，秒 */
interface Clip {
  readonly start: number;
  readonly rate: number;
  readonly channels: readonly [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>];
}

/** 混好的一次过渡。两个位置都是曲内位置，时长都以秒计 */
interface Mix {
  /** 写进运行日志的名称 */
  readonly style: string;
  readonly rate: number;
  readonly channels: readonly Float32Array[];
  readonly leaveAt: number;
  readonly enterAt: number;
  readonly switchAt: number;
  /** 最后这么久里只有下一首，音量在回到原来的大小 */
  readonly settling: number;
  /** 两首听得出叠在一起。上一首放完下一首才进来的不算，界面不提示 */
  readonly blended: boolean;
  readonly bypassed: Bypassed | null;
}

/** 供规划的一组分析，以及强制之后才试的原因 */
interface Candidate {
  readonly tracks: readonly [AnalysedTrack, AnalysedTrack];
  readonly bypassed: Bypassed | null;
}

/** 写进运行日志的结果 */
type Outcome = Readonly<{ outcome: string; detail?: string }>;

/** 播放列表的行各字段都可省略，缺了的按未知取值 */
function songOf(row: Partial<Song>): Song | null {
  const { handle, path, duration = 0, sampleRate = 0, channels = 0 } = row;
  if (!handle || !path) return null;
  const { title = '', artist = '', album = '', albumArtist = '' } = row;
  const { trackNumber = 0, discNumber = 0 } = row;
  return {
    handle,
    path,
    title,
    artist,
    duration,
    sampleRate,
    channels,
    album,
    albumArtist,
    trackNumber,
    discNumber,
  };
}

/**
 * 两首在同一张专辑里前后相连，要保留原来的衔接。下一张碟的第一首接在上一张碟后面也算；曲目号缺失时无法判断，按相连处理
 */
function continuesAlbum(from: Song, to: Song): boolean {
  if (!from.album || from.album !== to.album || from.albumArtist !== to.albumArtist) return false;
  if (!from.trackNumber || !to.trackNumber) return true;
  const nextDisc = to.discNumber === from.discNumber + 1 && to.trackNumber === 1;
  return nextDisc || to.trackNumber === from.trackNumber + 1;
}

/** 这两首不能叠的原因，写进运行日志；能叠时为 null */
function mismatchOf(from: Song, to: Song): string | null {
  for (const track of [from, to]) {
    if (trackOrigin(track.path) === 'stream') return 'stream';
    // 画面跟着这一首的声音走，声音换成混音就对不上了
    const ref = onlineRefOf(track.path);
    if (ref && (ref.platform === 'bl' || isMvTrack(ref))) return 'video';
    // 光盘边播边读另一处会卡顿
    if (/^cdda:/i.test(track.path)) return 'disc';
    if (track.channels !== 2) return 'not-stereo';
    if (track.duration < SHORTEST_S) return 'short';
  }
  if (from.handle === to.handle) return 'same-track';
  return continuesAlbum(from, to) ? 'same-album' : null;
}

/**
 * 智能过渡。两首都有分析并且合适时，按 Apple 的规则对拍、加滤波或混响；其余的去掉两首之间的静音，
 * 上一首原样放完，下一首紧接着进来。分析取自 Apple，那里没有的在本机找拍。两段声音由宿主解码，页面混音后交回宿主接进播放，页面不发声
 *
 * 每首开始播放后不久准备一次。条件不合、结尾不适合叠或宿主拒绝时照常换曲。准备好之后用户改了下一首或拖动了进度，
 * 重新准备。宿主接受之后，两首确实叠着的写进 `transitionCue`，界面据此提示，中止时撤掉
 */
export function startSongTransitions(
  store: Store,
  artwork: TrackArtwork,
  sources: { readonly apple: AppleTracks; readonly found: FoundBeats },
  online: Pick<OnlineTracksService, 'want'>,
  host: SongTransitionsFace = fb,
  analysis: Pick<CoverAnalysis, 'read'> = coverAnalysis,
  openThread: typeof openAutoMixThread = openAutoMixThread,
): { dispose(): void } {
  pref.load(store);
  loadForcedMix(store);
  store.set(dspConflictAtom, null);
  transitionCue.set(store, null);
  /** 已知会让宿主拒绝过渡的 DSP */
  const boundary = new Set([CROSSFADER]);
  /** 正在准备、等待或播放的一次 */
  let current: AbortController | null = null;
  /** 宿主已经接受、还没结束的那一次 */
  let splice: Splice | null = null;
  /** 已经准备过的那一次打开，见 `PlaybackState.opened` */
  let tried = -1;
  /** 条件不合而没有准备的那一次打开，下一首或播放顺序变了要再看一次 */
  let unsuited = -1;
  /** 这一次打开里因对不准位置、来不及或下一首刚变过再准备过几次 */
  let retries = { opened: -1, count: 0 };

  async function checkDsp(): Promise<void> {
    if (!store.get(pref.atom) || !store.get(songTransitionsSupportedAtom)) return;
    const chain = await settle(() => host.dsp.getChain());
    if (chain?.success !== true) return;
    store.set(dspConflictAtom, chain.dsps.find(({ guid }) => boundary.has(guid))?.name ?? null);
  }

  async function nextOf(from: Song): Promise<Song | null> {
    const stop = await settle(() => host.player.getStopAfterCurrent());
    if (stop?.success !== true || stop.enabled) return null;
    const queued = await settle(() => host.queue.get());
    if (queued?.success !== true) return null;
    /** 宿主只报在线曲目的地址，曲名等用平台给的 */
    const named = async (row: Partial<Song> | undefined) => {
      const song = row ? songOf(row) : null;
      if (!song) return null;
      await loadOnlineInfo(store, online, song.path);
      return {
        ...song,
        ...withOnlineTrack({ ...song, artists: [] }, store.get(onlineTracksAtom)),
      };
    };
    const [first] = queued.items;
    if (first) return named(first);
    // 播放顺序与「播放跟随光标」只在队列为空时有影响
    if (store.get(songTransitionsBlockAtom)) return null;
    const at = await settle(() => host.player.getCurrentTrackIndex());
    if (at?.success !== true || at.playlistGuid === null || at.index === null) return null;
    const { playlistGuid, index } = at;
    const rowsFrom = async (start: number, count: number) => {
      const rows = await settle(() => host.playlist.getTracks(playlistGuid, start, count));
      return rows?.success === true ? rows.tracks : [];
    };
    const [row, next] = await rowsFrom(index, 2);
    if (row?.handle !== from.handle) return null;
    if (next) return named(next);
    const loops = store.get(playbackOrderAtom) === 'repeat-playlist' && index > 0;
    return loops ? named((await rowsFrom(0, 1))[0]) : null;
  }

  async function read<T>(
    track: Song,
    options: Parameters<typeof fb.audio.decodePcm>[1],
    take: (pcm: TransitionPcm) => T,
  ): Promise<T> {
    const pcm = await host.audio.decodePcm(track.handle, options);
    try {
      if (pcm.truncated || pcm.frames === 0) throw new Error('未取得完整的音频片段');
      return take(pcm);
    } finally {
      pcm.release();
    }
  }

  /** 下一首的强调色，取法同正在播放的封面；没有封面或取不到时用基础强调色 */
  async function paint(opened: number, next: Song): Promise<void> {
    if (!store.get(coverAccentEnabledAtom)) return;
    const answer = await settle(() => artwork.urlOf(next.handle, 'front', { maxSize: 512 }));
    const url = answer?.success !== false && answer?.available ? answer.dataUrl : '';
    const accent = coverAccentOf(url ? await analysis.read(url).catch(() => null) : null);
    const from = transitionCue.get(store)?.ramps.from;
    if (!from) return;
    const to = accent ? rampFrom(accent) : store.get(baseAccentRampAtom);
    transitionCue.amend(store, opened, { ramps: { from, to } });
  }

  /** 还没播过的在线曲目，宿主可能不知道它的格式，取一小段来认 */
  const withFormat = async (track: Song, signal: AbortSignal): Promise<Song> =>
    (track.sampleRate && track.channels) || !onlineRefOf(track.path)
      ? track
      : read(track, { start: 0, end: 0.1, signal }, ({ sampleRate, channels }) => ({
          ...track,
          sampleRate,
          channels,
        }));

  /** 取一段，音量同播放时，不给 `sampleRate` 时用原采样率。文件到头或解码略短时，后面按静音补齐 */
  const clip = (
    track: Song,
    { start, length }: Span,
    signal: AbortSignal,
    sampleRate?: number,
  ): Promise<Clip> =>
    read(track, { start, end: start + length, replayGain: true, sampleRate, signal }, (pcm) => {
      const plane = (at: number) => {
        const samples = new Float32Array(Math.round(length * pcm.sampleRate));
        samples.set(pcm.getChannelView(at).subarray(0, samples.length));
        return samples;
      };
      return { start: pcm.start, rate: pcm.sampleRate, channels: [plane(0), plane(1)] };
    });

  /** 下一首要调多少才与上一首一样响，dB。量不出时不调 */
  async function gapBetween(from: Song, to: Song, signal: AbortSignal): Promise<number> {
    const level = async (track: Song) => {
      const powers: number[] = [];
      for (const spot of levelSpots(track.duration))
        powers.push(
          ...(await read(
            track,
            { ...spot, sampleRate: LEVEL_RATE, replayGain: true, signal },
            (pcm) => secondsOf([pcm.getChannelView(0), pcm.getChannelView(1)], LEVEL_RATE),
          )),
        );
      return levelOf(powers);
    };
    try {
      return gapOf(await level(from), await level(to));
    } catch {
      return 0;
    }
  }

  async function plainMix(
    from: Song,
    to: Song,
    join: Join,
    gap: number,
    signal: AbortSignal,
  ): Promise<Mix> {
    const { leaveAt, enterFrom, delay, length, switchAt } = join;
    const out = await clip(from, { start: leaveAt, length }, signal);
    const room = to.duration - enterFrom - length;
    const spare = settleTime(gap, room);
    const head = { start: enterFrom, length: length - delay + spare };
    const into = await clip(to, head, signal, out.rate);
    const { entering, settling } = balanceOf(gap, peakOf(into.channels), room);
    const late = Math.round(delay * into.rate);
    const crossed = out.channels[0].length;
    const frames = crossed + Math.round(settling * into.rate);
    glide(into.channels, entering, entering);
    const heads = out.channels.map((tail, at) => {
      const head = new Float32Array(tail.length);
      head.set(into.channels[at]?.subarray(0, tail.length - late) ?? [], late);
      return head;
    });
    overlay(out.channels, heads, out.rate, delay);
    const channels = out.channels.map((samples, at) => {
      const whole = new Float32Array(frames);
      whole.set(samples);
      whole.set(into.channels[at]?.subarray(crossed - late, frames - late) ?? [], crossed);
      return whole;
    });
    glide(channels, 0, -entering, crossed);
    return {
      style: 'plain',
      rate: out.rate,
      channels,
      leaveAt: out.start,
      enterAt: into.start + length - delay + settling,
      switchAt,
      settling,
      blended: switchAt > delay,
      bypassed: null,
    };
  }

  /** 取一段单声道的声音，只用来分析 */
  const mono = (
    track: Song,
    range: { readonly start: number; readonly end?: number },
    sampleRate: number,
    signal: AbortSignal,
  ): Promise<Excerpt> =>
    read(track, { sampleRate, mono: true, signal, ...range }, (pcm) => ({
      samples: Float32Array.from(pcm.getChannelView(0)),
      start: pcm.start,
    }));

  /** 对拍的过渡最早从上一首的哪里开始，曲内秒 */
  const soonestOf = ({ duration }: Song): number =>
    Math.max(store.get(playbackAtom).position + LEAD_TIME_S, duration - ENDING_SOON_S);

  /**
   * 两首的分析，按先后试。Apple 没有的那首在本机找拍；规划器常因 Apple 那首的曲风不肯与它相接，这时两首都换成
   * 在本机找的拍再试一次。强制混音打开时，都不成再试放宽了的几种
   */
  async function* analysed(
    from: Song,
    to: Song,
    ending: Excerpt,
    opening: Excerpt,
    signal: AbortSignal,
  ): AsyncGenerator<Candidate> {
    const { apple, found } = sources;
    const forced = store.get(forcedMixAtom);
    const known = await Promise.all([apple.read(from, ending), apple.read(to, opening)]);
    signal.throwIfAborted();
    const find = (track: Song, excerpt: Excerpt, last: boolean) =>
      found.read(track, excerpt, {
        last,
        late: from.duration - store.get(playbackAtom).position < FIND_TIME_S,
        decode: (range, rate) => mono(track, range, rate, signal),
        signal,
      });
    const before = known[0] ?? (await find(from, ending, true));
    const after = (before ?? forced) ? (known[1] ?? (await find(to, opening, false))) : null;
    signal.throwIfAborted();
    if (before && after) yield { tracks: [before, after], bypassed: null };
    const mixed = before && after && Boolean(before.heard) !== Boolean(after.heard);
    if (!mixed && !forced) return;
    const ours = before?.heard ? before : await find(from, ending, true);
    const theirs = after?.heard ? after : await find(to, opening, false);
    signal.throwIfAborted();
    if (mixed && ours && theirs) yield { tracks: [ours, theirs], bypassed: null };
    if (!forced) return;
    yield* forcedPairs(
      { found: ours, excerpt: ending, duration: from.duration },
      { found: theirs, excerpt: opening, duration: to.duration },
      soonestOf(from),
    );
  }

  /** 按 Apple 的规则混。没有分析、这一对不适合或渲染失败时为 null */
  async function beatMix(
    from: Song,
    to: Song,
    ending: Excerpt,
    opening: Excerpt,
    gapping: Promise<number>,
    signal: AbortSignal,
  ): Promise<Mix | null> {
    if (from.sampleRate > FASTEST_RATE) return null;
    const pairs = analysed(from, to, ending, opening, signal);
    let pair = await pairs.next();
    if (pair.done) return null;
    const thread = openThread();
    signal.addEventListener('abort', thread.close, { once: true });
    try {
      let arranged: Arrangement | null = null;
      let local = false;
      let bypassed: Bypassed | null = null;
      for (; !pair.done; pair = await pairs.next()) {
        const { tracks } = pair.value;
        bypassed = pair.value.bypassed;
        const end = audibleEnd(ending, LEVEL_RATE);
        arranged = await thread.arrange(...tracks, soonestOf(from), end, bypassed !== null);
        local = tracks.some(({ heard }) => heard);
        if (arranged) break;
      }
      if (!arranged) return null;
      const out = await clip(from, arranged.from, signal);
      const { start, length } = arranged.to;
      const gap = await gapping;
      const room = to.duration - start - length - SPARE_S;
      const whole = { start, length: length + SPARE_S + settleTime(gap, room) };
      const into = await clip(to, whole, signal, out.rate);
      const balance = balanceOf(gap, peakOf(into.channels), room);
      const mixed = await thread.blend(arranged, out.rate, out.channels, into.channels, balance);
      const { rate, start: leaveAt } = out;
      // 运行日志里分得出拍点的来源
      const origin = bypassed ? ` (forced ${bypassed})` : local ? ' (local)' : '';
      const style = `${arranged.style}${origin}`;
      return mixed && { ...mixed, style, rate, leaveAt, blended: true, bypassed };
    } catch (error) {
      if (signal.aborted) throw error;
      log.warn('media', 'transition.render');
      return null;
    } finally {
      signal.removeEventListener('abort', thread.close);
      thread.close();
    }
  }

  async function join(from: Song, signal: AbortSignal): Promise<Outcome> {
    const opened = tried;
    const next = await nextOf(from);
    const to = next && (await withFormat(next, signal));
    const mismatch = to ? mismatchOf(from, to) : 'no-next';
    if (!to || mismatch) return { outcome: 'unsuited', detail: mismatch ?? '' };
    const last = { start: Math.max(0, from.duration - ENDING_S) };
    const ending = await mono(from, last, LEVEL_RATE, signal);
    const opening = await mono(to, { start: 0, end: OPENING_S }, LEVEL_RATE, signal);
    const plain = joinOf(ending, opening, LEVEL_RATE);
    if (!plain) return { outcome: 'quiet' };
    const gapping = gapBetween(from, to, signal);
    const mix =
      (await beatMix(from, to, ending, opening, gapping, signal)) ??
      (await plainMix(from, to, plain, await gapping, signal));
    signal.throwIfAborted();
    const [first] = mix.channels;
    const frames = first?.length ?? 0;
    const audio = new AudioBuffer({ numberOfChannels: 2, length: frames, sampleRate: mix.rate });
    for (const [at, samples] of mix.channels.entries()) audio.getChannelData(at).set(samples);
    const { leaveAt, enterAt, settling } = mix;
    const length = frames / mix.rate;
    // 换曲之后的片段不能长过下一首已经播过的部分。取整会差出几微秒，宿主按帧核对，晚一毫秒换曲就够
    const switchAt = Math.max(mix.switchAt, length - enterAt + 0.001);
    splice = await host.audio.createSplice(audio, {
      from: { path: from.handle, leaveAt },
      to: { path: to.handle, enterAt },
      switchAt,
      // 只在需要时给：早些的组件不认这个参数，会拒绝整次提交
      ...(to.sampleRate !== mix.rate && { allowRateChange: true }),
      signal,
    });
    if (mix.blended) {
      const ramp = store.get(accentRampAtom);
      transitionCue.set(store, {
        opened,
        length: length - settling,
        switchAt,
        from: { duration: from.duration, leaveAt },
        to: { duration: to.duration, enterAt: enterAt - settling },
        ramps: { from: ramp, to: ramp },
        switchedAt: null,
      });
      void paint(opened, to);
    }
    const { warnings } = await splice.finished;
    noteMix(store, {
      from: `${from.artist} - ${from.title}`,
      to: `${to.artist} - ${to.title}`,
      style: mix.style,
      bypassed: mix.bypassed,
      leaveBefore: Math.round(from.duration - leaveAt),
      enterAt: Math.round(enterAt),
    });
    return { outcome: warnings.length > 0 ? 'mismatched' : 'joined', detail: mix.style };
  }

  async function run(from: Song, controller: AbortController): Promise<void> {
    const opened = tried;
    try {
      const result = await join(from, controller.signal);
      if (result.outcome === 'unsuited') unsuited = opened;
      log.info('media', 'transition.ended', result);
      // 光与徽章退尽之后才撤
      setTimeout(() => transitionCue.amend(store, opened, null), (TRAIL_S + 0.5) * 1000);
    } catch (error) {
      transitionCue.amend(store, opened, null);
      if (controller.signal.aborted) return;
      const reason = error instanceof SpliceError ? error.reason : 'failed';
      const detail = error instanceof Error ? error.message : String(error);
      // 是哪个 DSP 只写在说明文字里
      const [refused] =
        reason === 'incompatible-chain' ? (/\{[-0-9A-F]+\}/i.exec(detail) ?? []) : [];
      if (refused) {
        boundary.add(refused.toUpperCase());
        void checkDsp();
      }
      log.info('media', 'transition.ended', { outcome: reason, detail });
      let again = reason === 'next-changed' || reason === 'seek';
      if (reason === 'position-unknown' || reason === 'too-late' || reason === 'next-mismatch') {
        if (retries.opened !== opened) retries = { opened, count: 0 };
        again = (retries.count += 1) <= MOST_RETRIES;
        if (again) await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
      }
      if (again && tried === opened) tried = -1;
    } finally {
      if (current === controller) {
        current = null;
        splice = null;
      }
    }
  }

  /** 换到了别的曲目：过渡里换的记下时刻，用户切走的不再提示 */
  function followSwitch(): void {
    const cue = transitionCue.get(store);
    const { opened } = store.get(playbackAtom);
    if (!cue || cue.switchedAt !== null || cue.opened === opened) return;
    const crossing = splice?.state === 'playing' || splice?.state === 'finished';
    const change = crossing ? { switchedAt: performance.now() } : null;
    transitionCue.amend(store, cue.opened, change);
  }

  function follow(): void {
    followSwitch();
    if (!store.get(pref.atom) || !store.get(songTransitionsSupportedAtom)) {
      current?.abort();
      current = null;
      tried = -1;
      return;
    }
    const { state, track, opened, position, duration } = store.get(playbackAtom);
    if (current && !splice && opened !== tried) {
      // 还在为上一首准备时用户换了曲，做完也会被宿主拒绝
      current.abort();
      current = null;
    }
    if (current || store.get(songTransitionsBlockAtom) === 'dsp') return;
    if (state !== 'playing' || !track || opened === tried) return;
    if (position < PREPARE_AT_S && duration - position > ENDING_SOON_S) return;
    tried = opened;
    current = new AbortController();
    void run(track, current);
  }

  /** 刚才没有下一首或条件不合，现在可能合了 */
  function reconsider(): void {
    if (tried !== unsuited) return;
    tried = -1;
    follow();
  }

  const offs = [playbackAtom, pref.atom, songTransitionsSupportedAtom].map((source) =>
    store.sub(source, follow),
  );
  offs.push(
    host.on('audio:dspPresetChanged', () => void checkDsp()),
    host.on('playback:queueChanged', reconsider),
    host.on('playlist:itemsAdded', reconsider),
    store.sub(songTransitionsBlockAtom, reconsider),
    ...[pref.atom, songTransitionsSupportedAtom].map((source) =>
      store.sub(source, () => void checkDsp()),
    ),
  );
  void checkDsp();
  follow();
  return {
    dispose() {
      for (const off of offs) off();
      current?.abort();
      transitionCue.set(store, null);
    },
  };
}
