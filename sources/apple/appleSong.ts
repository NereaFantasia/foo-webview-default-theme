import { MusicError } from '../../src/server/musicError.ts';
import {
  MUSIC_ABOUT_LIMIT,
  MUSIC_STAFF_LIMIT,
  MUSIC_TRAITS,
  readMusicKey,
  type MusicAbout,
  type MusicAnalysis,
  type MusicFacts,
  type MusicKey,
  type MusicStaff,
  type MusicTierSpec,
  type MusicTrait,
  type MusicVocalSpan,
} from '../../src/server/musicFacts.ts';
import {
  isInteger,
  isRecord,
  type MusicQuality,
  type MusicRef,
} from '../../src/server/musicObjects.ts';
import type { AppleHost } from './appleHost.ts';
import {
  APPLE_PLATFORM,
  appleArtists,
  appleArtwork,
  appleRef,
  clipText,
  isAppleCatalogId,
  readAppleEditions,
  readAppleGenres,
} from './appleRecords.ts';

const ROLE_LIMIT = 64;
/** 名单头像的取图尺寸 */
const AVATAR_SIZE = '144x144';
/** 普通无损与高解析无损以这个采样率为界，Hz */
const LOSSLESS_RATE = 48_000;
/** 同一首的资料留多久，毫秒。打开单曲页时制作名单与介绍几乎同时来取，共用一次请求 */
const SHARED_MS = 60_000;
const SHARED_KEPT = 8;

const VOCAL_LEVELS: Readonly<Record<string, number>> = {
  'very-low': 0.2,
  low: 0.4,
  medium: 0.6,
  high: 0.8,
  'very-high': 1,
};

const isNumber = (value: unknown): value is number => Number.isFinite(value);

/** 分析里的各项都分开头、主体、结尾三个值，取其中一个 */
const part = (value: unknown, name: 'main' | 'ending'): unknown =>
  isRecord(value) ? value[name] : undefined;

/** 头像。没有照片的人 Apple 按姓名生成一张字母图，这种图不用，由界面自己画 */
function avatarOf(image: unknown): string | null {
  if (isRecord(image) && typeof image.url === 'string' && image.url.includes('/image/thumb/gen/'))
    return null;
  return appleArtwork(image, AVATAR_SIZE);
}

/** 从歌曲资料的 `credits` 得出制作名单，保留 Apple 的分组。同一个人在几组里各有一条；没有人员时答 null */
export function readAppleFacts(value: unknown): MusicFacts | null {
  if (!isRecord(value) || !Array.isArray(value.credits)) return null;
  // 名单里的 ID 不是目录 ID，不能跳转。艺人与作曲者另有目录 ID，按姓名对上
  const refs = new Map<string, MusicRef>();
  for (const people of [value.composers, value.artists])
    for (const person of Array.isArray(people) ? people : []) {
      if (!isRecord(person) || typeof person.name !== 'string') continue;
      if (typeof person.id === 'string' && isAppleCatalogId(person.id))
        refs.set(person.name.trim().toLocaleLowerCase(), appleRef(person.id));
    }
  const staff: MusicStaff[] = [];
  for (const group of value.credits) {
    if (!isRecord(group) || !Array.isArray(group.people)) continue;
    const title = clipText(group.title, ROLE_LIMIT);
    for (const person of group.people) {
      if (!isRecord(person) || !Array.isArray(person.roles)) continue;
      const name = clipText(person.name);
      const roles = [...new Set(person.roles.flatMap((role) => clipText(role, ROLE_LIMIT) ?? []))];
      if (!name || !roles.length) continue;
      const avatar = avatarOf(person.image);
      staff.push({
        ref: refs.get(name.toLocaleLowerCase()) ?? null,
        name,
        roles,
        ...(title ? { group: title } : {}),
        ...(avatar ? { avatar } : {}),
      });
    }
  }
  return staff.length ? { staff: staff.slice(0, MUSIC_STAFF_LIMIT) } : null;
}

function readAnalysis(value: unknown, vocal: boolean): MusicAnalysis | null {
  if (!isRecord(value)) return null;
  const loudness = part(value.loudness, 'main');
  const reading = (name: string) =>
    isRecord(loudness) && isNumber(loudness[name]) ? loudness[name] : null;
  const key = readMusicKey(part(value.key, 'main'));
  const ending = readMusicKey(part(value.key, 'ending'));
  const same = (left: MusicKey, right: MusicKey) =>
    left.tonic === right.tonic && left.mode === right.mode;
  const traits: Partial<Record<MusicTrait, number>> = {};
  for (const trait of MUSIC_TRAITS) {
    const amount = part(value[trait], 'main');
    if (isNumber(amount)) traits[trait] = Math.min(1, Math.max(0, amount));
  }
  // 没有歌词内容的曲目也有很弱的人声时段，是误判
  const spans = vocal && Array.isArray(value.vocalActivity) ? value.vocalActivity : [];
  const vocals = spans.flatMap((span: unknown): MusicVocalSpan[] => {
    if (!isRecord(span)) return [];
    // 从头开始的一段没有起点
    const start = span.startInMilliseconds ?? 0;
    const end = span.endInMilliseconds;
    const level = VOCAL_LEVELS[String(span.strength)];
    return isNumber(start) && isNumber(end) && end > start && level !== undefined
      ? [{ start: start / 1000, end: end / 1000, level }]
      : [];
  });
  const seconds = (list: unknown) =>
    Array.isArray(list) ? list.filter(isNumber).map((time) => time / 1000) : [];
  const times = isRecord(value.beats) ? seconds(value.beats.beatsInMilliseconds) : [];
  const bars = isRecord(value.beats) ? seconds(value.beats.barsInMilliseconds) : [];
  return {
    ...(times.length > 1 && { beats: { times, bars } }),
    key,
    endKey: key && ending && !same(key, ending) ? ending : null,
    loudness: reading('value'),
    loudnessRange: reading('range'),
    truePeak: reading('peak'),
    traits,
    vocals,
  };
}

/** 清单里的各档归到通用档位，同一档位取规格最高的 */
export function readAppleSpecs(
  value: unknown,
): Partial<Record<MusicQuality, MusicTierSpec>> | null {
  if (!Array.isArray(value)) return null;
  const specs: Partial<Record<MusicQuality, MusicTierSpec>> = {};
  for (const item of value) {
    if (!isRecord(item)) continue;
    const { sampleRate, bitDepth, bitRate } = item;
    if (!isInteger(sampleRate, 1) || !isInteger(bitDepth, 1) || !isInteger(bitRate, 1)) continue;
    const quality = sampleRate > LOSSLESS_RATE ? 'flac24bit' : 'flac';
    const known = specs[quality];
    if (
      known &&
      (known.sampleRate > sampleRate ||
        (known.sampleRate === sampleRate && known.bitDepth >= bitDepth))
    )
      continue;
    specs[quality] = { sampleRate, bitDepth, kbps: Math.round(bitRate / 1000) };
  }
  return specs;
}

/** 从歌曲资料读出单曲页的介绍；`specs` 是另取的各档规格 */
export function readAppleAbout(
  value: unknown,
  specs: Partial<Record<MusicQuality, MusicTierSpec>> | null,
): MusicAbout | null {
  if (!isRecord(value)) return null;
  const album = isRecord(value.album) ? value.album : {};
  const albumArtists = appleArtists(album).map(({ name }) => name);
  const release = {
    label: clipText(album.label),
    isrc: clipText(value.isrc),
    upc: clipText(album.upc),
    copyright: clipText(album.copyright),
    ...(albumArtists.length ? { albumArtists } : {}),
  };
  const locale = clipText(value.locale, 32);
  const analysis = readAnalysis(value.analysis, locale !== 'zxx');
  const bpm = isRecord(value.analysis) ? part(value.analysis.bpm, 'main') : null;
  const editions = readAppleEditions(value);
  const composer = clipText(value.composer);
  return {
    genres: readAppleGenres(value.genres).slice(0, MUSIC_ABOUT_LIMIT),
    language: null,
    bpm: isNumber(bpm) && bpm >= 1 ? Math.round(bpm) : null,
    tags: [],
    screen: [],
    awards: [],
    similar: [],
    playlists: [],
    ...(locale ? { locale } : {}),
    ...(editions.length ? { editions } : {}),
    ...(composer ? { composer } : {}),
    ...(analysis ? { analysis } : {}),
    ...(Object.values(release).some(Boolean) ? { release } : {}),
    specs,
  };
}

/** 单曲页的制作名单与介绍 */
export function createAppleSong(
  host: AppleHost,
  storefrontOf: (signal: AbortSignal) => Promise<string>,
) {
  const shared = new Map<string, { readonly until: number; readonly raw: Promise<unknown> }>();

  function song(ref: MusicRef, signal: AbortSignal): Promise<unknown> {
    if (ref.platform !== APPLE_PLATFORM) return Promise.reject(new MusicError('unsupported'));
    if (!isAppleCatalogId(ref.id)) return Promise.reject(new MusicError('invalid-request'));
    const known = shared.get(ref.id);
    if (known && known.until > Date.now()) return known.raw;
    const raw = storefrontOf(signal).then((storefront) =>
      host.call('song', { kind: 'songs', id: ref.id, storefront }, signal),
    );
    const entry = { until: Date.now() + SHARED_MS, raw };
    shared.delete(ref.id);
    shared.set(ref.id, entry);
    for (const old of shared.keys()) if (shared.size > SHARED_KEPT) shared.delete(old);
    raw.catch(() => {
      if (shared.get(ref.id) === entry) shared.delete(ref.id);
    });
    return raw;
  }

  return {
    async facts(ref: MusicRef, signal: AbortSignal): Promise<MusicFacts> {
      const parsed = readAppleFacts(await song(ref, signal));
      if (!parsed) throw new MusicError('not-found');
      return parsed;
    },
    async about(ref: MusicRef, signal: AbortSignal): Promise<MusicAbout> {
      const raw = await song(ref, signal);
      const manifest = isRecord(raw) ? clipText(raw.manifest) : null;
      const hiRes =
        isRecord(raw) && Array.isArray(raw.traits) && raw.traits.includes('hi-res-lossless');
      // 规格取不到时其余内容照常显示
      const specs = manifest
        ? await host
            .call('variants', { id: ref.id, manifest, hiRes }, signal)
            .then(readAppleSpecs, () => null)
        : {};
      signal.throwIfAborted();
      const parsed = readAppleAbout(raw, specs);
      if (!parsed) throw new MusicError('invalid-upstream');
      return parsed;
    },
    /** Apple 标的整曲响度与真峰值，缺一项就答 null */
    async loudness(ref: MusicRef, signal: AbortSignal) {
      const raw = await song(ref, signal);
      const analysis = isRecord(raw) ? readAnalysis(raw.analysis, false) : null;
      return analysis && analysis.loudness !== null && analysis.truePeak !== null
        ? { integrated: analysis.loudness, truePeak: analysis.truePeak }
        : null;
    },
    clear(): void {
      shared.clear();
    },
  };
}
