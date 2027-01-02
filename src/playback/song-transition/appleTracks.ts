import { isRecord, type MusicRef } from '../../server/musicObjects.ts';
import { readOnlineAddress } from '../../server/onlineAddress.ts';
import type { MusicClient } from '../musicClient.ts';
import { appleOffset } from './appleAlignment.ts';
import { withBeats } from './appleBeats.ts';
import type { AnalysedTrack } from './autoMix.ts';
import { LEVEL_RATE, type Excerpt } from './transitionMix.ts';

/** 留最近几首的分析：这一首的分析在它还是下一首时已经取过 */
const KEPT = 4;
/** 超过这么久没有答复就不等，照没有分析处理，毫秒 */
const TIMEOUT_MS = 15_000;

interface Named {
  readonly handle: string;
  readonly path: string;
  readonly title: string;
  readonly artist: string;
  readonly duration: number;
}

/**
 * 歌曲的 Apple 分析。要装有 Apple Music 模块。在线播放与下载来的 Apple 曲目按 ID 取，其余的把曲名与艺人发给 Apple，
 * 在目录里找同一首
 */
export interface AppleTracks {
  /** 找不到同一首、取不到或不是同一个版本时为 null。`excerpt` 是这一首里要用来过渡的那一段 */
  read(track: Named, excerpt: Excerpt): Promise<AnalysedTrack | null>;
}

type Found = Omit<AnalysedTrack, 'offset'> | null;

/** Apple 曲风「中国音乐」的编号 */
const CHINESE_MUSIC = '1232';

/**
 * 去掉附带的「中国音乐」。国语流行的歌有的带、有的不带，带着它时规划器整首不叠。
 * 带着它下面的细分曲风（如中国古典）时原样交回
 */
function withoutChineseTag(song: unknown): unknown {
  const relationships = isRecord(song) ? song.relationships : null;
  const genres = isRecord(relationships) ? relationships['raw-genres'] : null;
  if (!isRecord(song) || !isRecord(relationships) || !isRecord(genres)) return song;
  const all: unknown[] = Array.isArray(genres.data) ? genres.data : [];
  const parentOf = (genre: unknown) =>
    isRecord(genre) && isRecord(genre.attributes) ? genre.attributes.parentId : null;
  if (all.some((genre) => parentOf(genre) === CHINESE_MUSIC)) return song;
  const data = all.filter((genre) => !isRecord(genre) || genre.id !== CHINESE_MUSIC);
  return { ...song, relationships: { ...relationships, 'raw-genres': { ...genres, data } } };
}

/** 读出同一首的分析；目录里没有时 `found` 为 null，答复不成形时答 null */
function readAnswer(value: unknown): { readonly found: Found } | null {
  if (!isRecord(value)) return null;
  const { match } = value;
  if (match === null) return { found: null };
  if (!isRecord(match) || !Number.isFinite(match.durationMs)) return null;
  const { audio, flex = null, song = null, durationMs } = match;
  return {
    found: {
      audio: withBeats(audio, flex),
      flex,
      song: withoutChineseTag(song),
      durationMs: Number(durationMs),
    },
  };
}

/**
 * `installed` 说明此刻装没装 Apple Music 模块，没装时不查询。`downloadedFrom` 答本地文件是从哪个平台的哪一首下载来的
 */
export function createAppleTracks(
  client: Pick<MusicClient, 'apple'>,
  installed: () => boolean,
  downloadedFrom: (track: Named) => Promise<MusicRef | null>,
): AppleTracks {
  const known = new Map<string, Promise<Found>>();

  async function ask(track: Named): Promise<Found> {
    const { title, artist, duration } = track;
    const ref = readOnlineAddress(track.path)?.ref ?? (await downloadedFrom(track));
    const song = { title, artist, durationMs: Math.round(duration * 1000) };
    const input = ref?.platform === 'am' ? { ...song, id: ref.id } : song;
    return (await client.apple('transition', input, readAnswer, { timeoutMs: TIMEOUT_MS })).found;
  }

  function find(track: Named): Promise<Found> {
    const { handle } = track;
    const kept = known.get(handle);
    known.delete(handle);
    const asked = kept ?? ask(track);
    known.set(handle, asked);
    asked.catch(() => {
      if (known.get(handle) === asked) known.delete(handle);
    });
    for (const old of known.keys()) if (known.size > KEPT) known.delete(old);
    return asked;
  }

  return {
    async read(track, { samples, start }) {
      if (!track.title || !installed()) return null;
      const found = await find(track).catch(() => null);
      if (!found) return null;
      const offset = appleOffset(found.audio, samples, LEVEL_RATE, start);
      return offset === null ? null : { ...found, offset };
    },
  };
}
