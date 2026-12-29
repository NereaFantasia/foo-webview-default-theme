/** 整轨分析缓存的请求动作；页面与后端共用，路径是 `/analysis/<动作>`。`stats` 答 `StoreUsage` */
export const ANALYSIS_CACHE_ACTIONS = ['get', 'put', 'stats', 'clear'] as const;
export type AnalysisCacheAction = (typeof ANALYSIS_CACHE_ACTIONS)[number];

/** 缓存键由页面按曲目身份与结果种类取 SHA-256，后端只把它当不透明的串 */
export const ANALYSIS_CACHE_KEY = /^[0-9a-f]{64}$/;
/** Apple 歌曲的响度键由后端按实际音轨签发，中间一段在切换账号时失效 */
export const APPLE_DYNAMICS_KEY = /^am-d1\.[0-9a-f]{16}\.[0-9a-f]{64}$/;
/** 单条结果的上限，字符数；超出的不写 */
export const ANALYSIS_CACHE_ENTRY_LIMIT = 2_000_000;
/** 请求体的字节上限：结果之外留出键与字段名的余量 */
export const ANALYSIS_CACHE_BODY_LIMIT = ANALYSIS_CACHE_ENTRY_LIMIT + 4096;

/** `get` 的应答：`data` 为 null 是没存过 */
export function readAnalysisCacheGet(raw: unknown): { readonly data: string | null } | null {
  const data = typeof raw === 'object' && raw !== null ? Reflect.get(raw, 'data') : undefined;
  return typeof data === 'string' || data === null ? { data } : null;
}
