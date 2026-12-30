import metadata from '../../../package.json' with { type: 'json' };
import { fb } from 'foo-webview-sdk/bridge';
import { settle } from '../../host/hostCall.ts';
import { trackAbilities } from '../../host/trackOrigin.ts';
import { isNightlyVersion } from '../../kit/nightlyVersion.ts';
import type { AnalysisCacheClient } from '../../server/analysisCache.ts';
import { ANALYSIS_CACHE_ENTRY_LIMIT } from '../../server/analysisCacheProtocol.ts';
import { onlineKey, onlineRefOf } from '../../playback/onlineTracks.ts';
import { mixSuffix } from '../../playback/audioMix.ts';
import type { TrackDynamics } from '../gauges/pcmMeasure.ts';
import type { BeatTrack, TempoSegment } from '../tempo/beatTracker.ts';
import type { DrumHits, TrackDrums } from '../tempo/onsetEnvelope.ts';
import type { AnalysisResult, PcmTrack, ResultCache } from './trackAnalysis.ts';

/**
 * 存下的格式或分析算法改了就加一。键里另带主题版本，发版后旧结果一律不再命中，只在两次发版之间要靠它作废，
 * 旧结果按最近使用淘汰
 */
const FORMAT = { analysis: 8, dynamics: 2 };
/** 每日构建只取主、次版本，免得每天重算；其间算法变了靠 `FORMAT` 作废 */
const CACHE_VERSION = isNightlyVersion(metadata.version)
  ? metadata.version.split('.', 2).join('.')
  : metadata.version;
/** 文件大小与修改时间（精确到秒）一次求出；方括号让缺的字段求成空串 */
const FILE_STAMP = '[%filesize%]|[%last_modified%]';

export interface StampHost {
  titleformat: Pick<typeof fb.titleformat, 'eval'>;
}

/** 同一混音的不同音质共用读数。普通立体声沿用原键，来源没有确认的混音不读写存档 */
async function identity(track: PcmTrack, host: StampHost): Promise<string | null> {
  const ref = onlineRefOf(track.path);
  if (ref) {
    const suffix = mixSuffix(track);
    return suffix === null ? null : `online:${onlineKey(ref)}${suffix}`;
  }
  if (!trackAbilities(track.path).decodesAudio) return null;
  const answer = await settle(() => host.titleformat.eval(FILE_STAMP, track.handle));
  if (!answer?.success || !answer.infoAvailable) return null;
  const [size, modified] = answer.result.split('|');
  return size && modified ? `file:${track.handle}|${size}|${modified}` : null;
}

async function digest(text: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function field(raw: unknown, key: string): unknown {
  return typeof raw === 'object' && raw !== null ? Reflect.get(raw, key) : undefined;
}

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const optional = (value: unknown): value is number | null => value === null || finite(value);

function pack(array: Float32Array | Float64Array): string {
  const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
  let text = '';
  for (let at = 0; at < bytes.length; at += 0x8000)
    text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}

function unpack(text: unknown, unit: number): ArrayBuffer | null {
  if (typeof text !== 'string') return null;
  let raw: string;
  try {
    raw = atob(text);
  } catch {
    return null;
  }
  if (raw.length % unit !== 0) return null;
  return Uint8Array.from(raw, (char) => char.charCodeAt(0)).buffer;
}

function floats32(text: unknown): Float32Array | null {
  const buffer = unpack(text, 4);
  const array = buffer && new Float32Array(buffer);
  return array?.every(Number.isFinite) ? array : null;
}

function floats64(text: unknown): Float64Array | null {
  const buffer = unpack(text, 8);
  const array = buffer && new Float64Array(buffer);
  return array?.every(Number.isFinite) ? array : null;
}

function writeHits(hits: DrumHits) {
  return { times: pack(hits.times), strengths: pack(hits.strengths) };
}

function writeAnalysis({ bands, beats, drums }: AnalysisResult): string {
  return JSON.stringify({
    low: pack(bands.low),
    mid: pack(bands.mid),
    high: pack(bands.high),
    weighted: pack(bands.weighted),
    beats: beats && {
      beats: pack(beats.beats),
      bpm: beats.bpm,
      confidence: beats.confidence,
      segments: beats.segments,
    },
    drums: drums && {
      ...writeHits(drums),
      details: drums.details && writeHits(drums.details),
    },
  });
}

function readBeats(raw: unknown): BeatTrack | null | undefined {
  if (raw === null) return null;
  const beats = floats64(field(raw, 'beats'));
  const bpm = field(raw, 'bpm');
  const confidence = field(raw, 'confidence');
  const list = field(raw, 'segments');
  if (!beats || !finite(bpm) || !finite(confidence) || !Array.isArray(list)) return undefined;
  if (beats.length < 2 || bpm <= 0 || confidence < 0 || !list.length) return undefined;
  if (beats.some((time, i) => time < 0 || (i > 0 && time <= beats[i - 1]))) return undefined;
  const segments: TempoSegment[] = [];
  for (const item of list) {
    const start = field(item, 'start');
    const tempo = field(item, 'bpm');
    if (!finite(start) || !finite(tempo) || tempo <= 0) return undefined;
    if (segments.length === 0 ? start !== 0 : start <= segments[segments.length - 1].start)
      return undefined;
    segments.push({ start, bpm: tempo });
  }
  return { beats, bpm, confidence, segments };
}

function readHits(raw: unknown): DrumHits | undefined {
  const times = floats64(field(raw, 'times'));
  const strengths = floats32(field(raw, 'strengths'));
  if (!times || !strengths || strengths.length !== times.length) return undefined;
  if (times.some((time, i) => time < 0 || (i > 0 && time <= times[i - 1]))) return undefined;
  if (strengths.some((strength) => strength < 0 || strength > 1)) return undefined;
  return { times, strengths };
}

function readDrums(raw: unknown): TrackDrums | null | undefined {
  if (raw === null) return null;
  const hits = readHits(raw);
  const other = field(raw, 'details');
  if (!hits || other === undefined) return hits;
  const details = readHits(other);
  return details && { ...hits, details };
}

function readAnalysis(raw: unknown): AnalysisResult | null {
  const [low, mid, high, weighted] = ['low', 'mid', 'high', 'weighted'].map((name) =>
    floats32(field(raw, name)),
  );
  if (!low?.length || !mid || !high || !weighted) return null;
  if (mid.length !== low.length || high.length !== low.length || weighted.length !== low.length)
    return null;
  const beats = readBeats(field(raw, 'beats'));
  const drums = readDrums(field(raw, 'drums'));
  if (beats === undefined || drums === undefined) return null;
  return { bands: { low, mid, high, weighted }, beats, drums };
}

function readDynamics(raw: unknown): TrackDynamics | null {
  const dynamicRange = field(raw, 'dynamicRange');
  const integrated = field(raw, 'integrated');
  const loudnessRange = field(raw, 'loudnessRange');
  const effectiveBits = field(raw, 'effectiveBits');
  const ceiling = field(raw, 'ceiling');
  const twin = field(raw, 'twin');
  const truePeak = field(raw, 'truePeak');
  const clips = field(raw, 'clips');
  const edges = field(raw, 'silence');
  const lead = field(edges, 'lead');
  const tail = field(edges, 'tail');
  const silence = finite(lead) && finite(tail) ? { lead, tail } : null;
  if (!optional(dynamicRange) || !optional(integrated) || !optional(loudnessRange)) return null;
  if (!optional(effectiveBits) || !optional(ceiling) || (edges !== null && !silence)) return null;
  if (!optional(truePeak) || !finite(clips) || typeof twin !== 'boolean') return null;
  return {
    dynamicRange,
    integrated,
    loudnessRange,
    silence,
    effectiveBits,
    twin,
    ceiling,
    truePeak,
    clips,
  };
}

function resultCache<T>(
  client: AnalysisCacheClient,
  host: StampHost,
  kind: keyof typeof FORMAT,
  write: (value: T) => string,
  read: (raw: unknown) => T | null,
): ResultCache<T> {
  return {
    async open(track, signal) {
      try {
        const id = await identity(track, host);
        if (!id) return null;
        // 响度用于实际播放时要匹配编码和样本表，不能复用同一首另一音质的峰值
        const key =
          kind === 'dynamics' && track.dynamicsKey
            ? track.dynamicsKey
            : await digest([FORMAT[kind], CACHE_VERSION, kind, id].join('\n'));
        const data = await client.get(key, signal);
        let value: T | null = null;
        try {
          value = data === null ? null : read(JSON.parse(data));
        } catch {
          // 解不开的当作没存过，算完覆盖
        }
        return {
          value,
          save(next) {
            const text = write(next);
            if (text.length <= ANALYSIS_CACHE_ENTRY_LIMIT)
              void client.put(key, text).catch(() => {});
          },
        };
      } catch {
        // 读不出不等于没存过：这一次照常计算，不写回
        return null;
      }
    },
  };
}

/** 整轨分析与量表读数的落盘缓存，存在本地服务里；`host` 用来求本地文件的大小与修改时间 */
export function createAnalysisResults(client: AnalysisCacheClient, host: StampHost = fb) {
  return {
    analysis: resultCache(client, host, 'analysis', writeAnalysis, readAnalysis),
    dynamics: resultCache<TrackDynamics>(
      client,
      host,
      'dynamics',
      (value) => JSON.stringify(value),
      readDynamics,
    ),
  };
}
