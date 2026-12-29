import type { Track } from 'foo-webview-sdk';
import { atom, type Atom } from 'jotai/vanilla';
import { windowActivityAtom } from '../host/windowActivity.ts';
import type { PcmHost } from '../immersive/analysis/hostPcmSource.ts';
import { serviceKey } from '../kit/serviceKey.ts';
import type { Store } from '../kit/store.ts';
import { reducedMotionAtom } from '../motion/reducedMotion.ts';
import type { LitBeat } from '../playback/litBeats.ts';
import { playingMixAtom } from '../playback/audioMix.ts';
import type { MusicClient } from '../playback/musicClient.ts';
import { onlineRefOf } from '../playback/onlineTracks.ts';
import { currentTrackAtom } from '../playback/playback.ts';
import { trackKeyOf } from '../playback/playbackContract.ts';
import type { AnalysisCacheClient } from '../server/analysisCache.ts';
import type { SavedTrackDetails } from '../server/musicFacts.ts';
import type { MusicRef } from '../server/musicObjects.ts';
import type { PlatformBeats } from './trackAnalysisRun.ts';

/** 整轨分析，沉浸视图与播放栏随拍亮起的光共用一份，同一首只算一次 */
export interface SharedAnalysis {
  /** 登记一个使用方：任一使用方的 `wanted` 为真时分析当前曲目。用完释放 */
  request(wanted: Atom<boolean>): { dispose(): void };
  /** 当前曲目的整曲响度、峰值和动态范围独立于节拍分析，所有显示入口共用 */
  requestDynamics(wanted: Atom<boolean>): { dispose(): void };
  /** 播放栏的完整辉光和补光共用一条时间线 */
  readonly beats: Atom<readonly LitBeat[] | null>;
  dispose(): void;
}

export const sharedAnalysisKey = serviceKey<SharedAnalysis>('sharedAnalysis');

/** 分析的代码在第一次登记时才加载。加载失败时没有结果，下一次登记再试 */
export function startSharedAnalysis(
  store: Store,
  cache: AnalysisCacheClient,
  pcmHost?: PcmHost,
  platform?: Pick<MusicClient, 'about'> & {
    readonly savedTrackDetails?: (ref: MusicRef) => Promise<SavedTrackDetails | null>;
  },
  sourceOf?: (track: Track) => Promise<MusicRef | null>,
): SharedAnalysis {
  const requests = atom<readonly Atom<boolean>[]>([]);
  const wanted = atom((get) => get(requests).some((request) => get(request)));
  const beats = atom<readonly LitBeat[] | null>(null);
  let running: Promise<{ retry(): void; dispose(): void } | null> | undefined;
  let disposed = false;
  const meters = atom<readonly Atom<boolean>[]>([]);
  const visible = atom((get) => get(meters).some((view) => get(view)));
  const gainKey = atom((get) => get(playingMixAtom)?.dynamicsKey);
  let dynamics: Promise<{ dispose(): void } | null> | undefined;
  function openDynamics() {
    if (disposed || dynamics) return;
    dynamics = import('./trackSoundRun.ts').then(
      ({ runPlayingDynamics }) =>
        disposed ? null : runPlayingDynamics(store, cache, visible, pcmHost),
      () => {
        dynamics = undefined;
        return null;
      },
    );
  }
  const onGain = () => {
    if (store.get(gainKey)) openDynamics();
  };
  const offGain = store.sub(gainKey, onGain);
  onGain();

  const given = atom<PlatformBeats | null>(null);
  let asked = '';
  let offBeats: (() => void)[] = [];
  /** Apple 曲目（含已下载的本地文件）优先用已保存或平台提供的拍点；取不到时用本机分析的 */
  async function askBeats() {
    const track = store.get(wanted) ? store.get(currentTrackAtom) : null;
    const key = track ? trackKeyOf(track) : '';
    if (key === asked) return;
    asked = key;
    store.set(given, null);
    if (!platform || !track) return;
    const ref = onlineRefOf(track.path) ?? (await sourceOf?.(track).catch(() => null)) ?? null;
    if (disposed || asked !== key || ref?.platform !== 'am') return;
    const saved = await platform.savedTrackDetails?.(ref).catch(() => null);
    if (disposed || asked !== key) return;
    const savedBeats = saved?.about?.analysis?.beats;
    if (savedBeats && saved?.about?.bpm) {
      store.set(given, { ...savedBeats, bpm: saved.about.bpm });
      return;
    }
    const about = await platform.about(ref).catch(() => null);
    const found = about?.analysis?.beats;
    if (disposed || asked !== key || !found || !about?.bpm) return;
    store.set(given, { ...found, bpm: about.bpm });
  }

  function open() {
    return import('./trackAnalysisRun.ts').then(
      ({ runTrackAnalysis }) =>
        disposed ? null : runTrackAnalysis(store, { wanted, beats, cache, platform: given }),
      () => {
        running = undefined;
        return null;
      },
    );
  }

  return {
    request(added) {
      store.set(requests, [...store.get(requests), added]);
      if (!offBeats.length) {
        offBeats = [currentTrackAtom, wanted].map((source) =>
          store.sub(source, () => void askBeats()),
        );
        void askBeats();
      }
      if (running) void running.then((run) => run?.retry());
      else running = open();
      return {
        dispose() {
          store.set(
            requests,
            store.get(requests).filter((request) => request !== added),
          );
        },
      };
    },
    requestDynamics(added) {
      const view = atom((get) => get(added));
      store.set(meters, [...store.get(meters), view]);
      openDynamics();
      return {
        dispose() {
          store.set(
            meters,
            store.get(meters).filter((item) => item !== view),
          );
        },
      };
    },
    beats,
    dispose() {
      if (disposed) return;
      disposed = true;
      offGain();
      for (const off of offBeats) off();
      store.set(meters, []);
      void dynamics?.then((run) => run?.dispose());
      void running?.then((run) => run?.dispose());
    },
  };
}

/** 窗口看得见、允许动 */
export const windowLiveAtom = atom((get) => {
  const { documentVisible, minimized } = get(windowActivityAtom);
  return documentVisible && minimized !== true && !get(reducedMotionAtom);
});
