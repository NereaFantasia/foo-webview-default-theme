import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { log } from '../diagnostics/eventLog.ts';
import { settle } from '../host/hostCall.ts';
import { enqueuePaths, serializeQueue } from '../host/queueCommands.ts';
import type { Translate } from '../i18n/translate.ts';
import { storedRecord } from '../kit/localPref.ts';
import { serviceKey } from '../kit/serviceKey.ts';
import { reloadRecord, type ReloadRecord } from '../kit/sessionResume.ts';
import { onlineListSubject, readOnlineListSubject } from '../nav/places.ts';
import type { Store } from '../kit/store.ts';
import type { TrackActionsService } from '../track/trackActions.ts';
import type { MusicFailureCode, MusicStreamFailure } from '../server/musicProtocol.ts';
import {
  MUSIC_PLATFORMS,
  playsDirectly,
  type MusicPlatform,
  type MusicTrack,
} from '../server/musicObjects.ts';
import type { MusicStation } from '../server/musicPersonal.ts';
import { readOnlineAddress } from '../server/onlineAddress.ts';
import { MusicClientError } from './musicClient.ts';
import { platformName } from './musicPlatforms.ts';
import type { MusicStatusService } from './musicStatus.ts';
import { failureReasonKey, onlineFailuresAtom } from './onlineFailures.ts';
import { onlineKey, stationCoverUrl } from './onlineTracks.ts';
import { playbackAtom, playbackOrderAtom } from './playback.ts';
import { trackKeyOf, type PlaybackState } from './playbackContract.ts';
import { PREFERRED_PLATFORM } from './preferredPlatform.ts';
import type { OrderName } from './playbackOrder.ts';
import { playbackSourceAtom, type PlaybackSource, type RecordedSource } from './playbackSource.ts';
import { queueViewAtom, type QueueView } from './queue/queueState.ts';
import { upNextAtom } from './queue/upNext.ts';
import type { UpNextView } from './queue/upNextModel.ts';
import {
  createRadioReturn,
  readReturnPoint,
  type RadioReturnHost,
  type ReturnPoint,
} from './radioReturn.ts';
import {
  findSeed,
  stationOrder,
  stationPlatforms,
  type SeedSearch,
  type StationPlatforms,
  type StationSeed,
} from './radioSeed.ts';

/** 电台后面剩下的曲目少于这么多首时取下一批，数法见 `startOnlineRadio`。网易云一批 3 首，相当于缓冲两批 */
const AHEAD = 6;
/** 两次向平台取下一批至少隔这么久，毫秒 */
const GAP_MS = 2000;
/** 每开始播一首，最多取这么多批；凑不够就先放能放的，下一首开始后再取 */
const ROUND_LIMIT = 3;
/** 连续这么多批都没有能放的曲目时停止续取 */
const EMPTY_LIMIT = 3;
/** 这几种顺序从整张序列里随机挑，会挑回播过的曲目 */
const SHUFFLED: ReadonlySet<OrderName> = new Set([
  'random',
  'shuffle-tracks',
  'shuffle-albums',
  'shuffle-folders',
]);
/** 页面卸载时写下电台续到哪里，紧接着的那次重新载入读回 */
export const RADIO_RESUME_KEY = 'default-theme.radio-resume.v1';

/** 取下一批失败时提示里写得出原因的几种 */
const REASONS: readonly MusicFailureCode[] = [
  'timeout',
  'upstream-unavailable',
  'rate-limited',
  'authentication',
  'verification-required',
];

/** 平台编好的电台起播记的来源：主体是平台，私人 FM 以外的后面接「:电台 ID」，名字是电台名；单击回首页 */
export const radioSource = (
  platform: MusicPlatform,
  name: string,
  station?: string,
  artwork?: string | null,
): RecordedSource => ({
  kind: 'radio',
  subject: station ? `${platform}:${station}` : platform,
  name,
  ...(artwork ? { artwork } : {}),
});

/**
 * 种子电台记的来源：主体指向种子所在的专辑（没有专辑时是第一位艺人）并定位到种子，单击去那里；名字是种子的曲名，
 * 平台给这首歌的电台配了封面时一并记下。
 * 两样都没有时为 null
 */
function seedSource(seed: MusicTrack): RecordedSource | null {
  const album = seed.album?.ref;
  const artist = seed.artists[0];
  const list = album
    ? { kind: 'album' as const, ref: album, title: seed.album?.title ?? '' }
    : artist?.ref
      ? { kind: 'artist' as const, ref: artist.ref, title: artist.name }
      : null;
  const artwork = stationCoverUrl(seed.artwork);
  return (
    list && {
      kind: 'radio',
      subject: onlineListSubject({ ...list, focus: seed.ref.id }),
      name: seed.title,
      ...(artwork ? { artwork } : {}),
    }
  );
}

/** 来源是电台时它的平台与种子 ID；平台编好的电台种子为 null，`station` 是它的 ID，私人 FM 没有 ID */
function stationOf(source: PlaybackSource | null): {
  readonly platform: MusicPlatform;
  readonly seed: string | null;
  readonly station?: string;
} | null {
  if (source?.kind !== 'radio') return null;
  const [head, station] = source.subject.split(':', 2);
  const platform = MUSIC_PLATFORMS.find((item) => head === item);
  if (platform) return { platform, seed: null, ...(station ? { station } : {}) };
  const list = readOnlineListSubject(source.subject);
  return list?.focus ? { platform: list.ref.platform, seed: list.focus } : null;
}

/**
 * `failed`：电台的曲目都开始播过了，下一批还没取到。`none-playable`：连续几批都放不了。
 * `not-found`：只有一家平台可用，要开电台的那首在上面没找到。`no-similar`：各平台都没有能放的相似歌曲。
 * `start-failed`：开电台时取不到。
 * `restore-failed`：恢复原队列时起播失败。
 * `code` 在写不出原因时为 null
 */
export type RadioNotice =
  | {
      readonly kind: 'failed' | 'start-failed';
      readonly name: string;
      readonly platform: MusicPlatform;
      readonly code: MusicFailureCode | null;
    }
  | { readonly kind: 'none-playable' | 'no-similar'; readonly name: string }
  | { readonly kind: 'not-found'; readonly name: string; readonly platform: MusicPlatform }
  | { readonly kind: 'restore-failed' };

export function radioNoticeText(t: Translate, notice: RadioNotice): string {
  if (notice.kind === 'restore-failed') return t('home.radioReturnFailed');
  const station = notice.name;
  switch (notice.kind) {
    case 'none-playable':
      return t('home.radioNonePlayable', { station });
    case 'no-similar':
      return t('home.stationNoSimilar', { title: station });
    case 'not-found':
      return t('home.stationNotFound', {
        title: station,
        platform: platformName(t, notice.platform),
      });
    case 'failed':
    case 'start-failed': {
      const start = notice.kind === 'start-failed';
      if (!notice.code)
        return start
          ? t('home.stationFailedUnknown', { title: station })
          : t('home.radioMoreFailedUnknown', { station });
      const reason = t(failureReasonKey(notice.code), {
        platform: platformName(t, notice.platform),
      });
      return start
        ? t('home.stationFailed', { title: station, reason })
        : t('home.radioMoreFailed', { station, reason });
    }
  }
}

/** 在线曲目的起播与入队，由在线起播服务提供 */
export interface RadioPlayer {
  play(tracks: readonly MusicTrack[], index: number, source: RecordedSource): Promise<boolean>;
  /** 先放 `first`，`tracks` 接在后面；`first` 正在专用列表里播着时接着放 */
  playAfter(
    first: string | MusicTrack,
    tracks: readonly MusicTrack[],
    source: RecordedSource,
  ): Promise<boolean>;
  queue(tracks: readonly MusicTrack[], next: boolean): Promise<boolean>;
  path(track: MusicTrack): string | null;
}

export interface RadioHost extends RadioReturnHost {
  readonly queue: Pick<typeof fb.queue, 'insertNext' | 'getCount' | 'playNow' | 'get' | 'remove'>;
}

/** 电台续到哪里；各项的含义见 `startOnlineRadio` 里的同名状态 */
interface RadioProgress {
  readonly station: string;
  readonly added: readonly string[];
  readonly pending: readonly string[];
  readonly paths: readonly (readonly [string, string])[];
  readonly lined: readonly string[];
  readonly seeds: readonly string[];
  readonly used: readonly string[];
  readonly stopped: boolean;
  readonly back: ReturnPoint | null;
}

const stringsOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];

function readProgress(text: string | null): RadioProgress | null {
  const saved = storedRecord(text);
  if (typeof saved.station !== 'string') return null;
  const paths = (Array.isArray(saved.paths) ? saved.paths : []).flatMap((item: unknown) => {
    const [key, path] = stringsOf(item);
    return key !== undefined && path !== undefined ? [[key, path] as const] : [];
  });
  return {
    station: saved.station,
    added: stringsOf(saved.added),
    pending: stringsOf(saved.pending),
    paths,
    lined: stringsOf(saved.lined),
    seeds: stringsOf(saved.seeds),
    used: stringsOf(saved.used),
    stopped: saved.stopped === true,
    back: readReturnPoint(saved.back),
  };
}

export interface OnlineRadioDeps {
  /** `MusicClient` 的个人推荐只取电台与相似歌曲两类；搜索用来找媒体库曲目在平台上对应的那首 */
  readonly client: SeedSearch & {
    personal(
      input:
        | { readonly platform: MusicPlatform; readonly kind: 'radio'; readonly seed?: string }
        | { readonly platform: MusicPlatform; readonly kind: 'similar'; readonly seed: string },
    ): Promise<readonly MusicTrack[]>;
  };
  readonly player: RadioPlayer;
  readonly status: Pick<MusicStatusService, 'state'>;
  /** 恢复原队列时起播并记回原来的来源 */
  readonly actions: Pick<TrackActionsService, 'playWith'>;
  /** 两次取下一批的最短间隔，毫秒；不给时取 `GAP_MS` */
  readonly gapMs?: number;
  readonly host?: RadioHost;
  /** 重新载入页面时读回、卸载时写下续到哪里；不给时用 `sessionStorage` */
  readonly record?: ReloadRecord;
  /** 派发 `pagehide` 的窗口 */
  readonly target?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
}

export interface RadioSources {
  readonly source: Atom<PlaybackSource | null>;
  readonly state: Atom<Pick<PlaybackState, 'track' | 'state' | 'position' | 'canSeek'>>;
  readonly failures: Atom<readonly MusicStreamFailure[]>;
  readonly order: Atom<OrderName | null>;
  /** foobar2000 的插播队列 */
  readonly queue: Atom<Pick<QueueView, 'entries'>>;
  /** 播放列表里接下来的曲目；推算不出时 `list` 为 null */
  readonly upNext: Atom<Pick<UpNextView, 'list' | 'total' | 'sourceCount' | 'refreshing'>>;
}

/** 一首歌在平台上对应的那首与它的相似歌曲 */
export interface SimilarBatch {
  readonly found: MusicTrack;
  /** 平台给的全部，按平台的次序 */
  readonly tracks: readonly MusicTrack[];
  /** 其中账号能放的，不含 `found` 本身，至少一首 */
  readonly kept: readonly MusicTrack[];
}

export interface OnlineRadioService {
  /**
   * 从电台卡取到的这一批起播，之后自动续取。这个电台正在播放时不重新起播，答 true。
   * 这一批没有能放的曲目或起播失败时答 false
   */
  start(platform: MusicPlatform, name: string, tracks: readonly MusicTrack[]): Promise<boolean>;
  /** 播放平台编好的一个电台，之后自动续取；正在播放时不重新起播。取不到或没有能放的曲目时挂提示 */
  playStation(station: MusicStation): Promise<void>;
  /** 此刻能在哪家开种子电台 */
  readonly platforms: Atom<StationPlatforms>;
  /**
   * 以这首歌开电台：种子先放（正在播放时接着放），之后是相似歌曲，按离种子的远近换种子续取。
   * 平台按 `stationOrder` 的次序尝试，找不到这首或没有能放的相似歌曲时换下一家。各家都没有时挂提示，答 false；
   * 请求失败时不换平台，提示原因
   */
  createStation(seed: StationSeed): Promise<boolean>;
  /** 取这首歌的相似歌曲，平台的取法同 `createStation`。没取到时答写原因的提示，没有已登录的平台时为 null */
  similarTo(seed: StationSeed): Promise<SimilarBatch | RadioNotice | null>;
  /** 挂出提示 */
  notify(notice: RadioNotice): void;
  /** 种子电台之前的播放序列还留着，能回去 */
  readonly canReturn: Atom<boolean>;
  /** 回到开电台时在播的那一首与进度，电台随之结束。起播失败时挂提示、答 false，还能再回 */
  returnBack(): Promise<boolean>;
  readonly notice: Atom<RadioNotice | null>;
  dismissNotice(): void;
  dispose(): void;
}

/**
 * 电台：来源是电台时，后面剩下的曲目少于 `AHEAD` 首就向平台取下一批，追加到播放序列末尾。
 * 剩下的是电台自己追加、还没开始播的曲目，用户加进序列的与音频路由打不开的不计入。顺序播放时，跳过去的曲目不会
 * 再播到，因此不超过当前这首后面的首数；随机类顺序仍会挑到它们，照数计入
 * 页面重新载入后按上一页写下的记录接着续取。没有记录时（foobar2000 重启、页面崩溃），私人 FM 一类从零数起，
 * 会再追加到 `AHEAD` 首；种子电台不再续取。别处起播换掉来源后电台随之结束
 *
 * 取下一批失败时等下一首开始再取，只有后面没有曲目了才提示。追加前去掉本轮取到过的与账号放不了的曲目；
 * 连续 `EMPTY_LIMIT` 批都没有能放的，停止续取并提示
 *
 * 随机与 Shuffle 系列顺序会从整张序列里挑回播过的曲目：这时让插播队列里始终有一首电台还没播的曲目，宿主在各种顺序下
 * 都先取插播队列。电台结束或顺序换回来时，删掉电台放进插播队列的曲目，免得新起播之后先播它。每取一批记一条运行日志
 *
 * 种子电台起播前把原来的播放序列留一份副本（`createRadioReturn`），电台结束时删掉；私人 FM 一类不留
 */
export function startOnlineRadio(
  store: Store,
  deps: OnlineRadioDeps,
  sources: RadioSources = {
    source: playbackSourceAtom,
    state: playbackAtom,
    failures: onlineFailuresAtom,
    order: playbackOrderAtom,
    queue: queueViewAtom,
    upNext: upNextAtom,
  },
): OnlineRadioService {
  const gapMs = deps.gapMs ?? GAP_MS;
  const record = deps.record ?? reloadRecord(RADIO_RESUME_KEY);
  const target = deps.target ?? window;
  /** 上一页续到哪里；播放来源从存档读回之后才用得上，之前留着 */
  let saved = readProgress(record.take());
  const host = deps.host ?? fb;
  const noticeAtom = atom<RadioNotice | null>(null);
  const platformsAtom = atom((get) => stationPlatforms(get(deps.status.state)));
  const back = createRadioReturn(store, {
    host,
    actions: deps.actions,
    source: sources.source,
    state: sources.state,
    upNext: sources.upNext,
    kept: saved?.back,
  });
  let disposed = false;
  let busy = false;
  /** 来源已经记成电台；之后换成别的来源才算电台结束 */
  let live = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** 正在续取的电台，即来源的主体。页面重新载入后从存下的来源认出电台，接着续取 */
  let station: string | null = null;
  /** 本轮取到过的曲目，含没追加的 */
  let added = new Set<string>();
  /** 电台追加了、还没开始播的曲目 */
  let pending = new Set<string>();
  /** 电台追加过的曲目交给 fb2k 的占位地址，按曲目认 */
  let paths = new Map<string, string>();
  /** 放进过插播队列的电台曲目；同一首只放一次，插播队列与换曲的通知谁先到都不会重放 */
  let lined = new Set<string>();
  let lining = false;
  let unqueuing = false;
  /**
   * 起播之后电台的曲目开始播过了。起播的那一首换曲事件可能晚于来源记下，在那之前不往插播队列里放，
   * 免得把正要开始的那首又排一遍；也不取下一批，宿主此时报不出正在播放的列表，追加的曲目会落进插播队列。
   * 种子电台先放种子，不等。页面重新载入后接着续取时没有这个问题
   */
  let settled = true;
  let empties = 0;
  let stopped = false;
  let lastAt = -Infinity;
  /** 点过几次平台编好的电台，曲目晚到的那次据此作废 */
  let asked = 0;
  /** 这一首开始播以来取了几批 */
  let round = { track: '', count: 0 };
  /** 种子电台接下来按哪几首取相似歌曲，离种子近的在前：先是种子取到的，再是它们取到的 */
  let seeds: string[] = [];
  /** 当过种子的曲目 */
  let used = new Set<string>();

  function follow(
    subject: string,
    next: readonly string[],
    tracks: readonly MusicTrack[] = [],
    kept = tracks,
  ) {
    station = subject;
    seeds = [...next];
    used = new Set();
    added = new Set(tracks.map((track) => onlineKey(track.ref)));
    pending = new Set();
    paths = new Map();
    lined = new Set();
    remember(kept);
    settled = kept.length === 0;
    empties = 0;
    stopped = false;
    round = { track: '', count: 0 };
  }

  /** 接着上一页续到的地方 */
  function adopt(from: RadioProgress) {
    follow(from.station, from.seeds);
    used = new Set(from.used);
    added = new Set(from.added);
    pending = new Set(from.pending);
    paths = new Map(from.paths);
    lined = new Set(from.lined);
    stopped = from.stopped;
  }

  const progress = (): RadioProgress | null =>
    live && station !== null
      ? {
          station,
          added: [...added],
          pending: [...pending],
          paths: [...paths],
          lined: [...lined],
          seeds,
          used: [...used],
          stopped,
          back: back.point(),
        }
      : null;
  const save = () => {
    // 播放来源还没读回就又卸载时，上一页的记录原样留下
    const kept = saved ?? progress();
    if (kept) record.put(JSON.stringify(kept));
  };
  target.addEventListener('pagehide', save);

  function remember(tracks: readonly MusicTrack[]) {
    for (const track of tracks) {
      const key = onlineKey(track.ref);
      pending.add(key);
      const path = deps.player.path(track);
      if (path) paths.set(key, path);
    }
  }

  function remaining(): number {
    const { list, total, refreshing } = store.get(sources.upNext);
    return list && !refreshing ? Math.min(pending.size, total) : pending.size;
  }

  const radioPaths = () => new Set(paths.values());
  /** 插播队列里有电台放进去的曲目 */
  function ownQueued(): boolean {
    const own = radioPaths();
    return store.get(sources.queue).entries.some((entry) => own.has(entry.track.path));
  }

  /** 随机类顺序下，插播队列里没有电台的曲目时，放进电台还没播的第一首 */
  async function lineUp(): Promise<void> {
    if (lining || !settled || !SHUFFLED.has(store.get(sources.order) ?? 'default') || ownQueued())
      return;
    const key = [...pending].find((item) => !lined.has(item) && paths.has(item));
    const path = key && paths.get(key);
    if (!key || !path) return;
    lined.add(key);
    lining = true;
    try {
      if (!(await enqueuePaths(host, [path], 'last'))) log.warn('backend', 'radio.lineUpFailed');
    } finally {
      lining = false;
    }
  }

  /** 删掉电台放进插播队列的曲目；只认按路径入队、地址是电台追加过的那几条 */
  async function unqueue(): Promise<void> {
    if (unqueuing || !ownQueued()) return;
    unqueuing = true;
    const own = radioPaths();
    try {
      await serializeQueue(async () => {
        const read = await settle(() => host.queue.get());
        if (read?.success !== true) return;
        const indices = read.items
          .filter((item) => item.playlist === null && own.has(item.path))
          .map((item) => item.queueIndex);
        if (indices.length) await settle(() => host.queue.remove(indices, read.contentVersion));
      });
      // 删掉的那首还在序列里没播，顺序再换成随机时可以重放
      lined = new Set();
    } finally {
      unqueuing = false;
    }
  }

  /** 补全开着时都留下，由补全去取；关着时去掉账号取不到地址的会员曲、数字专辑与无版权曲目 */
  function playable(track: MusicTrack): boolean {
    if (playsDirectly(track)) return true;
    const read = store.get(deps.status.state);
    return read.status === 'ready' && read.music.unblock;
  }

  async function check(): Promise<void> {
    if (disposed || busy) return;
    const source = store.get(sources.source);
    const current = stationOf(source);
    if (!current || source?.kind !== 'radio') {
      // 起播到来源记成电台之间也会走到这里，那时不删刚留的副本，也留着这一批的记录
      if (live || (source && saved)) {
        void back.drop();
        station = null;
      }
      if (source) saved = null;
      live = false;
      void unqueue();
      return;
    }
    live = true;
    const { platform } = current;
    if (source.subject !== station) {
      if (saved?.station === source.subject) adopt(saved);
      else {
        follow(source.subject, []);
        // 种子的次序与取过的曲目只在记录里，从头按种子取会把同一批再追加一遍
        stopped = current.seed !== null;
      }
    }
    saved = null;
    if (SHUFFLED.has(store.get(sources.order) ?? 'default')) void lineUp();
    else void unqueue();
    if (stopped || (!settled && current.seed === null) || remaining() >= AHEAD) return;
    // 停止播放时不取，再播放时接着取
    const playing = trackKeyOf(store.get(sources.state).track);
    if (!playing) return;
    if (playing !== round.track) round = { track: playing, count: 0 };
    if (round.count >= ROUND_LIMIT) return;
    const wait = lastAt + gapMs - Date.now();
    if (wait > 0) {
      timer ??= setTimeout(() => {
        timer = undefined;
        void check();
      }, wait);
      return;
    }
    busy = true;
    round.count += 1;
    lastAt = Date.now();
    let again = false;
    /** 取的途中换了电台或来源：这一批作废，免得追加进新的播放序列，再查一次收尾 */
    const moved = () => {
      const now = store.get(sources.source);
      return station !== source.subject || now?.kind !== 'radio' || now.subject !== source.subject;
    };
    // 种子电台的种子用完了时这一批算空的
    const seed = current.seed === null ? null : seeds.shift();
    try {
      const tracks =
        seed === null
          ? await deps.client.personal({
              platform,
              kind: 'radio',
              ...(current.station ? { seed: current.station } : {}),
            })
          : seed === undefined
            ? []
            : await deps.client.personal({ platform, kind: 'similar', seed });
      if (disposed) return;
      if (moved()) {
        again = true;
        return;
      }
      if (seed) {
        used.add(seed);
        for (const { ref } of tracks)
          if (!used.has(ref.id) && !seeds.includes(ref.id)) seeds.push(ref.id);
      }
      const fresh = tracks.filter((track) => !added.has(onlineKey(track.ref)) && playable(track));
      for (const track of tracks) added.add(onlineKey(track.ref));
      log.info('backend', 'radio.batch', { platform, got: tracks.length, kept: fresh.length });
      if (!fresh.length) {
        empties += 1;
        stopped = empties >= EMPTY_LIMIT;
        if (stopped) {
          log.warn('backend', 'radio.stopped', { platform, empties });
          store.set(noticeAtom, { kind: 'none-playable', name: source.name });
        }
        again = !stopped;
        return;
      }
      empties = 0;
      if (await deps.player.queue(fresh, false)) {
        remember(fresh);
        again = true;
      } else {
        log.warn('backend', 'radio.appendFailed', { platform });
        round.count = ROUND_LIMIT;
      }
    } catch (error) {
      if (disposed) return;
      if (moved()) {
        again = true;
        return;
      }
      // 没取到的种子下次再用
      if (seed) seeds.unshift(seed);
      round.count = ROUND_LIMIT;
      const code = error instanceof MusicClientError ? error.code : 'unknown';
      log.warn('backend', 'radio.failed', { platform, code });
      if (!remaining()) {
        store.set(noticeAtom, {
          kind: 'failed',
          name: source.name,
          platform,
          code: REASONS.find((reason) => reason === code) ?? null,
        });
      }
    } finally {
      busy = false;
      if (again) void check();
    }
  }

  const offs = [
    store.sub(sources.source, () => void check()),
    store.sub(sources.state, () => {
      const ref = readOnlineAddress(store.get(sources.state).track?.path ?? '')?.ref;
      if (ref && pending.delete(onlineKey(ref))) settled = true;
      void check();
    }),
    store.sub(sources.failures, () => {
      for (const failure of store.get(sources.failures)) pending.delete(onlineKey(failure.ref));
      void check();
    }),
    store.sub(sources.order, () => void check()),
    store.sub(sources.queue, () => void check()),
    store.sub(sources.upNext, () => void check()),
  ];

  const isPlaying = (source: RecordedSource) => {
    const current = store.get(sources.source);
    return (
      current?.kind === source.kind &&
      current.subject === source.subject &&
      store.get(sources.state).state === 'playing'
    );
  };

  /** 从这一批起播一个平台编好的电台；它正在播放时不重新起播。没有能放的曲目或起播失败时答 false */
  async function begin(source: RecordedSource, tracks: readonly MusicTrack[]): Promise<boolean> {
    if (isPlaying(source)) return true;
    const kept = tracks.filter(playable);
    if (!kept.length) return false;
    await unqueue();
    follow(source.subject, [], tracks, kept);
    store.set(noticeAtom, null);
    const played = await deps.player.play(kept, 0, source);
    // 平台编好的电台不提供回去：从种子电台换过来时，那份副本随种子电台结束
    if (played) await back.drop();
    return played;
  }

  async function similarTo(seed: StationSeed): Promise<SimilarBatch | RadioNotice | null> {
    const { ready } = store.get(platformsAtom);
    const order = stationOrder(ready, seed, store.get(PREFERRED_PLATFORM.atom));
    let missed: RadioNotice | null = null;
    for (const platform of order) {
      try {
        const found = await findSeed(deps.client, platform, seed);
        if (!found) {
          missed =
            order.length === 1
              ? { kind: 'not-found', name: seed.title, platform }
              : { kind: 'no-similar', name: seed.title };
          continue;
        }
        const { id } = found.ref;
        const tracks = await deps.client.personal({ platform, kind: 'similar', seed: id });
        const own = onlineKey(found.ref);
        const kept = tracks.filter((track) => onlineKey(track.ref) !== own && playable(track));
        if (kept.length && seedSource(found)) return { found, tracks, kept };
        missed = { kind: 'no-similar', name: seed.title };
      } catch (error) {
        const code = error instanceof MusicClientError ? error.code : 'unknown';
        log.warn('backend', 'radio.startFailed', { platform, code });
        return {
          kind: 'start-failed',
          name: seed.title,
          platform,
          code: REASONS.find((reason) => reason === code) ?? null,
        };
      }
    }
    return missed;
  }

  return {
    start: (platform, name, tracks) => begin(radioSource(platform, name), tracks),
    async playStation({ ref: { platform, id }, title: name, artwork }) {
      const source = radioSource(platform, name, id, artwork);
      if (isPlaying(source)) return;
      const mine = (asked += 1);
      const before = store.get(sources.source);
      /** 等曲目期间又点了别的电台，或别处已经起播 */
      const stale = () => disposed || mine !== asked || store.get(sources.source) !== before;
      try {
        const tracks = await deps.client.personal({ platform, kind: 'radio', seed: id });
        if (stale()) return;
        // 起播时「接下来」还是上一张列表的，隔开一段再数，免得多取一批
        lastAt = Date.now();
        if (!tracks.some(playable)) store.set(noticeAtom, { kind: 'none-playable', name });
        else if (!(await begin(source, tracks)))
          store.set(noticeAtom, { kind: 'failed', name, platform, code: null });
      } catch (error) {
        if (stale()) return;
        const code = error instanceof MusicClientError ? error.code : 'unknown';
        log.warn('backend', 'radio.startFailed', { platform, code });
        store.set(noticeAtom, {
          kind: 'failed',
          name,
          platform,
          code: REASONS.find((reason) => reason === code) ?? null,
        });
      }
    },
    platforms: platformsAtom,
    async createStation(seed) {
      const batch = await similarTo(seed);
      if (!batch || 'kind' in batch) {
        if (batch) store.set(noticeAtom, batch);
        return false;
      }
      const { found, tracks, kept } = batch;
      const source = seedSource(found);
      if (!source) return false;
      // 起播时「接下来」还是上一张列表的，隔开一段再数，免得多取一批
      lastAt = Date.now();
      await unqueue();
      const had = store.get(back.available);
      await back.save();
      const next = tracks.map((track) => track.ref.id).filter((id) => id !== found.ref.id);
      follow(source.subject, next, [found, ...tracks], kept);
      used.add(found.ref.id);
      store.set(noticeAtom, null);
      const played = await deps.player.playAfter(seed.path ?? found, kept, source);
      if (!played && !had) await back.drop();
      return played;
    },
    similarTo,
    notify(notice) {
      if (!disposed) store.set(noticeAtom, notice);
    },
    canReturn: back.available,
    async returnBack() {
      const played = await back.back();
      if (!played && store.get(back.available)) store.set(noticeAtom, { kind: 'restore-failed' });
      return played;
    },
    notice: noticeAtom,
    dismissNotice() {
      store.set(noticeAtom, null);
    },
    dispose() {
      disposed = true;
      clearTimeout(timer);
      target.removeEventListener('pagehide', save);
      for (const off of offs) off();
    },
  };
}

export const onlineRadioKey = serviceKey<OnlineRadioService>('onlineRadio');
