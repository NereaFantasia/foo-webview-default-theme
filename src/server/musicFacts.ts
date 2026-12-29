import {
  isHttpUrl,
  isInteger,
  isRecord,
  isText,
  MUSIC_QUALITIES,
  readMusicPlaylist,
  readMusicRef,
  readMusicTrack,
  type MusicArtistCredit,
  type MusicPlaylist,
  type MusicQuality,
  type MusicTrack,
} from './musicObjects.ts';

/** 制作名单最多带这么多人 */
export const MUSIC_STAFF_LIMIT = 60;

/** 制作名单里的一个人；`roles` 是平台给的角色名，同一个人的几个角色合在一条里 */
export interface MusicStaff extends Pick<MusicArtistCredit, 'ref' | 'name' | 'avatar'> {
  readonly roles: readonly string[];
  /** 平台给名单分的组，如「作曲和作词」；同一个人在几组里各有一条。平台不分组时省略 */
  readonly group?: string;
}

/** 一首在线曲目的资料。没取到的项为 null，平台没有的项省略 */
export interface MusicFacts {
  /** 喜欢这首的人数 */
  readonly likes?: number | null;
  readonly comments?: number | null;
  readonly staff: readonly MusicStaff[] | null;
}

function readStaff(raw: unknown): MusicStaff | null {
  if (!isRecord(raw) || !isText(raw.name) || !Array.isArray(raw.roles)) return null;
  const roles = raw.roles.filter((role): role is string => isText(role, 64));
  const ref = raw.ref === null ? null : readMusicRef(raw.ref);
  if (!roles.length || (raw.ref !== null && !ref)) return null;
  return {
    ref,
    name: raw.name,
    roles,
    ...(isText(raw.group, 64) ? { group: raw.group } : {}),
    ...(isHttpUrl(raw.avatar) ? { avatar: raw.avatar } : {}),
  };
}

/** 校验来源包与后端的答复；坏的人员略去，整体不是答复的形状时答 null */
export function readMusicFacts(raw: unknown): MusicFacts | null {
  if (!isRecord(raw)) return null;
  const { likes, comments, staff } = raw;
  const count = (value: unknown) => value === undefined || value === null || isInteger(value);
  if (!count(likes) || !count(comments)) return null;
  if (staff !== null && !Array.isArray(staff)) return null;
  return {
    ...(likes === undefined ? {} : { likes }),
    ...(comments === undefined ? {} : { comments }),
    staff: staff && staff.flatMap((item) => readStaff(item) ?? []).slice(0, MUSIC_STAFF_LIMIT),
  };
}

export const MUSIC_TRAITS = [
  'energy',
  'danceability',
  'valence',
  'melodicness',
  'acousticness',
] as const;
export type MusicTrait = (typeof MUSIC_TRAITS)[number];

export interface MusicKey {
  /** 主音：C 到 B，升降号写成 `#` 与 `b` */
  readonly tonic: string;
  readonly mode: 'major' | 'minor';
}

/** 一段人声，起止是秒，`level` 是强弱，0 到 1 */
export interface MusicVocalSpan {
  readonly start: number;
  readonly end: number;
  readonly level: number;
}

/** 平台对音频的分析。没有给的项为 null 或空 */
export interface MusicAnalysis {
  readonly key: MusicKey | null;
  /** 结尾的调性，与 `key` 相同时为 null */
  readonly endKey: MusicKey | null;
  /** 整体响度，LUFS */
  readonly loudness: number | null;
  /** 响度范围，LU */
  readonly loudnessRange: number | null;
  /** 真峰值，dBTP */
  readonly truePeak: number | null;
  /** 0 到 1 */
  readonly traits: Readonly<Partial<Record<MusicTrait, number>>>;
  readonly vocals: readonly MusicVocalSpan[];
  /** 逐拍与逐小节起点在曲目里的时刻，秒，递增；平台没给时省略 */
  readonly beats?: { readonly times: readonly number[]; readonly bars: readonly number[] };
}

/** 发行信息，原样显示 */
export interface MusicRelease {
  readonly label: string | null;
  readonly isrc: string | null;
  readonly upc: string | null;
  readonly copyright: string | null;
  /** 所属专辑的艺人署名；平台没给或没有所属专辑时省略 */
  readonly albumArtists?: readonly string[];
}

/** 一档无损音质的规格 */
export interface MusicTierSpec {
  /** Hz */
  readonly sampleRate: number;
  readonly bitDepth: number;
  /** 平均码率 */
  readonly kbps: number;
}

/** 百科里每一类最多几条，相似歌曲与相关歌单各最多几项 */
export const MUSIC_ABOUT_LIMIT = 20;

/** 平台对一首曲目的介绍，单曲页用；平台没写的为空或 null。文字都是平台原文 */
export interface MusicAbout {
  readonly genres: readonly string[];
  readonly language: string | null;
  /** 平台标的速度，每分钟拍数 */
  readonly bpm: number | null;
  /** 场景、情绪一类的标签 */
  readonly tags: readonly string[];
  /** 使用过这首曲目的影视与节目 */
  readonly screen: readonly string[];
  readonly awards: readonly string[];
  readonly similar: readonly MusicTrack[];
  readonly playlists: readonly MusicPlaylist[];
  /** 歌词的语言，BCP 47；没有歌词内容的是 `zxx`。平台给的是文字时在 `language` 里 */
  readonly locale?: string;
  /** 平台另有的版本或母带标记，如 Dolby Atmos；不代表能播放 */
  readonly editions?: readonly string[];
  /** 作曲署名，平台给的整串原文；平台不给时省略 */
  readonly composer?: string;
  readonly analysis?: MusicAnalysis;
  readonly release?: MusicRelease;
  /** 各档无损音质的实际规格，不在表里的档位平台没有。没取到时为 null，平台不报时省略 */
  readonly specs?: Readonly<Partial<Record<MusicQuality, MusicTierSpec>>> | null;
}

export function readMusicKey(raw: unknown): MusicKey | null {
  if (!isRecord(raw) || typeof raw.tonic !== 'string' || !/^[A-G][b#]?$/.test(raw.tonic))
    return null;
  return raw.mode === 'major' || raw.mode === 'minor' ? { tonic: raw.tonic, mode: raw.mode } : null;
}

/** 一首曲目里人声时段的上限 */
const VOCALS_LIMIT = 1000;

const isRatio = (value: unknown): value is number =>
  typeof value === 'number' && value >= 0 && value <= 1;

/** 一首最多收多少个时刻：一小时的长曲约一万多拍 */
const BEATS_LIMIT = 20_000;

/** 递增的非负秒数，有一项不对就整列不要 */
function readTimes(raw: unknown): number[] | null {
  if (!Array.isArray(raw) || raw.length > BEATS_LIMIT) return null;
  const times = raw.filter(
    (time): time is number => typeof time === 'number' && Number.isFinite(time) && time >= 0,
  );
  const rising = times.every((time, index) => index === 0 || time > times[index - 1]);
  return times.length === raw.length && rising ? times : null;
}

function readBeats(raw: unknown): MusicAnalysis['beats'] | null {
  if (!isRecord(raw)) return null;
  const times = readTimes(raw.times);
  const bars = readTimes(raw.bars);
  return times && times.length > 1 && bars ? { times, bars } : null;
}

function readAnalysis(raw: unknown): MusicAnalysis | null {
  if (!isRecord(raw)) return null;
  const number = (value: unknown) =>
    typeof value === 'number' && Number.isFinite(value) ? value : null;
  const traits: Partial<Record<MusicTrait, number>> = {};
  for (const trait of MUSIC_TRAITS) {
    const value = isRecord(raw.traits) ? raw.traits[trait] : undefined;
    if (isRatio(value)) traits[trait] = value;
  }
  const beats = readBeats(raw.beats);
  return {
    ...(beats && { beats }),
    key: readMusicKey(raw.key),
    endKey: readMusicKey(raw.endKey),
    loudness: number(raw.loudness),
    loudnessRange: number(raw.loudnessRange),
    truePeak: number(raw.truePeak),
    traits,
    vocals: (Array.isArray(raw.vocals) ? raw.vocals : [])
      .flatMap((span: unknown): MusicVocalSpan[] => {
        if (!isRecord(span)) return [];
        const start = number(span.start);
        const end = number(span.end);
        return start !== null && end !== null && start >= 0 && end > start && isRatio(span.level)
          ? [{ start, end, level: span.level }]
          : [];
      })
      .slice(0, VOCALS_LIMIT),
  };
}

function readSpecs(raw: unknown): NonNullable<MusicAbout['specs']> {
  const specs: Partial<Record<MusicQuality, MusicTierSpec>> = {};
  for (const quality of MUSIC_QUALITIES) {
    const spec = isRecord(raw) ? raw[quality] : undefined;
    if (!isRecord(spec)) continue;
    const { sampleRate, bitDepth, kbps } = spec;
    if (isInteger(sampleRate, 1) && isInteger(bitDepth, 1) && isInteger(kbps, 1))
      specs[quality] = { sampleRate, bitDepth, kbps };
  }
  return specs;
}

function readRelease(raw: unknown): MusicRelease | null {
  if (!isRecord(raw)) return null;
  const text = (value: unknown) => (isText(value) ? value : null);
  const albumArtists = Array.isArray(raw.albumArtists)
    ? raw.albumArtists.filter((item): item is string => isText(item, 200)).slice(0, 100)
    : [];
  return {
    label: text(raw.label),
    isrc: text(raw.isrc),
    upc: text(raw.upc),
    copyright: text(raw.copyright),
    ...(albumArtists.length ? { albumArtists } : {}),
  };
}

/** 校验来源包与后端的答复；坏的条目略去，整体不是答复的形状时答 null */
export function readMusicAbout(raw: unknown): MusicAbout | null {
  if (!isRecord(raw)) return null;
  const list = <T>(value: unknown, read: (item: unknown) => T | null): readonly T[] =>
    (Array.isArray(value) ? value : [])
      .flatMap((item) => read(item) ?? [])
      .slice(0, MUSIC_ABOUT_LIMIT);
  const texts = (value: unknown) => list(value, (item) => (isText(item, 200) ? item : null));
  const editions = texts(raw.editions);
  const analysis = readAnalysis(raw.analysis);
  const release = readRelease(raw.release);
  return {
    genres: texts(raw.genres),
    language: isText(raw.language, 64) ? raw.language : null,
    bpm: isInteger(raw.bpm, 1) ? raw.bpm : null,
    tags: texts(raw.tags),
    screen: texts(raw.screen),
    awards: texts(raw.awards),
    similar: list(raw.similar, readMusicTrack),
    playlists: list(raw.playlists, readMusicPlaylist),
    ...(isText(raw.locale, 32) ? { locale: raw.locale } : {}),
    ...(editions.length ? { editions } : {}),
    ...(isText(raw.composer) ? { composer: raw.composer } : {}),
    ...(analysis ? { analysis } : {}),
    ...(release ? { release } : {}),
    ...(raw.specs === undefined ? {} : { specs: raw.specs === null ? null : readSpecs(raw.specs) }),
  };
}

/** 随已下载曲目持久化的单曲附带资料（声学分析、节拍、制作名单、语种与母带标记） */
export interface SavedTrackDetails {
  readonly about: MusicAbout | null;
  readonly facts: MusicFacts | null;
}

/** 剥离易过期的在线列表、流规格与互动计数，只保留适合随本地曲目长期留存的内容 */
export function slimSavedTrackDetails(details: SavedTrackDetails): SavedTrackDetails | null {
  let about: MusicAbout | null = null;
  if (details.about) {
    const { genres, language, bpm, tags, screen, awards, locale, editions, analysis, release } =
      details.about;
    const hasContent =
      genres.length > 0 ||
      language !== null ||
      bpm !== null ||
      tags.length > 0 ||
      screen.length > 0 ||
      awards.length > 0 ||
      Boolean(locale) ||
      Boolean(editions?.length) ||
      Boolean(analysis) ||
      Boolean(release);
    if (hasContent) {
      about = {
        genres,
        language,
        bpm,
        tags,
        screen,
        awards,
        similar: [],
        playlists: [],
        ...(locale ? { locale } : {}),
        ...(editions?.length ? { editions } : {}),
        ...(analysis ? { analysis } : {}),
        ...(release ? { release } : {}),
      };
    }
  }
  const staff = details.facts?.staff;
  const facts: MusicFacts | null = staff && staff.length > 0 ? { staff } : null;
  return about || facts ? { about, facts } : null;
}

/** 校验持久化与接口传输的曲目附带资料；两项均无效或为空时答 null */
export function readSavedTrackDetails(raw: unknown): SavedTrackDetails | null {
  if (!isRecord(raw)) return null;
  const about = raw.about === null || raw.about === undefined ? null : readMusicAbout(raw.about);
  const facts = raw.facts === null || raw.facts === undefined ? null : readMusicFacts(raw.facts);
  if (
    (raw.about !== null && raw.about !== undefined && !about) ||
    (raw.facts !== null && raw.facts !== undefined && !facts)
  )
    return null;
  return about || facts ? { about, facts } : null;
}
