import type { Track } from 'foo-webview-sdk';
import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { log } from '../diagnostics/eventLog.ts';
import { defineLocalPref, storedRecord } from '../kit/localPref.ts';
import { serviceKey } from '../kit/serviceKey.ts';
import type { Store } from '../kit/store.ts';
import { readOnlineListSubject } from '../nav/places.ts';
import {
  isMvTrack,
  MUSIC_PLATFORMS,
  type MusicPlatform,
  type MusicRef,
} from '../server/musicObjects.ts';
import type { MusicPlayOrigin } from '../server/musicPlayReport.ts';
import { statusSource } from '../server/musicProtocol.ts';
import { sourceOfTrack } from './autoplayTail.ts';
import { MusicClientError, type MusicClient } from './musicClient.ts';
import type { MusicStatusService } from './musicStatus.ts';
import type { OnlineFailuresService } from './onlineFailures.ts';
import {
  onlineInfoOf,
  onlineKey,
  onlineKeyAt,
  onlineRefOf,
  onlineTracksAtom,
} from './onlineTracks.ts';
import { playbackAtom } from './playback.ts';
import type { PlaybackSource } from './playbackSource.ts';

/** 打开了播放记录同步的平台，没列的不上报 */
const REPORTING = defineLocalPref<readonly MusicPlatform[]>({
  key: 'default-theme.play-report.v1',
  fallback: [],
  parse: (raw) => {
    const { on } = storedRecord(raw);
    return Array.isArray(on)
      ? MUSIC_PLATFORMS.filter((platform) => on.includes(platform))
      : undefined;
  },
  format: (on) => JSON.stringify({ on }),
});

export interface PlayReportsService {
  /** 这个平台的开关，不看登录与能力 */
  enabled(platform: MusicPlatform): Atom<boolean>;
  setEnabled(platform: MusicPlatform, on: boolean): void;
  dispose(): void;
}

/** 短曲目在结尾才计入播放，计数可能晚于换曲到达。结束后这么久内到的计数仍算上一首，毫秒 */
const LATE_COUNT_MS = 2000;

/** 一首在线曲目的一次播放。收听时长按播放中经过的时间累计：窗口都隐藏时宿主不报进度，不能按进度算 */
interface Play {
  readonly path: string;
  readonly ref: MusicRef;
  readonly startedAt: number;
  /** 宿主报的时长，毫秒 */
  readonly durationMs: number;
  listenedMs: number;
  /** 这一段开始播放的时刻，暂停中为 null */
  since: number | null;
  /** 宿主计入这次播放后才有 */
  counted: {
    readonly origin: MusicPlayOrigin | undefined;
    /** 核对它是否真的起播过：打不开的曲目由静音代替 */
    readonly heard: ReturnType<OnlineFailuresService['checkListen']>;
  } | null;
}

function originOf(
  source: PlaybackSource | null,
  platform: MusicPlatform,
): MusicPlayOrigin | undefined {
  if (source?.kind !== 'onlineAlbum' && source?.kind !== 'onlinePlaylist') return undefined;
  const list = readOnlineListSubject(source.subject);
  return list?.ref.platform === platform && (list.kind === 'album' || list.kind === 'playlist')
    ? { kind: list.kind, id: list.ref.id }
    : undefined;
}

/**
 * 把在线曲目的播放计入所属平台的账号。宿主计为一次播放（`playback:itemPlayed`）的才上报，等这首结束时提交，
 * 以便带上实际收听的时长。只报打开了同步、登录着并且来源包支持上报的平台，MV 不报。
 * 提交失败时记进运行日志，不重试
 */
export function startPlayReports(
  store: Store,
  deps: {
    readonly client: Pick<MusicClient, 'reportPlay'>;
    readonly status: Pick<MusicStatusService, 'state'>;
    readonly failures: Pick<OnlineFailuresService, 'checkListen'>;
  },
  host: Pick<typeof fb, 'on'> = fb,
  now: () => number = Date.now,
): PlayReportsService {
  REPORTING.load(store);
  const switches = new Map<MusicPlatform, Atom<boolean>>();
  const lifetime = new AbortController();
  let play: Play | null = null;
  /** 刚结束、还没等到计数的一首 */
  let late: { readonly play: Play; readonly endedAt: number } | null = null;

  function wanted(platform: MusicPlatform): boolean {
    const read = store.get(deps.status.state);
    const source = read.status === 'ready' ? statusSource(read.music, platform) : undefined;
    return (
      store.get(REPORTING.atom).includes(platform) &&
      !!source?.account &&
      source.capabilities.playReports === true
    );
  }

  function pause(): void {
    if (!play || play.since === null) return;
    play.listenedMs += Math.max(0, now() - play.since);
    play.since = null;
  }

  function resume(): void {
    if (play) play.since ??= now();
  }

  async function submit(ended: Play): Promise<void> {
    const { counted, path, ref, startedAt } = ended;
    if (!counted || !wanted(ref.platform)) return;
    const { heard, origin } = counted;
    if (!(typeof heard === 'boolean' ? heard : await heard().catch(() => false))) return;
    const known = onlineInfoOf(path, store.get(onlineTracksAtom))?.durationMs;
    const durationMs = Math.round(known ?? ended.durationMs);
    const listenedMs = Math.min(Math.round(ended.listenedMs), durationMs || Infinity);
    if (listenedMs <= 0 || lifetime.signal.aborted) return;
    try {
      await deps.client.reportPlay(
        { ref, startedAt, listenedMs, durationMs, ...(origin ? { origin } : {}) },
        { signal: lifetime.signal },
      );
    } catch (error) {
      if (lifetime.signal.aborted) return;
      log.warn('media', 'play.report.failed', {
        platform: ref.platform,
        code: error instanceof MusicClientError ? error.code : 'unknown',
      });
    }
  }

  function finish(): void {
    pause();
    const ended = play;
    play = null;
    if (ended?.counted) void submit(ended);
    else if (ended) late = { play: ended, endedAt: now() };
  }

  function start(track: Track): void {
    const ref = onlineRefOf(track.path);
    if (!ref || isMvTrack(ref)) return;
    const at = now();
    play = {
      path: track.path,
      ref,
      startedAt: at,
      durationMs: track.duration * 1000,
      listenedMs: 0,
      since: at,
      counted: null,
    };
  }

  function count(track: Track): void {
    const key = onlineKeyAt(track.path);
    const at = now();
    const ended = late && at - late.endedAt <= LATE_COUNT_MS ? late.play : null;
    late = null;
    const target = [ended, play].find((item) => item && onlineKey(item.ref) === key);
    if (!target || target.counted) return;
    target.counted = {
      origin: originOf(sourceOfTrack(store, track), target.ref.platform),
      heard: deps.failures.checkListen(target.ref, at),
    };
    if (target === ended) void submit(ended);
  }

  /** 换音质一类的原位重开：宿主会重报停止与换曲，仍是同一次播放 */
  const reopening = () => store.get(playbackAtom).resuming;

  const offs = [
    host.on('playback:trackChanged', (track) => {
      if (play && reopening() && onlineKeyAt(track.path) === onlineKey(play.ref)) {
        resume();
        return;
      }
      finish();
      start(track);
    }),
    host.on('playback:starting', () => (reopening() ? pause() : finish())),
    host.on('playback:stopped', () => (reopening() ? pause() : finish())),
    host.on('playback:paused', ({ paused }) => (paused ? pause() : resume())),
    host.on('playback:itemPlayed', count),
  ];

  return {
    enabled(platform) {
      let found = switches.get(platform);
      if (!found) {
        found = atom((get) => get(REPORTING.atom).includes(platform));
        switches.set(platform, found);
      }
      return found;
    },
    setEnabled(platform, on) {
      const others = store.get(REPORTING.atom).filter((item) => item !== platform);
      REPORTING.set(store, on ? [...others, platform] : others);
    },
    dispose() {
      lifetime.abort();
      play = null;
      late = null;
      for (const off of offs) off();
    },
  };
}

export const playReportsKey = serviceKey<PlayReportsService>('playReports');
