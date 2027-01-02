import type { Atom } from 'jotai/vanilla';
import type { Store } from '../kit/store.ts';
import { holdOnlineTrack, type HoldTrack } from '../server/holdTrack.ts';
import { readOnlineAddress } from '../server/onlineAddress.ts';
import { playbackAtom } from './playback.ts';
import { trackKeyOf, type PlaybackState } from './playbackContract.ts';
import { nextTrackOf } from './queue/nextTrack.ts';
import { queueViewAtom, type QueueView } from './queue/queueState.ts';
import { upNextAtom } from './queue/upNext.ts';
import type { UpNextView } from './queue/upNextModel.ts';

/** 正在放的这首听满这么久才整首留下，连续切歌时不白白下载划过的曲目，秒 */
const CURRENT_S = 3;
/**
 * 换曲后放出这么久就预取下一首，秒。冷打开一首要一两秒，预取过的一百多毫秒就换过去；
 * 连按下一首时，按到的那首已经在打开了
 */
const NEXT_S = 0.5;
/** 离结尾不到这么久时，按当时的下一首再通知一次，秒 */
const LATE_S = 90;

export interface PrefetchSources {
  readonly state: Atom<Pick<PlaybackState, 'track' | 'state' | 'position' | 'duration'>>;
  readonly queue: Atom<QueueView>;
  readonly upNext: Atom<UpNextView>;
}

/**
 * 播放时提前准备下一首，按需保留当前曲目供跳读。当前是本地曲目时也要准备，否则换过去那一刻才向上游取，声音会断一下。
 * Apple 音频按分片留在临时文件中，不再整轨读入内存，下一首也只提前打开以取得索引和首片。
 * 下一首见 `nextTrackOf`，推算不出时不预取
 *
 * 通知没有送到不算错误，照旧逐次向上游取
 */
export function startOnlinePrefetch(
  store: Store,
  sources: PrefetchSources = { state: playbackAtom, queue: queueViewAtom, upNext: upNextAtom },
  hold: HoldTrack = holdOnlineTrack,
): { dispose(): void } {
  let key = '';
  const sent = { current: false, early: false, late: false };

  const check = () => {
    const { track, state, position, duration } = store.get(sources.state);
    const playing = track && readOnlineAddress(track.path);
    const now = track && playing?.mix ? track.path : trackKeyOf(track);
    if (now !== key) {
      key = now;
      sent.current = false;
      sent.early = false;
      sent.late = false;
    }
    if (!track || state !== 'playing' || position < NEXT_S) return;
    const apple = playing?.ref.platform === 'am';
    // 首段缓冲还很少时，下一首的索引请求会与当前曲目争用连接
    if (apple && position < CURRENT_S && (duration <= 0 || duration - position > CURRENT_S)) return;
    if (playing && !apple && !sent.current && position >= CURRENT_S) {
      sent.current = true;
      void hold(track.path);
    }
    const phase = duration > 0 && duration - position <= LATE_S ? 'late' : 'early';
    if (sent[phase]) return;
    const next = nextTrackOf(store.get(sources.queue), store.get(sources.upNext))?.path;
    if (!next) return;
    sent[phase] = true;
    if (readOnlineAddress(next)?.ref.platform === 'am') {
      if (next !== track.path) void hold(next, undefined, 'open');
    } else void hold(next);
  };

  return { dispose: store.sub(sources.state, check) };
}
