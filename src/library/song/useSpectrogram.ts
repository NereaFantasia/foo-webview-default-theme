import type { Track } from 'foo-webview-sdk';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import type { Atom } from 'jotai/vanilla';
import { useContext, useEffect, useMemo, useState } from 'react';
import { CoverVisualContext } from '../../covers/CoverTheme.tsx';
import { accentRampAtom } from '../../theme/accentState.ts';
import { rampFrom } from '../../theme/brandRamp.ts';
import { coverAccentOf } from '../../theme/coverPalette.ts';
import type { Spectrogram } from '../../track/info/spectrogram.ts';
import type { TrackSound } from '../../track/info/trackSound.ts';
import type { SongDeps } from './songSession.ts';
import {
  FIXED_PALETTES,
  loadSpectrogramPalette,
  spectrogramPaletteAtom,
} from './spectrogramPalettes.ts';

/** 算过的最近几首，后退、前进回来或拿去对比时不重算 */
const RECENT = new Map<string, Spectrogram>();
/** 最近几首的上限，也是一次最多对比几首 */
export const RECENT_LIMIT = 8;

const recentKey = ({ handle, fileSize, duration }: Track) => `${handle}|${fileSize}|${duration}`;

/** 一首的声谱图，算过的直接交给 `report`。取不到或中止时答 false */
export async function loadSpectrogram(
  measure: SongDeps['spectrogram'],
  track: Track,
  signal: AbortSignal,
  report: (data: Spectrogram) => void,
): Promise<boolean> {
  const key = recentKey(track);
  const known = RECENT.get(key);
  if (known) {
    report(known);
    return true;
  }
  return measure(track, signal, (data) => {
    report(data);
    if (!data.complete) return;
    RECENT.set(key, data);
    const [oldest] = RECENT.keys();
    if (RECENT.size > RECENT_LIMIT && oldest !== undefined) RECENT.delete(oldest);
  }).catch(() => false);
}

/** 整首的声谱图，页面看得见时才算，排在同一节的读数之后。算不出时 `failed` 为真 */
export function useSpectrogram(track: Track, sound: Atom<TrackSound>, deps: SongDeps) {
  // 标签、统计的刷新会换掉 `track`，不为它重新解码
  const [target] = useState(track);
  const [data, setData] = useState<Spectrogram | null>(() => RECENT.get(recentKey(track)) ?? null);
  const [failed, setFailed] = useState(false);
  const { pending } = useAtomValueRawSync(sound);
  const active = useAtomValueRawSync(deps.active);
  const wanted = active && !pending && !failed && !data?.complete;
  const measure = deps.spectrogram;
  useEffect(() => {
    if (!wanted) return;
    const controller = new AbortController();
    const { signal } = controller;
    void loadSpectrogram(measure, target, signal, setData).then((complete) => {
      if (!complete && !signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [wanted, measure, target]);
  return { data, failed };
}

/** 声谱图当前的配色。`cover` 是「跟随封面」的各档颜色，没有封面时取自全局强调色 */
export function useSpectrogramColors() {
  const store = useStore();
  useEffect(() => void loadSpectrogramPalette(store), [store]);
  const palette = useAtomValueRawSync(spectrogramPaletteAtom);
  const accent = coverAccentOf(useContext(CoverVisualContext).profile);
  const globalRamp = useAtomValueRawSync(accentRampAtom);
  const cover = useMemo(
    () => Object.values<string>(accent ? rampFrom(accent) : globalRamp),
    [accent, globalRamp],
  );
  return { palette, cover, shades: palette === 'cover' ? cover : FIXED_PALETTES[palette] };
}
