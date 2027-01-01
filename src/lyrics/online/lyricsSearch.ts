import { LYRICS_PRIORITY, type LyricsPriority } from '../lyricsPrefs.ts';
import { isWordLevel, type LyricsContent } from '../lyricsText.ts';
import { levelRank, rankCandidates, type MatchLevel, type MatchResult } from './lyricsMatch.ts';
import type { LyricsCandidate, LyricsQuery, LyricsSource, LyricsSourceId } from './lyricsSource.ts';
import { borrowTranslation, hasTranslation, lacksTranslation } from './lyricsTranslation.ts';

/** 一家取到的词 */
export interface FoundLyrics {
  readonly content: LyricsContent;
  readonly source: LyricsSourceId;
  readonly candidate: LyricsCandidate;
  readonly match: MatchResult;
}

export type SourceOutcome = FoundLyrics | 'missing' | 'failed';

/** 同一家里最多试几条候选：前一条取词答「没有」时换下一条 */
const FETCH_ATTEMPTS = 2;

/** 曲名去掉括号里的说明与客串 */
const shortTitle = (title: string) =>
  title
    .normalize('NFKC')
    .replace(/[([【][^)\]】]*[)\]】]/g, ' ')
    .replace(/\s(?:feat|ft|featuring)\b.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

/** 依次试的查询：原样的，曲名去掉说明的，再去掉艺人的。后两种只用来搜，候选仍与原样的查询比 */
function searchQueries(source: LyricsSource, query: LyricsQuery): readonly LyricsQuery[] {
  const title = shortTitle(query.title);
  if (!source.byKeywords || !title) return [query];
  return [
    query,
    ...(title === query.title ? [] : [{ ...query, title }]),
    { ...query, title, artists: [] },
  ];
}

/** 在一家里找：搜索、按分排候选、依次取词。中止答 null，其他抛错按失败处理 */
export async function searchSource(
  source: LyricsSource,
  query: LyricsQuery,
  minimum: MatchLevel,
  signal?: AbortSignal,
): Promise<SourceOutcome | null> {
  if (signal?.aborted) return null;
  try {
    let ranked: ReturnType<typeof rankCandidates> = [];
    for (const wanted of searchQueries(source, query)) {
      const found = await source.search(wanted, signal);
      if (signal?.aborted) return null;
      if (found === 'failed') return 'failed';
      ranked = rankCandidates(query, found, minimum);
      if (ranked.length > 0) break;
    }
    let failed = false;
    for (const { candidate, match } of ranked.slice(0, FETCH_ATTEMPTS)) {
      if (signal?.aborted) return null;
      const content = candidate.content ?? (await source.fetch(candidate, signal));
      if (signal?.aborted) return null;
      if (content === 'failed') failed = true;
      else if (content !== 'missing') return { content, source: source.id, candidate, match };
    }
    return failed ? 'failed' : 'missing';
  } catch {
    return signal?.aborted ? null : 'failed';
  }
}

const lineTexts = (content: LyricsContent): string[] =>
  content.kind === 'plain'
    ? [...content.lines]
    : content.lines.map((line) => line.words.map((word) => word.word).join(''));

/** 被打成星号的字数；酷狗等会把粗口换成 `*` */
const censoredCount = (content: LyricsContent) =>
  lineTexts(content).reduce((sum, text) => sum + (text.match(/\*/g)?.length ?? 0), 0);

export const lyricsCategory = (content: LyricsContent): Exclude<LyricsPriority, 'local'> =>
  isWordLevel(content) ? 'word' : content.kind === 'synced' ? 'line' : 'plain';

/** 没有译文的外文歌词先试着配上别家的译文，配不上时原样答回 */
function withTranslation(item: FoundLyrics, others: readonly FoundLyrics[]): FoundLyrics {
  if (!lacksTranslation(item.content)) return item;
  for (const other of others) {
    const content = hasTranslation(other.content)
      ? borrowTranslation(item.content, other.content)
      : null;
    if (content) return { ...item, content };
  }
  return item;
}

/**
 * 几家都取到时只留与最高匹配档相差不超过一档的，再按类别偏好选取
 * 同类别优先屏蔽字少、带译文的内容；仍相同时按来源顺序。`translated` 见 `OnlineSearchOptions`
 */
export function pickLyrics(
  found: readonly FoundLyrics[],
  order: readonly LyricsSourceId[],
  priority: readonly LyricsPriority[] = LYRICS_PRIORITY,
  translated = false,
): FoundLyrics | null {
  if (found.length === 0) return null;
  const top = Math.min(...found.map((item) => levelRank(item.match.level)));
  const position = (id: LyricsSourceId) => {
    const index = order.indexOf(id);
    return index < 0 ? order.length : index;
  };
  const line = priority.indexOf('line');
  const wordFirst = priority.indexOf('word') < line;
  const rank = ({ content }: FoundLyrics) => {
    const category = lyricsCategory(content);
    if (!translated || !wordFirst || !lacksTranslation(content)) return priority.indexOf(category);
    // 排在带译文的逐行词之后；都没有译文时仍是逐字在前
    return line + (category === 'word' ? 0.1 : 0.2);
  };
  const close = found.filter((item) => levelRank(item.match.level) <= top + 1);
  return (
    (translated ? close.map((item) => withTranslation(item, close)) : close).sort(
      (a, b) =>
        rank(a) - rank(b) ||
        censoredCount(a.content) - censoredCount(b.content) ||
        Number(hasTranslation(b.content)) - Number(hasTranslation(a.content)) ||
        position(a.source) - position(b.source),
    )[0] ?? null
  );
}

/** 按顺序找时，取到首选在线类别且没有屏蔽字，就不再问后面的来源 */
const satisfies = (item: FoundLyrics, priority: readonly LyricsPriority[]) =>
  lyricsCategory(item.content) === priority.find((value) => value !== 'local') &&
  censoredCount(item.content) === 0;

export interface OnlineSearchOptions {
  readonly priority?: readonly LyricsPriority[];
  /** `parallel` 同时问所有来源，取最好的；`sequential` 按来源顺序逐个问，够好就停 */
  readonly mode: 'parallel' | 'sequential';
  /**
   * 外文歌要译文：没有译文的逐字词不算够好，继续问后面的来源，并把别家的译文配上来；配不上时让带译文的逐行词优先
   */
  readonly translated?: boolean;
  readonly minimum: MatchLevel;
  /**
   * 备选来源，同样按顺序排：前面的来源一份都没取到时才问它们，取到了也不与前面的比
   * 用于自己再去问别家、只回一份的聚合服务，它交回的曲目信息不是出词那家的
   */
  readonly fallbacks?: readonly LyricsSource[];
  /** 换曲时中止：已发出的请求收不回，但不再发新的请求，结果答 null */
  readonly signal?: AbortSignal;
}

const bestOf = (
  outcomes: readonly SourceOutcome[],
  sources: readonly LyricsSource[],
  { priority, translated }: Pick<OnlineSearchOptions, 'priority' | 'translated'>,
) =>
  pickLyrics(
    outcomes.filter((outcome) => typeof outcome === 'object'),
    sources.map((source) => source.id),
    priority,
    translated,
  );

/** 按 `mode` 问一组来源，中止时答 null */
async function askSources(
  query: LyricsQuery,
  sources: readonly LyricsSource[],
  { mode, minimum, signal, translated, priority = LYRICS_PRIORITY }: OnlineSearchOptions,
): Promise<SourceOutcome[] | null> {
  if (signal?.aborted) return null;
  if (mode === 'parallel') {
    const outcomes = await Promise.all(
      sources.map((source) => searchSource(source, query, minimum, signal)),
    );
    return signal?.aborted ? null : outcomes.filter((outcome) => outcome !== null);
  }
  const outcomes: SourceOutcome[] = [];
  /** 已经取到首选类别的词，只差译文 */
  let wantsTranslation = false;
  for (const source of sources) {
    if (signal?.aborted) return null;
    if (wantsTranslation && source.untranslated) continue;
    const outcome = await searchSource(source, query, minimum, signal);
    if (outcome === null) return null;
    outcomes.push(outcome);
    if (typeof outcome !== 'object') continue;
    const best = bestOf(outcomes, sources, { priority, translated });
    if (best && satisfies(best, priority) && !(translated && lacksTranslation(best.content))) break;
    wantsTranslation ||= satisfies(outcome, priority);
  }
  return signal?.aborted ? null : outcomes;
}

/**
 * 在几家里找一首的词。`sources` 的顺序就是用户排的优先级。一份都没取到时：问过的来源全部失败答 `failed`，
 * 全部明确没有答 `missing`，有的失败、其余没有答 `incomplete`，不能当作没有这首的词记下来
 */
export async function searchOnline(
  query: LyricsQuery,
  sources: readonly LyricsSource[],
  options: OnlineSearchOptions,
): Promise<FoundLyrics | 'missing' | 'incomplete' | 'failed' | null> {
  const outcomes = await askSources(query, sources, options);
  if (!outcomes) return null;
  const best = bestOf(outcomes, sources, options);
  if (best) return best;
  const fallbacks = options.fallbacks ?? [];
  if (fallbacks.length > 0) {
    const more = await askSources(query, fallbacks, options);
    if (!more) return null;
    const backup = bestOf(more, fallbacks, options);
    if (backup) return backup;
    outcomes.push(...more);
  }
  if (!outcomes.includes('failed')) return 'missing';
  return outcomes.every((outcome) => outcome === 'failed') ? 'failed' : 'incomplete';
}
