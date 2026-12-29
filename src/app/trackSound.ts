import type { Track } from 'foo-webview-sdk';
import { atom, type Atom } from 'jotai/vanilla';
import type { Store } from '../kit/store.ts';
import type { AnalysisCacheClient } from '../server/analysisCache.ts';
import { NO_SOUND, type TrackSound } from '../track/info/trackSound.ts';
import type { SharedAnalysis } from './sharedAnalysis.ts';

export interface TrackSoundOptions {
  readonly track: Atom<Track | null>;
  /** 页面看得见时为真；为假时停下没算完的 */
  readonly active: Atom<boolean>;
  readonly analysis: SharedAnalysis;
  readonly cache: AnalysisCacheClient;
}

/** `track` 的声音数据。分析的代码在第一次用到时才加载，加载失败时没有结果 */
export function startTrackSound(store: Store, options: TrackSoundOptions) {
  const loaded = atom<Atom<TrackSound> | null>(null);
  const sound: Atom<TrackSound> = atom((get) => {
    const result = get(loaded);
    return result ? get(result) : { ...NO_SOUND, pending: get(options.track) !== null };
  });
  let running: Promise<{ dispose(): void } | null> | undefined;
  let disposed = false;

  function open() {
    if (running || !store.get(options.active) || !store.get(options.track)) return;
    running = import('./trackSoundRun.ts').then(
      ({ runTrackSound }) => {
        if (disposed) return null;
        const run = runTrackSound(store, options);
        store.set(loaded, run.sound);
        return run;
      },
      () => {
        store.set(loaded, atom(NO_SOUND));
        return null;
      },
    );
  }
  const offs = [store.sub(options.active, open), store.sub(options.track, open)];
  open();

  return {
    sound,
    dispose() {
      disposed = true;
      for (const off of offs) off();
      void running?.then((run) => run?.dispose());
    },
  };
}
