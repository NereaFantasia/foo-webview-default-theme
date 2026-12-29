import type { Track } from 'foo-webview-sdk';
import { fb } from 'foo-webview-sdk/bridge';
import type { Atom } from 'jotai/vanilla';
import { LIBRARY_VIEW_PLAYLIST } from '../host/hostPlaylists.ts';
import { defineLocalPref, ON_OFF } from '../kit/localPref.ts';
import { reloadRecord, type ReloadRecord } from '../kit/sessionResume.ts';
import type { Store } from '../kit/store.ts';
import type { MusicTrack } from '../server/musicObjects.ts';
import { autoplayKeysAtom, setAutoplayKeys } from './autoplayTail.ts';
import type { OnlineRadioService, RadioSources } from './onlineRadio.ts';
import { onlineKey, onlineTracksAtom } from './onlineTracks.ts';
import { playbackAtom, playbackOrderAtom } from './playback.ts';
import { trackKeyOf } from './playbackContract.ts';
import { playbackSourceAtom } from './playbackSource.ts';
import { appendAutoplay, dropAutoplay, type PlaySequenceFace } from './playSequence.ts';
import { queueUndoAtom, type QueueUndoState } from './queue/queueActions.ts';
import { upNextAtom, type UpNextView } from './queue/upNext.ts';
import { onlineSeed, trackSeed, type StationSeed } from './radioSeed.ts';

/** 队列快放完时自动接上相似歌曲 */
export const AUTOPLAY = defineLocalPref<boolean>({
  key: 'default-theme.queue.autoplay.v1',
  fallback: false,
  ...ON_OFF,
});

/** 页面卸载时写下哪些曲目是自动接上的，紧接着的那次重新载入读回 */
export const AUTOPLAY_RESUME_KEY = 'default-theme.autoplay-resume.v1';

/** 当前这首后面少于这么多首时接上一批 */
const AHEAD = 6;
/** 一次最多连着取这么多批，两批之间隔 `GAP_MS` 毫秒；仍不够时等换了曲目再取 */
const ROUND_LIMIT = 3;
const GAP_MS = 2000;
/** 播放序列正被别的操作占用时，隔这么久再试，毫秒 */
const BUSY_RETRY_MS = 300;
/**
 * 用户移除曲目后带「撤销」的提示显示期间不接：接上之后列表变了，撤销会作废。队列页在这期间关掉时提示不会收起，
 * 所以最多等这么久，毫秒，比提示停留的时间略长
 */
const UNDO_HOLD_MS = 7000;

export interface AutoplayDeps {
  readonly radio: Pick<OnlineRadioService, 'platforms' | 'similarTo' | 'notify'>;
  /** 这些曲目交给 fb2k 的地址，并记下它们的展示信息 */
  readonly player: { paths(tracks: readonly MusicTrack[]): readonly string[] | null };
  readonly host?: PlaySequenceFace;
  readonly record?: ReloadRecord;
  /** 派发 `pagehide` 的窗口 */
  readonly target?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
  /** 不给时取 `GAP_MS` */
  readonly gapMs?: number;
  /** 不给时取 `UNDO_HOLD_MS` */
  readonly undoHoldMs?: number;
}

export interface AutoplaySources extends Pick<RadioSources, 'source' | 'state' | 'order'> {
  readonly upNext: Atom<Pick<UpNextView, 'list' | 'rows' | 'total' | 'refreshing'>>;
  readonly undo: Atom<Pick<QueueUndoState, 'notice'>>;
  /** 在线曲目的展示信息，按交给 fb2k 的路径认 */
  readonly online: Atom<ReadonlyMap<string, MusicTrack | null>>;
}

function readKeys(text: string | null): string[] {
  try {
    const saved: unknown = JSON.parse(text ?? '[]');
    return Array.isArray(saved) ? saved.filter((key) => typeof key === 'string') : [];
  } catch {
    return [];
  }
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * 开关开着、播放序列快放完时，取末尾那一首的相似歌曲接在后面，原来的队列与播放来源不变。再往后按离它的远近换种子。
 * 只在播放顺序为缺省、有平台能取相似歌曲时进行；正在放电台时由电台自己续取
 *
 * 关掉开关或换成别的播放顺序时，撤下接上而还没播的曲目。接不上时等换了曲目、末尾变了或重新打开开关后再试，
 * 后面没有曲目了才提示原因
 */
export function startAutoplay(
  store: Store,
  {
    radio,
    player,
    host = fb,
    record = reloadRecord(AUTOPLAY_RESUME_KEY),
    target = window,
    gapMs = GAP_MS,
    undoHoldMs = UNDO_HOLD_MS,
  }: AutoplayDeps,
  sources: AutoplaySources = {
    source: playbackSourceAtom,
    state: playbackAtom,
    order: playbackOrderAtom,
    upNext: upNextAtom,
    undo: queueUndoAtom,
    online: onlineTracksAtom,
  },
): { dispose(): void } {
  AUTOPLAY.load(store);
  setAutoplayKeys(store, readKeys(record.take()));
  let disposed = false;
  let busy = false;
  /** 起播了几次新的队列；取相似歌曲的途中变了，这一批作废 */
  let session = 0;
  let source = store.get(sources.source);
  /** 试过的一次：哪一首在播时、末尾是哪一首 */
  let tried: string | null = null;
  /** 刚接上的末行，与那时在播的曲目。同一首在播期间，「接下来」读到这一行之前仍是接上之前的样子，不据此再取 */
  let appended: { readonly playing: string; readonly end: string } | null = null;
  /** 等撤销提示收起；到时没收起也不再等 */
  let hold: ReturnType<typeof setTimeout> | undefined;
  /** 停用之后已经撤过 */
  let cleared = false;
  /** 接下来按哪几首取相似歌曲，离最初的种子近的在前 */
  let seeds: StationSeed[] = [];
  /** 当过种子或排进过 `seeds` 的在线曲目 */
  let seen = new Set<string>();

  const keys = () => store.get(autoplayKeysAtom);
  const off = () => {
    const order = store.get(sources.order);
    return !store.get(AUTOPLAY.atom) || (order !== null && order !== 'default');
  };

  const playingKey = () => trackKeyOf(store.get(sources.state).track);

  /** 播放序列末尾的那一首；还没读到，或在播的不是播放序列时为 null */
  function last(): Pick<Track, 'path' | 'subsong'> | null {
    const { list, rows, total } = store.get(sources.upNext);
    if (list?.name !== LIBRARY_VIEW_PLAYLIST) return null;
    if (total === 0) return store.get(sources.state).track;
    const row = rows.at(-1);
    return row?.offset === total - 1 ? row.track : null;
  }

  function wanted(): boolean {
    const { track, state } = store.get(sources.state);
    const { total, refreshing } = store.get(sources.upNext);
    return (
      track !== null &&
      state === 'playing' &&
      !refreshing &&
      total < AHEAD &&
      hold === undefined &&
      store.get(sources.order) === 'default' &&
      store.get(sources.source)?.kind !== 'radio' &&
      store.get(radio.platforms).ready.length > 0
    );
  }

  /** 播放序列正被别的操作占用时等它做完；等的途中 `go` 不再成立时不做，答 null */
  async function whenFree<T>(
    step: () => Promise<T | 'busy'>,
    go: () => boolean,
  ): Promise<T | null> {
    while (go()) {
      const done = await step();
      if (done !== 'busy') return done;
      await wait(BUSY_RETRY_MS);
    }
    return null;
  }

  async function fill(end: Pick<Track, 'path' | 'subsong'>): Promise<void> {
    const mine = session;
    const stale = () => disposed || mine !== session || off();
    let after = trackKeyOf(end);
    // 末尾是用户自己的曲目时，从它重新找起
    if (!keys().has(after)) {
      seeds = [];
      seen = new Set();
    }
    if (!seeds.length) {
      const seed = trackSeed(end, store.get(sources.online));
      if (seed) seeds = [seed];
    }
    let { total } = store.get(sources.upNext);
    for (let round = 0; round < ROUND_LIMIT && total < AHEAD; round += 1) {
      const seed = seeds.shift();
      if (!seed) return;
      if (round > 0) await wait(gapMs);
      if (stale()) return;
      const batch = await radio.similarTo(seed);
      if (stale()) return;
      if (!batch || 'kind' in batch) {
        if (batch && store.get(sources.upNext).total === 0) radio.notify(batch);
        continue;
      }
      seen.add(onlineKey(batch.found.ref));
      for (const track of batch.tracks) {
        const key = onlineKey(track.ref);
        if (!seen.has(key)) seeds.push(onlineSeed(track));
        seen.add(key);
      }
      const paths = player.paths(batch.kept);
      const fresh = paths?.filter((path) => !keys().has(trackKeyOf({ path, subsong: 0 })));
      if (!fresh?.length) continue;
      const end = after;
      const added = await whenFree(
        () => appendAutoplay(store, host, fresh, end),
        () => !stale(),
      );
      if (added === null) return;
      after = added.at(-1) ?? after;
      appended = { playing: playingKey(), end: after };
      total += added.length;
    }
  }

  async function check(): Promise<void> {
    if (disposed || busy) return;
    let step: (() => Promise<void>) | null = null;
    if (off()) {
      tried = null;
      appended = null;
      if (!cleared && keys().size)
        step = async () => {
          await whenFree(
            () => dropAutoplay(store, host),
            () => !disposed && off(),
          );
        };
      cleared = true;
    } else {
      cleared = false;
      const end = wanted() ? last() : null;
      const playing = playingKey();
      const reading = appended?.playing === playing && end && appended.end !== trackKeyOf(end);
      const attempt = end && !reading && `${session}|${playing}|${trackKeyOf(end)}`;
      if (attempt && attempt !== tried) {
        tried = attempt;
        step = () => fill(end);
      }
    }
    if (!step) return;
    busy = true;
    try {
      await step();
    } finally {
      busy = false;
      // 途中的变化没有处理
      void check();
    }
  }

  const save = () => {
    if (keys().size) record.put(JSON.stringify([...keys()]));
  };
  target.addEventListener('pagehide', save);
  const offs = [
    store.sub(sources.source, () => {
      // 每次起播都记一份新的来源；第一次读回存档不算
      if (source !== null) {
        session += 1;
        tried = null;
        appended = null;
        setAutoplayKeys(store, []);
      }
      source = store.get(sources.source);
      void check();
    }),
    store.sub(sources.undo, () => {
      clearTimeout(hold);
      const release = () => {
        hold = undefined;
        void check();
      };
      hold = undefined;
      if (store.get(sources.undo).notice) hold = setTimeout(release, undoHoldMs);
      else release();
    }),
    ...[AUTOPLAY.atom, sources.state, sources.order, sources.upNext, radio.platforms].map((item) =>
      store.sub(item, () => void check()),
    ),
  ];
  void check();

  return {
    dispose() {
      disposed = true;
      clearTimeout(hold);
      target.removeEventListener('pagehide', save);
      for (const stop of offs) stop();
    },
  };
}
