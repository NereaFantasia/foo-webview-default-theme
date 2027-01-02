import { MusicError } from '../../src/server/musicError.ts';
import { isRecord } from '../../src/server/musicObjects.ts';
import type { AppleHost } from './appleHost.ts';

/** 账号所在地区没有这首时再找的地区 */
const MORE_STOREFRONTS = ['jp', 'us'];
/** 时长相差超过这么多就不是同一个版本，毫秒。片尾留白长短不一，不能要求一致 */
const SAME_LENGTH_MS = 6000;

/** 只比曲名的主要部分：括号里的版本说明各家写法不同，版本由调用方按响度曲线核对 */
const nameKey = (title: string) =>
  title
    .normalize('NFKC')
    .replace(/(?<=.)[([【].*$/su, '')
    .replace(/[^\p{L}\p{N}]+/gu, '')
    .toLowerCase();

export interface AppleTransitionQuery {
  /** Apple 目录里的歌曲 ID。给了就先取这一首，这个地区没有它时再按曲名找 */
  readonly id?: string;
  readonly title: string;
  readonly artist: string;
  readonly durationMs: number;
}

/** 取安排过渡要的分析：给了 ID 的取那一首，没给或取不到的在目录里找同一首。各地区都没有时 `match` 为 null */
export async function findAppleTransition(
  host: Pick<AppleHost, 'call'>,
  storefront: string,
  { id: known, title, artist, durationMs }: AppleTransitionQuery,
  signal: AbortSignal,
): Promise<{ readonly match: object | null }> {
  const analysisOf = async (place: string, id: string, length: number) => {
    const song = { kind: 'songs', storefront: place, id };
    const analysis = await host.call('transition', song, signal);
    return isRecord(analysis) ? { match: { ...analysis, durationMs: length } } : null;
  };
  if (known) {
    const found = await analysisOf(storefront, known, durationMs).catch((error: unknown) => {
      if (error instanceof MusicError && error.code === 'not-found') return null;
      throw error;
    });
    if (found) return found;
  }
  const name = nameKey(title);
  // 几位艺人一起查时，目录常常一首也找不到
  const first = artist.split(/[,、;]/)[0]?.trim() ?? '';
  // 同人音乐在目录里常署社团名，文件里写的是编曲或演唱者，带上艺人就查不到。只按曲名找到的可能是同名的另一首，
  // 由页面比对响度认出
  const queries = new Set([`${title} ${first}`.trim(), title]);
  for (const query of queries) {
    for (const place of new Set([storefront, ...MORE_STOREFRONTS])) {
      const input = { kind: 'songs', storefront: place, query };
      const page = await host.call('candidates', input, signal);
      const items = isRecord(page) && Array.isArray(page.items) ? page.items.filter(isRecord) : [];
      const [best] = items
        .flatMap(({ id, name: theirs, durationMs: length }) =>
          typeof id === 'string' &&
          typeof theirs === 'string' &&
          typeof length === 'number' &&
          name !== '' &&
          nameKey(theirs) === name &&
          Math.abs(length - durationMs) <= SAME_LENGTH_MS
            ? [{ id, durationMs: length, apart: Math.abs(length - durationMs) }]
            : [],
        )
        .sort((a, b) => a.apart - b.apart);
      const found = best && (await analysisOf(place, best.id, best.durationMs));
      if (found) return found;
    }
  }
  return { match: null };
}
