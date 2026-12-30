import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { hostCommand, settle } from '../host/hostCall.ts';
import type { MessageKey } from '../i18n/en.ts';
import type { Translate } from '../i18n/translate.ts';
import { serviceKey } from '../kit/serviceKey.ts';
import type { Store } from '../kit/store.ts';
import {
  MUSIC_FAILURE_LIMIT,
  type MusicFailureCode,
  type MusicStreamFailure,
  type MusicStreamFailures,
} from '../server/musicProtocol.ts';
import type { MusicRef } from '../server/musicObjects.ts';
import { createFailedStarts } from './failedStarts.ts';
import type { MusicClient } from './musicClient.ts';
import { platformName } from './musicPlatforms.ts';
import { isSilentOpen } from '../server/onlineAddress.ts';
import { onlineRefusedAtom } from './onlineLaunch.ts';
import { onlineKey, onlineRefOf } from './onlineTracks.ts';
import { playbackAtom, playingOnlineKeyAtom } from './playback.ts';
import { skipIntentAtom } from './skipIntent.ts';

const failuresAtom = atom<readonly MusicStreamFailure[]>([]);

const REASONS: Partial<Record<MusicFailureCode, MessageKey>> = {
  'membership-required': 'online.reason.membership',
  'track-missing': 'online.reason.missing',
  unplayable: 'online.reason.unplayable',
  timeout: 'online.reason.timeout',
  'upstream-unavailable': 'online.reason.upstream',
  'rate-limited': 'online.reason.rateLimited',
  'license-refused': 'online.reason.license',
  authentication: 'online.reason.login',
  'unblock-missing': 'online.reason.unblockMissing',
  'verification-required': 'online.reason.verification',
  'not-configured': 'online.reason.notConfigured',
  'invalid-config': 'online.reason.invalidConfig',
  'catalog-unavailable': 'online.reason.catalog',
};

/** 音频路由打开失败的原因怎么写；跳过提示与关于页的服务状态共用。没列的写成笼统的「无法播放」 */
export function failureReasonKey(code: MusicFailureCode): MessageKey {
  return REASONS[code] ?? 'online.reason.other';
}

/** 一次打开失败写给用户看的原因：超时、连不上、限流、会员、登录与安全验证这几条带上失败的那首所在的平台 */
export function failureReason(
  t: Translate,
  failure: Pick<MusicStreamFailure, 'code' | 'ref'>,
): string {
  return t(failureReasonKey(failure.code), { platform: platformName(t, failure.ref.platform) });
}

/**
 * 页面载入以来音频路由打开在线曲目的失败，从旧到新，最多留 `MUSIC_FAILURE_LIMIT` 条。入队时 fb2k 也会打开
 * 地址，有记录不代表这首已被跳过，按曲目对照换曲由界面判断
 */
export const onlineFailuresAtom: Atom<readonly MusicStreamFailure[]> = atom((get) =>
  get(failuresAtom),
);

interface SkipNotice extends MusicStreamFailure {
  readonly stopped?: boolean;
}

const skipAtom = atom<SkipNotice | null>(null);

/** 最近一次被 fb2k 跳过的在线曲目与原因，提示关掉后为 null */
export const onlineSkipAtom: Atom<SkipNotice | null> = atom((get) => get(skipAtom));

const unblockedAtom = atom<ReadonlySet<string>>(new Set<string>());

/** 音频路由最近一次打开时取到第三方补全地址的在线曲目（`onlineKey`） */
export const onlineUnblockedAtom: Atom<ReadonlySet<string>> = atom((get) => get(unblockedAtom));

const localAtom = atom<ReadonlySet<string>>(new Set<string>());

/** 音频路由最近一次打开时读的是已下载文件的在线曲目（`onlineKey`） */
export const onlineLocalAtom: Atom<ReadonlySet<string>> = atom((get) => get(localAtom));

/**
 * 问到之前多久内的失败算刚被跳过，毫秒。fb2k 约 1 秒后跳过取不到地址的一项，跳过引出的事件随即来问
 * ponytail: 按时间窗猜，入队时打开失败、又恰在这几秒里换曲的会被误报；SDK 有「哪一项打不开」的事件后改用它
 */
const SKIP_WINDOW_MS = 5000;

/**
 * 失败发生时那首正是「正在播」的：fb2k 打开失败时要等失败返回才报它换了曲，下一首又要等它自己打开完才报，
 * 间隔常有十几秒（后端等上游超时）。所以这样的失败先记着，等下一次换曲事件里「正在播」的换成别的在线曲目，
 * 才认定它被跳过；超过这个时长、或中途停了播放的不算
 */
const PENDING_WINDOW_MS = 30_000;

// fb2k 跳过打不开的一项时会引出这几个事件；没有专门报「哪一项打不开」的事件
const EVENTS = ['playback:starting', 'playback:trackChanged', 'playback:stopped'] as const;

/** 仅当前两首已匹配失败、第三首仍停在起点时补读，单位毫秒 */
const FOLLOW_UP_MS = [40, 200, 700];

/** 宿主通常每 100 毫秒报告一次进度。整段连续失败只等一次，避免频繁换曲不断推后停止 */
const PROGRESS_WAIT_MS = 150;
/** 宿主计数与本机路由记下失败之间允许的时差，毫秒 */
const COUNT_LAG_MS = 100;

export interface OnlineFailuresService {
  /** 收到计数时固定已知的结果。还没法确定的，等后端连上再核对 */
  checkListen(ref: MusicRef, at: number): boolean | (() => Promise<boolean>);
  /** 关掉跳过提示 */
  dismissSkip(): void;
  dispose(): void;
}

/**
 * 换曲、停止或核对收听计数时读取失败，只有连续起播失败时短暂补读。序号从页面载入时刻算起，
 * 后端重启后仍能接着读。请求期间来了新事件，答完再问一次
 */
export function startOnlineFailures(
  store: Store,
  client: Pick<MusicClient, 'failures'>,
  host: { on: typeof fb.on; player: Pick<typeof fb.player, 'getPosition' | 'stop'> } = fb,
  playing: Atom<string | null> = playingOnlineKeyAtom,
): OnlineFailuresService {
  store.set(failuresAtom, []);
  store.set(skipAtom, null);
  store.set(unblockedAtom, new Set<string>());
  store.set(localAtom, new Set<string>());
  const lifetime = new AbortController();
  let latest = Date.now();
  const starts = createFailedStarts();
  let running: Promise<void> | null = null;
  let queriedAt = 0;
  let recovered = false;
  let announce = false;
  let observing: ReturnType<typeof setTimeout> | undefined;
  let observed = false;
  let verifying: number | null = null;
  let transitioning = false;
  let followUp: ReturnType<typeof setTimeout> | undefined;
  let pass = 0;
  let stopping = false;
  let generation = 0;
  let settledStop = false;
  let again = false;
  let pending: MusicStreamFailure | null = null;
  /** 正在放的是代替打不开的曲目的静音：它有进度，但不算起播成功 */
  const silentAtom = atom(false);

  function invalidate(): void {
    generation++;
    verifying = null;
    clearTimeout(followUp);
    followUp = undefined;
    pass = 0;
  }

  function reset(): void {
    invalidate();
    clearTimeout(observing);
    observing = undefined;
    observed = false;
    starts.reset();
    settledStop = false;
  }

  function candidate() {
    const state = store.get(playbackAtom);
    if (
      transitioning ||
      stopping ||
      settledStop ||
      state.state !== 'playing' ||
      (state.position > 0 && !store.get(silentAtom)) ||
      state.resuming ||
      lifetime.signal.aborted
    )
      return null;
    return starts.consecutive(store.get(playing), store.get(failuresAtom));
  }

  function preventRunaway(): void {
    const failure = candidate();
    if (failure === 'waiting') {
      const delay = FOLLOW_UP_MS[pass];
      if (!followUp && delay !== undefined) {
        pass++;
        followUp = setTimeout(() => {
          followUp = undefined;
          void poll();
        }, delay);
      }
      return;
    }
    if (!failure || verifying === failure.seq) return;
    clearTimeout(followUp);
    followUp = undefined;
    // 同一首入队探测失败后仍可能正常起播。等第一拍进度再核对当时仍在播放的曲目
    if (!observed) {
      observing ??= setTimeout(() => {
        observing = undefined;
        observed = true;
        preventRunaway();
      }, PROGRESS_WAIT_MS);
      return;
    }
    const mine = generation;
    verifying = failure.seq;
    // 后端答复期间宿主可能已经换曲。停止前核对宿主的实际位置，无法确认就让新曲目继续
    void settle(() => host.player.getPosition()).then(async (position) => {
      if (mine !== generation || lifetime.signal.aborted || verifying !== failure.seq) return;
      verifying = null;
      const current = candidate();
      if (!current || current === 'waiting' || current.seq !== failure.seq) return;
      if (!position || position.success === false) return;
      const ref = onlineRefOf(position.path);
      if (
        !ref ||
        onlineKey(ref) !== onlineKey(failure.ref) ||
        (position.position > 0 && !store.get(silentAtom))
      ) {
        reset();
        return;
      }
      stopping = true;
      const repeated = starts.repeated();
      starts.reset();
      pending = null;
      const ok = await hostCommand(() => host.player.stop());
      stopping = false;
      if (!ok || lifetime.signal.aborted || mine !== generation) return;
      settledStop = true;
      if (repeated) store.set(onlineRefusedAtom, failure);
      else store.set(skipAtom, { ...failure, stopped: true });
    });
  }

  function noteSources(sources: MusicStreamFailures['sources']): void {
    if (!sources.length) return;
    const unblocked = new Set(store.get(unblockedAtom));
    const local = new Set(store.get(localAtom));
    for (const item of sources) {
      const key = onlineKey(item.ref);
      if (item.unblocked) unblocked.add(key);
      else unblocked.delete(key);
      if (item.local) local.add(key);
      else local.delete(key);
    }
    store.set(unblockedAtom, unblocked);
    store.set(localAtom, local);
  }

  /**
   * 页面载入时已在播放的一首，打开它的记录早于载入时刻，另问一次。那之前的失败与这次播放无关，不取。
   * 换曲时「正在播」先变、事件随后到，等一拍让 `poll` 去问
   */
  async function recover(): Promise<void> {
    await Promise.resolve();
    if (recovered || store.get(playing) === null) return;
    recovered = true;
    const answer = await client.failures(0, { signal: lifetime.signal }).catch(() => null);
    if (answer && !queriedAt && !lifetime.signal.aborted) noteSources(answer.sources);
  }

  function poll(playbackEvent = false): Promise<void> {
    recovered = true;
    announce ||= playbackEvent;
    if (running) {
      again = true;
      return running;
    }
    running = drain();
    return running;
  }

  async function drain(): Promise<void> {
    try {
      do {
        again = false;
        const requested = Date.now();
        const report = announce;
        announce = false;
        const answer = await client
          .failures(latest, { signal: lifetime.signal, timeoutMs: 2000 })
          .catch(() => null);
        if (!answer || lifetime.signal.aborted) continue;
        queriedAt = requested;
        latest = Math.max(latest, answer.latest);
        noteSources(answer.sources);
        const current = store.get(playing);
        const now = Date.now();
        // 单独核对收听计数时，不能把后台入队失败报成跳过
        const notify = report || announce;
        if (notify && pending && !stopping && !settledStop) {
          if (now - pending.at > PENDING_WINDOW_MS) pending = null;
          else if (current !== null && current !== onlineKey(pending.ref)) {
            store.set(skipAtom, pending);
            pending = null;
          }
        }
        if (!answer.items.length) {
          preventRunaway();
          continue;
        }
        store.set(
          failuresAtom,
          [...store.get(failuresAtom), ...answer.items].slice(-MUSIC_FAILURE_LIMIT),
        );
        preventRunaway();
        if (!notify || stopping || settledStop) continue;
        const recent = [...answer.items]
          .reverse()
          .filter((item) => now - item.at <= SKIP_WINDOW_MS);
        // 正在播的那首现在不算被跳过：它的失败是别处（入队读信息之类）打开时记下的，或是 fb2k 刚报了它却还没换走
        const skipped = recent.find((item) => onlineKey(item.ref) !== current);
        if (skipped) {
          store.set(skipAtom, skipped);
          pending = null;
        } else {
          pending = recent.find((item) => onlineKey(item.ref) === current) ?? pending;
        }
      } while (again && !lifetime.signal.aborted);
    } finally {
      running = null;
    }
  }

  const offs = EVENTS.map((event) =>
    host.on(event, (payload) => {
      if ('path' in payload) {
        transitioning = false;
        const ref = onlineRefOf(payload.path);
        const silent = ref !== null && isSilentOpen(payload.duration);
        // 上一首放的是静音，换走就是被跳过
        if (
          pending &&
          store.get(silentAtom) &&
          (!ref || onlineKey(ref) !== onlineKey(pending.ref))
        ) {
          store.set(skipAtom, pending);
          pending = null;
        }
        store.set(silentAtom, silent);
        if (!ref || store.get(playbackAtom).resuming) reset();
        else {
          if (stopping || settledStop) reset();
          else invalidate();
          starts.opened(onlineKey(ref), silent);
        }
      } else if ('command' in payload) {
        transitioning = true;
        if (
          payload.paused ||
          payload.command === 'play' ||
          payload.command === 'previous' ||
          payload.command === 'random'
        )
          reset();
        else invalidate();
      } else if (payload.reason === 'starting_another') {
        // 此时播放状态还显示上一首，迟到的位置应答不能停止正在打开的新曲目
        transitioning = true;
        invalidate();
      } else {
        if (stopping) starts.reset();
        else reset();
      }
      if (event === 'playback:stopped' && !('path' in payload)) {
        // 列表最后一首打不开时没有下一首可换，直接说明原因
        if (pending && store.get(silentAtom) && 'reason' in payload && payload.reason === 'eof')
          store.set(onlineRefusedAtom, pending);
        store.set(silentAtom, false);
        // 停了播放就不是被跳过：下一次开始播放不该再为这次失败提示
        pending = null;
      }
      void poll(true);
    }),
  );
  const audible = atom((get) => {
    const state = get(playbackAtom);
    return state.state === 'playing' &&
      !state.resuming &&
      !state.stalled &&
      state.position > 0 &&
      !get(silentAtom)
      ? get(playing)
      : null;
  });
  starts.progressed(store.get(audible));
  void recover();
  offs.push(
    store.sub(playing, () => void recover()),
    store.sub(audible, () => {
      const key = store.get(audible);
      if (key) reset();
      starts.progressed(key);
    }),
    store.sub(skipIntentAtom, () => {
      if (store.get(skipIntentAtom)?.pending) reset();
    }),
    host.on('playback:paused', ({ paused }) => {
      if (paused) reset();
    }),
    host.on('playback:seeked', reset),
  );
  return {
    checkListen(ref, at) {
      const key = onlineKey(ref);
      if (starts.heard(key, at)) return true;
      const until = at + COUNT_LAG_MS;
      const failed = () => starts.failed(key, at, until, store.get(failuresAtom));
      if (failed()) return false;
      return async () => {
        if (failed()) return false;
        const wait = until - Date.now();
        if (wait > 0 && !lifetime.signal.aborted) {
          const end = AbortSignal.any([lifetime.signal, AbortSignal.timeout(wait)]);
          await new Promise<void>((done) =>
            end.addEventListener('abort', () => done(), { once: true }),
          );
        }
        // 每批计数共用已覆盖这段时间的答复。后端离线时由收听队列保留到重连
        if (queriedAt < until && !lifetime.signal.aborted) await poll();
        return !failed();
      };
    },
    dismissSkip() {
      store.set(skipAtom, null);
    },
    dispose() {
      reset();
      lifetime.abort();
      for (const off of offs) off();
    },
  };
}

export const onlineFailuresKey = serviceKey<OnlineFailuresService>('onlineFailures');
