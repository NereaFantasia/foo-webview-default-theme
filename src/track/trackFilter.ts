import { choice, choiceSet, textSet } from '../kit/jsonRead.ts';
import { recordOf } from '../kit/localPref.ts';
import {
  CONDITION_FIELDS,
  CONDITION_OPERATORS,
  conditionQuery,
  conditionKey,
  type ConditionField,
  type TrackCondition,
} from './trackConditions.ts';
import { presetOf, QUERY_PRESETS, type PresetId } from './queryPresets.ts';
import { EMPTY_QUERY_INPUT, readQueryInput, type QueryInput } from './queryInput.ts';
import { allOf, queryWords, wordsQuery, type QueryScope } from './trackQuery.ts';
import {
  EMPTY_TRACK_FACETS,
  TRACK_FACETS,
  trackFacetCount,
  trackFacetQueries,
  type TrackFacetSelection,
} from './trackFacets.ts';

/** 曲目集合的综合筛选条件（搜索词、预设芯片、分面选择与自定义条件）；随页面快照暂存，刷新后由快照交还 */
export interface TrackFilter extends QueryInput {
  readonly presets: ReadonlySet<PresetId>;
  readonly facets: TrackFacetSelection;
  readonly conditions: readonly TrackCondition[];
}

export const EMPTY_TRACK_FILTER: TrackFilter = {
  ...EMPTY_QUERY_INPUT,
  presets: new Set(),
  facets: EMPTY_TRACK_FACETS,
  conditions: [],
};

/** 聚合构建的曲目查询对象及来源信息，供页头与空状态呈现对应提示文案 */
export interface TrackQuery {
  /** 下发给宿主的查询表达式；无任何筛选条件时为 ALL */
  readonly query: string;
  /** 输入框是否处于高级查询模式（原生 fb2k 查询表达式） */
  readonly raw: boolean;
  /** 普通词条搜索模式下拆分并归一化为小写的关键词列表 */
  readonly words: readonly string[];
  /** 标记是否存在任意激活的筛选条件（搜索词、预设芯片、分面或自定义条件） */
  readonly filtered: boolean;
}

/** 聚合当前模式的搜索输入、预设芯片、分面及自定义条件生成最终查询对象；非活跃模式的草稿不参与计算 */
export function trackQueryOf(filter: TrackFilter, scope: QueryScope): TrackQuery {
  const raw = filter.mode === 'advanced' ? filter.advancedText.trim() : null;
  const words = raw === null ? queryWords(filter.text) : [];
  const box = raw ?? wordsQuery(words, scope);
  const presets = [...filter.presets].map((id) => presetOf(id).query);
  const parts = [
    box,
    ...presets,
    ...trackFacetQueries(filter.facets),
    ...filter.conditions.map((condition) => conditionQuery(condition) ?? 'NOT ALL'),
  ];
  const filtered =
    box !== '' ||
    filter.presets.size > 0 ||
    trackFacetCount(filter.facets) > 0 ||
    filter.conditions.length > 0;
  return { query: allOf(parts), raw: raw !== null, words, filtered };
}

export function sameTrackFilter(a: TrackFilter, b: TrackFilter): boolean {
  const sameSet = (x: ReadonlySet<string>, y: ReadonlySet<string>) =>
    x.size === y.size && [...x].every((value) => y.has(value));
  return (
    sameSet(new Set(a.conditions.map(conditionKey)), new Set(b.conditions.map(conditionKey))) &&
    a.text === b.text &&
    a.mode === b.mode &&
    a.advancedText === b.advancedText &&
    sameSet(a.presets, b.presets) &&
    sameSet(a.facets.genre, b.facets.genre) &&
    sameSet(a.facets.decade, b.facets.decade) &&
    sameSet(a.facets.artist, b.facets.artist) &&
    sameSet(a.facets.album, b.facets.album)
  );
}

function isConditionField(value: unknown): value is ConditionField {
  return typeof value === 'string' && Object.hasOwn(CONDITION_FIELDS, value);
}

function readCondition(value: unknown): TrackCondition | undefined {
  const { field, operator, value: text, end } = recordOf(value);
  if (!isConditionField(field) || typeof text !== 'string' || typeof end !== 'string')
    return undefined;
  const known = choice(CONDITION_OPERATORS[CONDITION_FIELDS[field].kind], operator);
  return known ? { field, operator: known, value: text, end } : undefined;
}

/**
 * 页面快照里的筛选条件写进刷新记录与读回：集合写成数组。认不出的预设、分面值与条件逐项丢掉，
 * 搜索框输入认不出时整份不要
 */
export const TRACK_FILTER_CODEC = {
  encode: (filter: TrackFilter): unknown => ({
    mode: filter.mode,
    text: filter.text,
    advancedText: filter.advancedText,
    presets: [...filter.presets],
    facets: Object.fromEntries(TRACK_FACETS.map((facet) => [facet, [...filter.facets[facet]]])),
    conditions: filter.conditions,
  }),
  decode(value: unknown): TrackFilter | undefined {
    const saved = recordOf(value);
    const input = readQueryInput(saved);
    const presets = choiceSet(
      QUERY_PRESETS.map((preset) => preset.id),
      saved.presets,
    );
    if (!input || !presets || !Array.isArray(saved.conditions)) return undefined;
    const facets = recordOf(saved.facets);
    const facet = (name: keyof TrackFacetSelection) => textSet(facets[name]) ?? new Set<string>();
    return {
      ...input,
      presets,
      facets: {
        genre: facet('genre'),
        decade: facet('decade'),
        artist: facet('artist'),
        album: facet('album'),
      },
      conditions: saved.conditions.flatMap((item: unknown) => readCondition(item) ?? []),
    };
  },
};
