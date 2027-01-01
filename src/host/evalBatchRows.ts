import type { fb } from 'foo-webview-sdk/bridge';
import { settle } from './hostCall.ts';
import { pacedBatches } from './pacedBatches.ts';

type EvalBatchFace = Pick<typeof fb.titleformat, 'evalBatch'>;
type EvalRow = Extract<
  Awaited<ReturnType<EvalBatchFace['evalBatch']>>,
  { success: true }
>['results'][number];

/** 一次调用里，拆批定位被拒路径最多增加的请求数 */
const MAX_RECOVERY_CALLS = 128;

/**
 * 对一批路径求值，按 `pacedBatches` 分批，每批的结果行交给 `take`，位置与这一批的路径一一对应，`from` 是首行在
 * `paths` 里的位置。宿主先校验整批路径，一条被拒时整批答 `PERMISSION_DENIED`：这时对半拆开重问，被拒的那几条
 * 位置上是 null，其余照常求值。别的失败、没有应答，或 `alive` 变假时停止并答假，已交出的批次仍有效
 */
export async function eachEvalBatch(
  host: { readonly titleformat: EvalBatchFace },
  pattern: string,
  paths: readonly string[],
  alive: () => boolean,
  take: (rows: readonly (EvalRow | null)[], from: number) => void,
): Promise<boolean> {
  let budget = MAX_RECOVERY_CALLS;
  async function read(batch: readonly string[]): Promise<(EvalRow | null)[] | null> {
    const answer = await settle(() => host.titleformat.evalBatch(pattern, [...batch]));
    if (!alive() || !answer) return null;
    if (answer.success === true) return batch.map((_, at) => answer.results[at] ?? null);
    if (answer.code !== 'PERMISSION_DENIED') return null;
    if (batch.length <= 1 || budget < 2) return batch.map(() => null);
    budget -= 2;
    const middle = Math.floor(batch.length / 2);
    const head = await read(batch.slice(0, middle));
    const tail = head && (await read(batch.slice(middle)));
    return head && tail ? [...head, ...tail] : null;
  }
  let from = 0;
  return pacedBatches(paths, async (batch) => {
    const rows = await read(batch);
    if (!rows) return false;
    take(rows, from);
    from += batch.length;
    return true;
  });
}

/** 同 `eachEvalBatch`，全部求完后一次答出，位置与 `paths` 一一对应；中途停止时答 null */
export async function evalBatchRows(
  host: { readonly titleformat: EvalBatchFace },
  pattern: string,
  paths: readonly string[],
  alive: () => boolean = () => true,
): Promise<(EvalRow | null)[] | null> {
  const all: (EvalRow | null)[] = [];
  const done = await eachEvalBatch(host, pattern, paths, alive, (rows) => void all.push(...rows));
  return done ? all : null;
}
