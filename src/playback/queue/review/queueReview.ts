import type { Track } from 'foo-webview-sdk';
import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { settle } from '../../../host/hostCall.ts';
import { waitForHost, type HostReadyFace } from '../../../host/waitForHost.ts';
import type { Store } from '../../../kit/store.ts';
import { currentTrackAtom } from '../../playback.ts';
import { trackKeyOf } from '../../playbackContract.ts';
import { upNextTrackOf } from '../upNextModel.ts';
import { earlierPlays, type ListenSource } from './earlierPlays.ts';
import { EMPTY_QUEUE_REVIEW, type ReviewTrack, type QueueReviewView } from './queueReviewModel.ts';

const viewAtom = atom<QueueReviewView>(EMPTY_QUEUE_REVIEW);
export const queueReviewAtom: Atom<QueueReviewView> = atom((get) => get(viewAtom));

interface EarlierState {
  /** 本次运行之前的播放，从新到旧 */
  readonly rows: readonly ReviewTrack[];
  readonly failed: boolean;
}
const NO_EARLIER: EarlierState = { rows: [], failed: false };
const earlierAtom = atom<EarlierState>(NO_EARLIER);
/** 历史页的各行，从新到旧：本次运行的在前，接着是以前的。每首只列最近一次，不含正在播放的那一首 */
export const queueHistoryAtom: Atom<readonly ReviewTrack[]> = atom((get) => {
  const { rows } = get(viewAtom);
  const seen = new Set(rows.map((row) => trackKeyOf(row.track)));
  seen.add(trackKeyOf(get(currentTrackAtom)));
  return [
    ...[...rows].reverse(),
    ...get(earlierAtom).rows.filter((row) => !seen.has(trackKeyOf(row.track))),
  ];
});
/** 以前的播放没读出来，`queueHistoryAtom` 里的不全 */
export const earlierPlaysFailedAtom: Atom<boolean> = atom((get) => get(earlierAtom).failed);

export interface QueueReviewFace extends HostReadyFace {
  on: typeof fb.on;
  player: Pick<typeof fb.player, 'getCurrentTrack'>;
}
export interface QueueReviewService {
  readonly ready: Promise<void>;
  /** 重读本次运行之前的播放；本地服务还没连上时等连上再读，换了端口时重读 */
  readEarlier(): Promise<void>;
  dispose(): void;
}

/**
 * 真实播放过的曲目，不受来源列表增删与循环影响。本次运行内的由播放事件记下，不跨启动保存；以前的从 `listens`
 * 读，不给就只有本次运行的
 */
export function startQueueReview(
  store: Store,
  host: QueueReviewFace = fb,
  listens?: ListenSource,
  now: () => number = Date.now,
): QueueReviewService {
  store.set(viewAtom, EMPTY_QUEUE_REVIEW);
  store.set(earlierAtom, NO_EARLIER);
  const started = now();
  let reads = 0;
  let asked = false;
  const waiter = waitForHost(host);
  const offs: (() => void)[] = [];
  const history = new Map<string, ReviewTrack>();
  let disposed = false;
  let events = 0;
  let identity = 0;
  let current: ReviewTrack | null = null;

  function changed(track: Track | null) {
    if (disposed) return;
    events++;
    // 同曲循环、重复通知与换音质仅刷新资料，不制造一次离开／返回
    if (track && current && trackKeyOf(current.track) === trackKeyOf(track)) {
      current = { ...current, track: upNextTrackOf(track) };
      return;
    }
    const previous = store.get(viewAtom);
    const returning = track ? history.get(trackKeyOf(track)) : undefined;
    if (current) {
      history.delete(trackKeyOf(current.track));
      history.set(trackKeyOf(current.track), current);
    }
    if (track) history.delete(trackKeyOf(track));
    current = track
      ? {
          key: returning?.key ?? `review:${++identity}`,
          track: upNextTrackOf(track),
          at: now(),
        }
      : null;
    store.set(viewAtom, {
      rows: [...history.values()],
      total: history.size,
      version: previous.version + 1,
      current: track?.handle ?? null,
      direction: returning ? 'backward' : 'forward',
    });
  }

  async function connect() {
    if (!(await waiter.done) || disposed) return;
    offs.push(
      host.on('playback:trackChanged', changed),
      host.on('playback:stopped', ({ reason }) => {
        // 换曲前的中间停止保留当前身份，让下一次实际换曲一次性结算
        if (reason === 'starting_another') events++;
        else changed(null);
      }),
    );
    const before = events;
    const answer = await settle(() => host.player.getCurrentTrack());
    if (!disposed && events === before && answer?.success === true && answer.track)
      changed(answer.track);
  }
  async function readEarlier() {
    asked = true;
    if (!listens || store.get(listens.port) === null) return;
    const mine = ++reads;
    const entries = await listens.recent().catch(() => null);
    if (disposed || mine !== reads) return;
    store.set(
      earlierAtom,
      entries
        ? { rows: earlierPlays(entries, started, listens.path), failed: false }
        : { ...store.get(earlierAtom), failed: true },
    );
  }
  // 在线曲目的地址带着端口，换了端口要重新拼
  if (listens) offs.push(store.sub(listens.port, () => void (asked && readEarlier())));

  return {
    ready: connect(),
    readEarlier,
    dispose() {
      disposed = true;
      waiter.cancel();
      offs.forEach((off) => off());
      history.clear();
    },
  };
}
