import type { Track } from 'foo-webview-sdk';
import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { settle } from '../host/hostCall.ts';
import { serviceKey } from '../kit/serviceKey.ts';
import type { Store } from '../kit/store.ts';
import type { FormatReading } from '../track/trackFormat.ts';
import {
  audioSettingsAtom,
  type AudioSettingsState,
  type ReplayGainSettings,
  type ReplayGainSource,
} from './audioSettings.ts';
import { nowPlayingAtom } from './now-playing/nowPlaying.ts';
import { outputDevicesAtom, type OutputDevice } from './outputDevices.ts';
import { currentTrackAtom, volumeDbAtom } from './playback.ts';
import { trackKeyOf } from './playbackContract.ts';
import { playbackMutedAtom } from './playerAtoms.ts';

/** 正在播放的一首的 ReplayGain 标签：增益是 dB，峰值是线性幅度，没有的项为 null */
export interface GainTags {
  readonly trackGain: number | null;
  readonly albumGain: number | null;
  readonly trackPeak: number | null;
  readonly albumPeak: number | null;
}

export interface SignalReadings {
  /** 属于哪一首，口径同 `trackKeyOf` */
  readonly key: string;
  /** 还没读到时为 null */
  readonly gains: GainTags | null;
  /** 经过 ReplayGain 与 DSP 之后的采样率，Hz。这一首还没有放出声音时为 null */
  readonly rate: number | null;
}

export type GainMode = 'off' | 'peak' | 'preamp' | Exclude<ReplayGainSource, 'none'>;

/** 声音从音源到输出设备经过的处理 */
export interface SignalPath {
  readonly gain: {
    /** 哪一种增益在起作用：peak 只限制峰值，preamp 只有前置增益，其余同 ReplayGain 的来源 */
    readonly mode: GainMode;
    /** 实际加的增益，dB；算不出时为 null */
    readonly db: number | null;
  };
  /** 送往设备的规格，读不到的项为 null。设备实际打开的格式宿主给不出 */
  readonly output: {
    readonly rate: number | null;
    readonly bits: number | null;
    readonly dither: boolean;
  };
  /** 音量，dB；0 是不衰减 */
  readonly volumeDb: number;
  /** 送往设备的数据与音源逐位相同。有一项条件不能确定时为 false */
  readonly bitPerfect: boolean;
}

export interface SignalPathInput {
  readonly track: Pick<Track, 'sampleRate'> | null;
  readonly format: FormatReading;
  readonly readings: Pick<SignalReadings, 'gains' | 'rate'>;
  readonly settings: Pick<
    AudioSettingsState,
    'replayGain' | 'dsps' | 'transitionDsp' | 'bitDepth' | 'dither'
  >;
  readonly device: Pick<OutputDevice, 'exclusive' | 'usesBitDepth'> | null;
  readonly volumeDb: number;
  readonly muted: boolean;
}

/** fb2k 以浮点数传递采样，24 位以内的整数可以无损往返 */
const EXACT_BITS = 24;

const appliesGain = ({ processing }: ReplayGainSettings) =>
  processing === 'gain' || processing === 'gain_and_peak';
const limitsPeak = ({ processing }: ReplayGainSettings) =>
  processing === 'peak' || processing === 'gain_and_peak';

/**
 * ReplayGain 给这一首乘的倍数，规则同 fb2k：没有所选来源的标签时改用另一种，两种都没有时用另一档前置增益。
 * 按播放顺序选来源时不知道选了哪一种，标签还没读到时也算不出，都为 null
 */
export function replayGainScale(
  settings: ReplayGainSettings,
  tags: GainTags | null,
): number | null {
  if (settings.processing === 'none') return 1;
  if (settings.source === 'auto') return null;
  if (settings.source !== 'none' && !tags) return null;
  const album = settings.source === 'album';
  const tagged = settings.source === 'none' ? null : tags;
  const gain =
    tagged &&
    (album ? (tagged.albumGain ?? tagged.trackGain) : (tagged.trackGain ?? tagged.albumGain));
  const peak =
    tagged &&
    (album ? (tagged.albumPeak ?? tagged.trackPeak) : (tagged.trackPeak ?? tagged.albumPeak));
  const db = gain === null ? settings.preampWithoutRg : gain + settings.preampWithRg;
  const scale = appliesGain(settings) ? 10 ** (db / 20) : 1;
  return limitsPeak(settings) && peak !== null && scale * peak > 1 ? 1 / peak : scale;
}

function gainModeOf(settings: ReplayGainSettings, scale: number | null): GainMode {
  const { source } = settings;
  if (source === 'none') return scale === 1 ? 'off' : 'preamp';
  if (appliesGain(settings)) return source;
  return limitsPeak(settings) ? 'peak' : 'off';
}

export function signalPathOf(input: SignalPathInput): SignalPath {
  const { track, format, readings, settings, device, volumeDb, muted } = input;
  const { replayGain, dsps, dither } = settings;
  const scale = replayGain && replayGainScale(replayGain, readings.gains);
  const source = track && track.sampleRate > 0 ? track.sampleRate : null;
  // 暂停时没有数据可读。没有 DSP 时采样率不变
  const rate = readings.rate ?? (dsps?.length === 0 ? source : null);
  const bits = device?.usesBitDepth ? settings.bitDepth : null;
  const sourceBits = typeof format === 'string' || !format.lossless ? null : format.bits;
  return {
    gain: {
      mode: replayGain ? gainModeOf(replayGain, scale) : 'off',
      db: scale === null ? null : 20 * Math.log10(scale),
    },
    output: { rate, bits, dither: bits !== null && dither },
    volumeDb,
    bitPerfect:
      device?.exclusive === true &&
      scale === 1 &&
      dsps?.length === 0 &&
      !settings.transitionDsp &&
      volumeDb === 0 &&
      !muted &&
      !dither &&
      rate !== null &&
      rate === source &&
      // DSD 是 1 位，送往设备前已转成 PCM
      sourceBits !== null &&
      sourceBits > 1 &&
      sourceBits <= EXACT_BITS &&
      bits !== null &&
      bits >= sourceBits,
  };
}

const NOTHING: SignalReadings = { key: '', gains: null, rate: null };
const readingsAtom = atom<SignalReadings>(NOTHING);

/** 送往设备的规格与增益只在 `SignalReadingsService.watch` 期间更新 */
export const signalPathAtom: Atom<SignalPath> = atom((get) => {
  const track = get(currentTrackAtom);
  const key = trackKeyOf(track);
  const playing = get(nowPlayingAtom);
  const readings = get(readingsAtom);
  return signalPathOf({
    track,
    format: playing.key === key ? playing.format : 'pending',
    readings: readings.key === key ? readings : NOTHING,
    settings: get(audioSettingsAtom),
    device: get(outputDevicesAtom).current,
    volumeDb: get(volumeDbAtom),
    muted: get(playbackMutedAtom),
  });
});

export interface SignalReadingsFace {
  titleformat: Pick<typeof fb.titleformat, 'eval'>;
  audio: Pick<typeof fb.audio, 'subscribeSpectrum'>;
}

export interface SignalReadingsService {
  /** 开始读取，返回停止函数。几处同时要时只读一份，最后一处停止后不再读 */
  watch(): () => void;
  dispose(): void;
}

const GAIN_PATTERN =
  '[%replaygain_track_gain%]|[%replaygain_album_gain%]|[%replaygain_track_peak%]|[%replaygain_album_peak%]';
/** 只取帧里的采样率，频带与帧率都取宿主允许的下限附近 */
const RATE_FRAMES = { bands: 8, fps: 4, event: 'audio:spectrum.output' } as const;

function parseGainTags(result: string): GainTags {
  const [trackGain = null, albumGain = null, trackPeak = null, albumPeak = null] = result
    .split('|')
    .map((text) => {
      const value = Number.parseFloat(text);
      return Number.isFinite(value) ? value : null;
    });
  return { trackGain, albumGain, trackPeak, albumPeak };
}

export function startSignalReadings(
  store: Store,
  host: SignalReadingsFace = fb,
): SignalReadingsService {
  store.set(readingsAtom, NOTHING);
  let watchers = 0;
  let stop: (() => void) | undefined;
  let generation = 0;

  /** 地址也算在内：在线曲目换音质后仍是同一首，标签要重读 */
  const identityAtom = atom((get) => {
    const track = get(currentTrackAtom);
    return `${trackKeyOf(track)}\n${track?.path ?? ''}`;
  });

  const update = (patch: Partial<SignalReadings>) => {
    const key = trackKeyOf(store.get(currentTrackAtom));
    const before = store.get(readingsAtom);
    const next = { ...(before.key === key ? before : { ...NOTHING, key }), ...patch };
    if (next.gains !== before.gains || next.rate !== before.rate || next.key !== before.key)
      store.set(readingsAtom, next);
  };

  async function readTags(): Promise<void> {
    const mine = ++generation;
    if (!store.get(currentTrackAtom)) return;
    const answer = await settle(() => host.titleformat.eval(GAIN_PATTERN));
    if (mine !== generation) return;
    const usable = answer !== null && answer.success !== false && answer.infoAvailable;
    update({ gains: usable ? parseGainTags(answer.result) : null });
  }

  function start(): () => void {
    // 没有读取的期间 DSP 可能改过，上次的采样率不再可靠
    update({ rate: null });
    void readTags();
    const offTrack = store.sub(identityAtom, () => {
      update({ gains: null, rate: null });
      void readTags();
    });
    const offFrames = host.audio.subscribeSpectrum(({ sampleRate }) => {
      if (sampleRate) update({ rate: sampleRate });
    }, RATE_FRAMES);
    return () => {
      generation += 1;
      offTrack();
      offFrames();
    };
  }

  return {
    watch() {
      watchers += 1;
      stop ??= start();
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        watchers -= 1;
        if (watchers > 0) return;
        stop?.();
        stop = undefined;
      };
    },
    dispose() {
      stop?.();
      stop = undefined;
    },
  };
}

export const signalReadingsKey = serviceKey<SignalReadingsService>('signalReadings');
