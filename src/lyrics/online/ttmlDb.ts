import { parseLyricsText } from '../lyricsText.ts';
import { asList, asText, field, lyricsGet, type LyricsHttpHost } from './lyricsHttp.ts';
import { compareTrack, DEFAULT_MINIMUM, levelRank, type MatchLevel } from './lyricsMatch.ts';
import {
  knownCandidate,
  type LyricsCandidate,
  type LyricsQuery,
  type LyricsSource,
} from './lyricsSource.ts';

/** AMLL TTML DB：社区贡献的 TTML 逐字词，CC0。没有搜索接口，整份索引取回来在本地匹配 */
const BASE_URL = 'https://raw.githubusercontent.com/amll-dev/amll-ttml-db/main';
const INDEX_URL = `${BASE_URL}/metadata/raw-lyrics-index.jsonl`;
/** 一次搜索最多交出几条候选，按匹配分从高到低取 */
const SEARCH_LIMIT = 10;
/** 认同一首用的平台 id，按这个顺序取第一个有的 */
const ID_KEYS = ['ncmMusicId', 'qqMusicId', 'appleMusicId', 'spotifyId'] as const;
/**
 * 连着匹配多久就让出主线程（毫秒）。索引有几千首，一口气匹配完要几十毫秒，切歌时正在播的动画会卡住；
 * 分段之间切走了，搜索就此中止
 */
const SLICE_MS = 3;

interface IndexEntry {
  /** 第一个是正式曲名，其余是别名 */
  readonly titles: readonly string[];
  readonly artists: readonly string[];
  readonly album: string;
  /** `raw-lyrics/` 下的文件名，以提交时的毫秒时间戳开头 */
  readonly file: string;
  /** 网易云曲目 ID，没标时为空串 */
  readonly ncmId: string;
  /** QQ 音乐曲目 ID（mid），没标时为空串 */
  readonly qqId: string;
  /** Apple 曲目 ID；同一首在 Apple 有几次发行，就可能标几个 */
  readonly appleIds: readonly string[];
  /** 提交时间，毫秒 */
  readonly stamp: number;
}

/** 索引的一行：`metadata` 是「键, 值数组」的列表，`rawLyricFile` 是文件名。缺曲名或文件名的行不要 */
function entryOf(line: string): { entry: IndexEntry; song: string } | null {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  const file = asText(field(value, 'rawLyricFile'));
  const meta = new Map<string, string[]>();
  for (const pair of asList(field(value, 'metadata'))) {
    if (!Array.isArray(pair) || typeof pair[0] !== 'string') continue;
    meta.set(pair[0], asList(pair[1]).map(asText).filter(Boolean));
  }
  const titles = meta.get('musicName') ?? [];
  if (!file || titles.length === 0) return null;
  const artists = meta.get('artists') ?? [];
  const id = ID_KEYS.map((key) => meta.get(key)?.[0]).find(Boolean);
  return {
    entry: {
      titles,
      artists,
      album: meta.get('album')?.[0] ?? '',
      file,
      ncmId: meta.get('ncmMusicId')?.[0] ?? '',
      qqId: meta.get('qqMusicId')?.[0] ?? '',
      appleIds: meta.get('appleMusicId') ?? [],
      stamp: Number.parseInt(file, 10) || 0,
    },
    song: id ? `id:${id}` : `name:${titles[0] ?? ''}\n${artists.join('\n')}`,
  };
}

/** 同一首会被多次提交修订：按平台 id（没有时按曲名加艺人）认成同一首，只留最新提交的一份 */
function parseIndex(text: string): IndexEntry[] {
  const latest = new Map<string, IndexEntry>();
  for (const line of text.split('\n')) {
    const parsed = line.trim() ? entryOf(line) : null;
    if (!parsed) continue;
    const kept = latest.get(parsed.song);
    if (!kept || parsed.entry.stamp >= kept.stamp) latest.set(parsed.song, parsed.entry);
  }
  return [...latest.values()];
}

interface Ranked {
  readonly candidate: LyricsCandidate;
  readonly score: number;
  readonly level: MatchLevel;
}

/** 一条索引按曲名与各个别名分别打分，取分最高的那个名字作候选的曲名；一个都对不上答 null */
function bestCandidateOf(query: LyricsQuery, entry: IndexEntry): Ranked | null {
  let best: Ranked | null = null;
  for (const title of entry.titles) {
    const candidate: LyricsCandidate = {
      source: 'ttmlDb',
      ref: entry.file,
      title,
      artists: entry.artists,
      album: entry.album,
      durationMs: 0,
    };
    if (query.keywords) {
      const text = [title, ...entry.artists, entry.album].join(' ').normalize('NFKC').toLowerCase();
      const terms = query.keywords.normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean);
      if (!terms.every((term) => text.includes(term))) continue;
    }
    const match = compareTrack(query, candidate);
    if ((query.keywords || match.level !== 'none') && (!best || match.points > best.score)) {
      best = { candidate, score: match.points, level: match.level };
    }
  }
  return best;
}

/**
 * 标了其中一个 Apple 曲目 ID 的歌词。一个 ID 会标在几份词上，取名字最接近的，同样接近时取最新提交的
 */
function byAppleId(
  query: LyricsQuery,
  entries: readonly IndexEntry[],
  ids: readonly string[],
): IndexEntry | null {
  const score = (entry: IndexEntry) => bestCandidateOf(query, entry)?.score ?? 0;
  return (
    entries
      .filter((entry) => entry.appleIds.some((id) => ids.includes(id)))
      .sort((a, b) => score(b) - score(a) || b.stamp - a.stamp)[0] ?? null
  );
}

/**
 * 索引约 1.6 MB，每个来源实例只取一次，之后的搜索都用它；没取到（网络失败、不是索引内容）时不记住，
 * 下一次搜索再取。索引里没有时长，候选的时长记 0，匹配时不计这一项
 *
 * `identify` 答一首歌的 Apple 曲目 ID，失败时拒绝。只在自动匹配按名字找不到时才问，用来认出标签是译名或
 * 罗马字的曲目。不让 ID 优先于名字：库里有少数 ID 标在了另一首歌上
 */
export function createTtmlDbSource(
  host: LyricsHttpHost,
  identify?: (query: LyricsQuery, signal?: AbortSignal) => Promise<readonly string[]>,
): LyricsSource {
  let index: Promise<IndexEntry[] | null> | null = null;

  async function loadIndex(): Promise<IndexEntry[] | null> {
    const pending = (index ??= lyricsGet(host, INDEX_URL).then((answer) => {
      const entries = answer?.status === 200 ? parseIndex(answer.body) : [];
      return entries.length > 0 ? entries : null;
    }));
    const entries = await pending;
    if (entries === null && index === pending) index = null;
    return entries;
  }

  return {
    id: 'ttmlDb',
    async search(query: LyricsQuery, signal?: AbortSignal) {
      if (signal?.aborted) return 'failed';
      // 索引由同时搜索的曲目共用；中止本次搜索不丢掉仍可供其他搜索使用的索引
      const entries = await loadIndex();
      if (!entries || signal?.aborted) return 'failed';
      // 网易云与 QQ 音乐的在线曲目先按 ID 找；库里没标这个 ID 时照旧按名字匹配
      const { neteaseId, qqId } = query.keywords ? {} : query;
      const exact = entries.find(
        (entry) => (neteaseId && entry.ncmId === neteaseId) || (qqId && entry.qqId === qqId),
      );
      if (exact) return [knownCandidate('ttmlDb', exact.file, query)];
      const ranked: Ranked[] = [];
      let until = performance.now() + SLICE_MS;
      for (const entry of entries) {
        if (performance.now() > until) {
          await new Promise((resolve) => setTimeout(resolve, 0));
          if (signal?.aborted) return 'failed';
          until = performance.now() + SLICE_MS;
        }
        const best = bestCandidateOf(query, entry);
        if (best) ranked.push(best);
      }
      const named = ranked
        .sort((a, b) => b.score - a.score)
        .slice(0, SEARCH_LIMIT)
        .map((item) => item.candidate);
      const enough = levelRank(DEFAULT_MINIMUM);
      if (!identify || query.keywords || ranked.some((item) => levelRank(item.level) <= enough))
        return named;
      const ids = await identify(query, signal).catch(() => null);
      if (!ids || signal?.aborted) return 'failed';
      const hit = byAppleId(query, entries, ids);
      return hit ? [knownCandidate('ttmlDb', hit.file, query)] : named;
    },
    async fetch(candidate: LyricsCandidate, signal?: AbortSignal) {
      const answer = await lyricsGet(
        host,
        `${BASE_URL}/raw-lyrics/${encodeURIComponent(candidate.ref)}`,
        undefined,
        signal,
      );
      if (answer?.status === 404) return 'missing';
      if (answer?.status !== 200) return 'failed';
      return parseLyricsText(answer.body) ?? 'failed';
    },
  };
}
